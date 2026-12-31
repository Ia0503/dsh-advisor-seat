/**
 * `/advisor` Host command: on / off / status. Bare `/advisor` is decorated on
 * the client to open the picker; reaching the handler without arguments here
 * means a UI without that decoration, so it returns usage guidance.
 */
import { OPERATIONS, formatSelection, parseAdvisorArgs } from '../shared/command-line.js'
import { readSessionSidecar, writeSessionSidecar } from './sidecar.js'
import { readUsageRecords, summarizeUsage } from './usage.js'

/** User-facing text for the bare `/advisor` form on surfaces without a picker. */
const PICKER_HINT = '请选择顾问模型：在 Web 模型菜单中点击「顾问」行，或使用 /advisor on <provider> <model> [effort]。'

function success(text) {
  return { kind: 'success', text }
}

function failure(text) {
  return { kind: 'error', text }
}

function messageOf(error) {
  return error instanceof Error ? error.message : String(error)
}

function teamLabel(team, agent) {
  if (!team.isAvailable()) return '不可用（Host 未提供 agentTeams 服务）'
  const enabled = team.isEnabled(agent)
  if (enabled === null) return '未知（读取失败）'
  return enabled ? '开启' : '关闭'
}

function usageLabel(summary) {
  if (summary.count === 0) return '本会话咨询 0 次'
  const parts = [`本会话咨询 ${summary.count} 次`]
  if (summary.tokens === null) {
    parts.push('token 合计 unknown（provider 未返回完整用量）')
  } else {
    const tokens = summary.tokens
    const cache = tokens.cacheRead + tokens.cacheWrite
    parts.push(`token 输入 ${tokens.input} / 输出 ${tokens.output}${cache > 0 ? ` / 缓存 ${cache}` : ''}`)
  }
  const last = summary.last
  if (last !== null && typeof last.at === 'string') {
    parts.push(`最近一次 ${last.at}：${typeof last.result === 'string' ? last.result : 'unknown'}`)
  }
  return parts.join('；')
}

/**
 * Build the `/advisor` handler.
 * @param {object} deps
 * @param {object} deps.config - normalized config.
 * @param {(session: object) => Promise<object|undefined>} deps.stateOf - projection read.
 * @param {{isAvailable: () => boolean, isEnabled: (agent: object) => boolean|null, setEnabled: (agent: object, enabled: boolean) => Promise<void>}} deps.team
 * @param {(sessionId: string) => string} deps.sidecarFileFor
 * @param {(sessionId: string) => string} deps.usageFileFor
 */
export function createAdvisorCommand(deps) {
  const { config, stateOf, team } = deps

  async function statusText(invocation, state) {
    const sessionId = invocation.agent.session.id
    let summary
    try {
      summary = summarizeUsage(await readUsageRecords(deps.usageFileFor(sessionId)))
    } catch {
      summary = summarizeUsage([])
    }
    const stateValue = state ?? { enabled: false, provider: null, model: null, effort: null }
    return [
      `顾问：${stateValue.enabled === true ? '开启' : '关闭'}`,
      `模型：${formatSelection(stateValue.provider, stateValue.model, stateValue.effort)}`,
      `智能体团队：${teamLabel(team, invocation.agent)}`,
      usageLabel(summary),
    ].join('\n')
  }

  async function enable(parsed, invocation, state) {
    const explicit = typeof parsed.provider === 'string'
    const provider = explicit ? parsed.provider : state?.provider
    const model = explicit ? parsed.model : state?.model
    const effort = explicit ? (parsed.effort ?? null) : (state?.effort ?? null)
    if (typeof provider !== 'string' || typeof model !== 'string') {
      return failure('尚未选择顾问模型。' + PICKER_HINT)
    }
    const alreadyEnabled = state?.enabled === true
    const unchanged = alreadyEnabled
      && state.provider === provider
      && state.model === model
      && (state.effort ?? null) === effort
    if (unchanged) return success(`顾问已开启：${formatSelection(provider, model, effort)}。`)

    const notes = []
    if (!alreadyEnabled) {
      // Capture the team state that existed before the advisor was switched on.
      const before = team.isAvailable() ? team.isEnabled(invocation.agent) : null
      if (before !== null) {
        try {
          await writeSessionSidecar(deps.sidecarFileFor(invocation.agent.session.id), { teamBefore: before })
        } catch (error) {
          notes.push(`未能记录进入顾问前的团队状态（${messageOf(error)}）`)
        }
      }
      if (!team.isAvailable()) {
        notes.push('当前 Host 未提供智能体团队服务，请手动开启团队')
      } else if (config.teamSync) {
        try {
          await team.setEnabled(invocation.agent, true)
          notes.push(before === true ? '智能体团队原本已开启' : '已自动开启智能体团队')
        } catch (error) {
          notes.push(`智能体团队自动开启失败（${messageOf(error)}），请手动开启`)
        }
      }
    } else {
      notes.push('智能体团队保持不变')
    }
    return success(`顾问已开启：${formatSelection(provider, model, effort)}。${notes.join('；')}。`)
  }

  async function disable(invocation, state) {
    if (state?.enabled !== true) return success('顾问已关闭。')
    const sessionId = invocation.agent.session.id
    const file = deps.sidecarFileFor(sessionId)
    let prior = { teamBefore: null }
    try {
      prior = await readSessionSidecar(file)
    } catch {
      // An unreadable sidecar falls back to "leave the team as it is".
    }
    const notes = []
    if (prior.teamBefore === false) {
      if (!team.isAvailable()) {
        notes.push('当前 Host 未提供智能体团队服务，请手动关闭团队')
      } else if (config.teamSync) {
        try {
          await team.setEnabled(invocation.agent, false)
          notes.push('已把智能体团队恢复到开启顾问前的关闭状态')
        } catch (error) {
          notes.push(`智能体团队恢复失败（${messageOf(error)}），请手动关闭`)
        }
      } else {
        notes.push('团队同步已关闭，团队保持不变')
      }
    } else if (prior.teamBefore === true) {
      notes.push('智能体团队保持开启（开启顾问前即为开启）')
    } else {
      notes.push('智能体团队保持不变（未记录进入顾问前的状态）')
    }
    try {
      await writeSessionSidecar(file, { teamBefore: null })
    } catch {
      // Best effort: the next enable overwrites it.
    }
    return success(`顾问已关闭。${notes.join('；')}。`)
  }

  return async function advisorCommand(invocation) {
    const parsed = parseAdvisorArgs(invocation.rawInput)
    const state = await stateOf(invocation.agent.session)
    switch (parsed.op) {
      case OPERATIONS.OPEN:
        return failure(PICKER_HINT)
      case OPERATIONS.ERROR:
        return failure(parsed.reason ?? 'invalid /advisor arguments')
      case OPERATIONS.STATUS:
        return success(await statusText(invocation, state))
      case OPERATIONS.ON:
        return enable(parsed, invocation, state)
      case OPERATIONS.OFF:
        return disable(invocation, state)
      default:
        return failure('unknown /advisor operation')
    }
  }
}
