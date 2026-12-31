/**
 * Advisor picker option construction shared by the overlay UI and its tests.
 *
 * Rows are one per selectable advisor route: the "no advisor" row, then every
 * provider group's models. A model that advertises reasoning efforts becomes
 * one row per effort, so the chosen value is always an exact
 * provider/model/effort triple — the same granularity the Session stores.
 */
import { advisorOffLine, advisorOnLine } from '../shared/command-line.js'

const SEPARATOR = '\u0000'

/** Opaque row id for one advisor route. */
export function modelOptionId(provider, model, effort) {
  return ['model', provider, model, effort ?? ''].join(SEPARATOR)
}

/**
 * Decode one row id.
 * @returns {{kind: 'off'} | {kind: 'model', provider: string, model: string, effort: string|null} | null}
 */
export function parseOptionId(id) {
  if (typeof id !== 'string') return null
  if (id === 'off') return { kind: 'off' }
  const parts = id.split(SEPARATOR)
  if (parts.length !== 4 || parts[0] !== 'model') return null
  const [, provider, model, effort] = parts
  if (provider.length === 0 || model.length === 0) return null
  return { kind: 'model', provider, model, effort: effort.length > 0 ? effort : null }
}

function isCurrent(current, provider, model, effort, defaultEffort) {
  if (current === null || current === undefined || current.enabled !== true) return false
  if (current.provider !== provider || current.model !== model) return false
  const effective = current.effort ?? defaultEffort ?? null
  return effective === (effort ?? null)
}

/**
 * Build the popup rows from the Host model catalog.
 * @param {object|null} catalog - `remote.models.catalog()` value.
 * @param {object|null} current - current advisor wire view, when known.
 * @param {(key: string, params?: object) => string} t - bound translator.
 * @returns {readonly object[]} popupSelect rows.
 */
export function buildOptionRows(catalog, current, t) {
  const rows = [{
    id: 'off',
    label: t('picker.off'),
    group: { name: 'advisor-session', label: t('picker.groupSession') },
    ...(current === null || current === undefined || current.enabled !== true ? { active: true } : {}),
  }]
  const groups = Array.isArray(catalog?.groups) ? catalog.groups : []
  for (const group of groups) {
    const providerId = typeof group?.id === 'string' ? group.id : ''
    if (providerId.length === 0) continue
    const providerLabel = typeof group?.name === 'string' && group.name.length > 0 ? group.name : providerId
    const models = Array.isArray(group?.models) ? group.models : []
    for (const model of models) {
      const modelId = typeof model?.id === 'string' ? model.id : ''
      if (modelId.length === 0) continue
      const modelLabel = typeof model?.name === 'string' && model.name.length > 0 ? model.name : modelId
      const efforts = Array.isArray(model?.reasoning?.efforts) ? model.reasoning.efforts : []
      const defaultEffort = typeof model?.reasoning?.defaultEffort === 'string' ? model.reasoning.defaultEffort : null
      const groupFace = { name: providerId, label: providerLabel }
      if (efforts.length === 0) {
        rows.push({
          id: modelOptionId(providerId, modelId, null),
          label: modelLabel,
          group: groupFace,
          ...(isCurrent(current, providerId, modelId, null, defaultEffort) ? { active: true } : {}),
        })
        continue
      }
      for (const effort of efforts) {
        const effortId = typeof effort?.id === 'string' ? effort.id : ''
        if (effortId.length === 0) continue
        const effortLabel = typeof effort?.name === 'string' && effort.name.length > 0 ? effort.name : effortId
        rows.push({
          id: modelOptionId(providerId, modelId, effortId),
          label: t('picker.effortSuffix', { model: modelLabel, effort: effortLabel }),
          ...(typeof effort?.description === 'string' && effort.description.length > 0 ? { detail: effort.description } : {}),
          group: groupFace,
          ...(isCurrent(current, providerId, modelId, effortId, defaultEffort) ? { active: true } : {}),
        })
      }
    }
  }
  return rows
}

/**
 * Build the command result message for one row.
 * @param {object} options
 * @param {string} options.sessionId
 * @param {string} options.optionId
 * @param {(sessionId: string, line: string) => Promise<{ok: boolean, message?: string}>} options.runCommand
 * @returns {Promise<void>} resolves on success; a thrown Error renders in the popup shell.
 */
export async function applyOption({ sessionId, optionId, runCommand }) {
  const parsed = parseOptionId(optionId)
  if (parsed === null) throw new Error('unknown advisor option')
  const line = parsed.kind === 'off'
    ? advisorOffLine()
    : advisorOnLine(parsed.provider, parsed.model, parsed.effort)
  const outcome = await runCommand(sessionId, line)
  if (!outcome.ok) throw new Error(outcome.message ?? 'advisor command failed')
}

/**
 * Load the catalog and build the picker rows for one session.
 * Rejects when the catalog offers no selectable route (only the off row).
 * @param {object} deps
 * @param {() => Promise<object>} deps.loadCatalog
 * @param {(sessionId: string) => object|null} deps.readCurrent
 * @param {string} deps.sessionId
 * @param {(key: string, params?: object) => string} deps.t
 * @returns {Promise<readonly object[]>} rows for the picker.
 */
export async function loadPickerRows({ loadCatalog, readCurrent, sessionId, t }) {
  const catalog = await loadCatalog()
  const current = readCurrent(sessionId)
  const rows = buildOptionRows(catalog, current, t)
  if (rows.length <= 1) throw new Error(t('picker.empty'))
  return rows
}
