/**
 * Host entry for the advisor seat plugin.
 *
 * Zero custom session events: the selection is folded from the standard
 * `command/run` + `command/done` lifecycle of this plugin's own `/advisor`
 * command, so restart/resume restores it without touching the session format.
 * One transient sidecar stores the pre-advisor Agent Teams state; one usage
 * journal records each consultation.
 */
import { defineTool } from '@deepseek-ai/dsh-tools'
import z from '@deepseek-ai/schemastery'
import { ADVISOR_COMMAND } from '../shared/command-line.js'
import { createAdvisorCommand } from './command.js'
import { NOT_ENABLED_TEXT, consultSession } from './consult.js'
import { normalizeConfig } from './config.js'
import { sessionStateFile, sessionUsageFile } from './home.js'
import { advisorProjectionDefinition } from './projection.js'
import { ADVISOR_POLICY } from './prompts.js'

/** Cordis plugin name used in loader diagnostics. */
export const name = 'advisor-seat'

/** Required Host services. `agentTeams` stays optional so the plugin loads in profiles without teams. */
export const inject = ['tools', 'llm', 'commands', 'systemPrompt', 'sessionProjections']

/** Row schema: values and bounds are checked here; unknown keys are rejected in apply(). */
export const Config = z.object({
  defaultEnabled: z.boolean().default(false).description('Reserved: a model must be chosen per session, so new sessions still start disabled.'),
  maxTranscriptChars: z.number().step(1).min(2_000).max(2_000_000).default(80_000)
    .description('Maximum characters of transcript forwarded to the advisor.'),
  maxOutputTokens: z.number().step(1).min(64).max(64_000).default(8_000)
    .description('Output token cap for one advisor answer; reasoning tokens share this cap.'),
  timeoutMs: z.number().step(1).min(5_000).max(1_800_000).default(180_000)
    .description('Wall-clock deadline for one advisor call.'),
  redaction: z.boolean().default(true).description('Redact recognizable secrets from the copy sent to the advisor.'),
  usageJournal: z.boolean().default(true).description('Record one JSON line per consultation under DSH_HOME/state/advisor-seat/.'),
  teamSync: z.boolean().default(true).description('Enable Agent Teams when the advisor is enabled and restore it when disabled.'),
  images: z.union(['auto', 'off']).default('auto')
    .description('Forward conversation images to the advisor when its model accepts image input.'),
  maxImages: z.number().step(1).min(0).max(64).default(12)
    .description('Maximum images forwarded to the advisor in one consultation.'),
})

/** Tool description: behavior and the decision points, not implementation. */
const TOOL_DESCRIPTION = 'Ask this session\'s configured outside advisor model for a second opinion on the whole conversation. '
  + 'Takes no parameters. The full conversation is forwarded automatically, including tool calls, their results, and images when the advisor model accepts image input. '
  + 'Use it before committing to a consequential or hard-to-reverse decision, when the same error survives two failed fixes, '
  + 'or before declaring a large cross-cutting task complete. The advisor cannot act or authorize anything; its four-part review '
  + '(verdict, requirement check, risks, earlier advice) is a second opinion only. Returns a readable unavailability notice when no advisor is configured.'

function messageOf(error) {
  return error instanceof Error ? error.message : String(error)
}

/**
 * Install the advisor seat.
 * @param {object} ctx - Cordis Host context.
 * @param {object} rawConfig - validated row config (unknown keys still pass schemastery, so they are rejected here).
 */
export function apply(ctx, rawConfig) {
  // Throws on unknown keys before any registration, so a typo fails activation loudly.
  const config = normalizeConfig(rawConfig)
  if (config.defaultEnabled) {
    ctx.logger?.warn?.('advisor-seat: defaultEnabled has no effect because an advisor model must be chosen per session; use /advisor or the model menu')
  }

  // ---- Session projection (selection folded from standard command events) ----
  let projectionHandle = null
  let settleProjection = () => {}
  const projectionReady = new Promise((resolve) => { settleProjection = resolve })
  ctx.effect(() => {
    let active = true
    const registration = ctx.sessionProjections.register(advisorProjectionDefinition)
    Promise.resolve(registration).then(
      (handle) => {
        if (active) projectionHandle = handle
        else void handle?.dispose?.()
        settleProjection(handle)
      },
      (error) => {
        ctx.logger?.warn?.('advisor-seat: projection registration failed: %s', messageOf(error))
        settleProjection(null)
      },
    )
    return () => {
      active = false
      const handle = projectionHandle
      projectionHandle = null
      if (handle !== null) void handle.dispose()
    }
  }, 'advisor-seat: session projection')

  /** Read the current advisor selection for one session. */
  const stateOf = async (session) => {
    const handle = projectionHandle ?? await projectionReady
    if (handle === null || handle === undefined) return undefined
    try {
      return handle.stateOf(session)
    } catch (error) {
      ctx.logger?.warn?.('advisor-seat: projection read failed: %s', messageOf(error))
      return undefined
    }
  }

  // ---- Optional Agent Teams service ----
  const teamService = () => {
    try {
      return ctx.get('agentTeams')
    } catch {
      return undefined
    }
  }
  const team = {
    isAvailable: () => teamService() !== undefined,
    isEnabled: (agent) => {
      const service = teamService()
      if (service === undefined) return null
      try {
        return service.isEnabled(agent) === true
      } catch {
        return null
      }
    },
    setEnabled: async (agent, enabled) => {
      const service = teamService()
      if (service === undefined) throw new Error('agentTeams service is unavailable')
      await service.setEnabled(agent, enabled)
    },
  }

  // ---- consult_advisor tool (always registered; refuses while disabled) ----
  const tool = defineTool({
    name: 'consult_advisor',
    description: TOOL_DESCRIPTION,
    parameters: {},
    output: {
      schema: { type: 'string' },
      render: (_args, value) => [{ type: 'text', text: String(value) }],
    },
    async execute(_args, exec) {
      const agent = exec.agent
      if (agent === undefined) return 'Advisor unavailable: this call has no owning session.'
      const session = agent.session
      const state = await stateOf(session)
      if (state === undefined || state.enabled !== true) return NOT_ENABLED_TEXT
      return await consultSession({
        llm: ctx.llm,
        session,
        state,
        config,
        usageFile: sessionUsageFile(session.id),
        ...(exec.signal !== undefined ? { signal: exec.signal } : {}),
      })
    },
  })
  ctx.effect(() => ctx.tools.register(tool), 'consult_advisor tool')

  // ---- Policy section (present while the tool is registered) ----
  ctx.effect(() => ctx.systemPrompt.section({
    name: 'advisor-seat:policy',
    order: 650,
    text: ADVISOR_POLICY,
    interpolate: false,
  }), 'advisor-seat: policy section')

  ctx.logger?.info?.(
    'advisor-seat: mounted (redaction=%s, usageJournal=%s, teamSync=%s, maxTranscriptChars=%s)',
    String(config.redaction), String(config.usageJournal), String(config.teamSync), String(config.maxTranscriptChars),
  )

  // ---- /advisor command ----
  const handler = createAdvisorCommand({
    config,
    stateOf,
    team,
    sidecarFileFor: sessionId => sessionStateFile(sessionId),
    usageFileFor: sessionId => sessionUsageFile(sessionId),
  })
  ctx.effect(() => ctx.commands.register({
    name: ADVISOR_COMMAND,
    description: 'Advisor: enable, disable or report the on-demand advisor for this session',
    input: { hint: 'on | off | status' },
    handler,
  }), 'advisor-seat: /advisor command')
}
