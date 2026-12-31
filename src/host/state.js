/**
 * Session-derived advisor state.
 *
 * Persistence rides the standard `command/run` + `command/done` lifecycle of
 * the `/advisor` Host command (the only legal durable path for a third-party
 * plugin): a run records the attempted argument text, and a successful done
 * applies it. Folding standard events also means restart/resume restores the
 * state without writing any custom event type.
 */
import { OPERATIONS, parseAdvisorArgs } from '../shared/command-line.js'

/** The projection key and its state version. */
export const ADVISOR_PROJECTION_KEY = 'advisorSeat'
export const ADVISOR_STATE_VERSION = 1

/** Initial state for one session log. */
export function initialState(inheritedEventCount = 0) {
  return Object.freeze({
    inheritedEventCount,
    enabled: false,
    provider: null,
    model: null,
    effort: null,
    pending: null,
  })
}

/** Apply one successful `/advisor` argument text, or return null to keep state. */
function applySuccessfulArgs(state, rawArgs) {
  const parsed = parseAdvisorArgs(rawArgs)
  if (parsed.op === OPERATIONS.OFF) {
    return state.enabled ? { ...state, enabled: false } : null
  }
  if (parsed.op !== OPERATIONS.ON) return null
  if (typeof parsed.provider === 'string' && typeof parsed.model === 'string') {
    return {
      ...state,
      enabled: true,
      provider: parsed.provider,
      model: parsed.model,
      effort: parsed.effort ?? null,
    }
  }
  // `/advisor on` without a selection reuses the saved one.
  if (state.provider !== null && state.model !== null) return { ...state, enabled: true }
  return null
}

/**
 * Pure fold step for one committed session event.
 * @param {object} state - previous advisor state.
 * @param {object} event - committed session event.
 * @returns {object} the same reference when the event is irrelevant.
 */
export function applyAdvisorEvent(state, event) {
  if (state === null || typeof event !== 'object' || typeof event.type !== 'string') return state
  const data = event.data
  if (state.inheritedEventCount > 0 && typeof event.seq === 'number' && event.seq < state.inheritedEventCount) {
    return state
  }
  if (event.type !== 'command/run' && event.type !== 'command/done') return state
  if (data === null || typeof data !== 'object') return state
  if (event.type === 'command/run') {
    // Only our own command's run opens a pending selection; done pairs by id.
    if (data.name !== 'advisor') return state
    if (typeof data.commandId !== 'string' || typeof data.args !== 'string') return state
    return { ...state, pending: Object.freeze({ commandId: data.commandId, args: data.args }) }
  }
  const pending = state.pending
  if (pending === null || data.commandId !== pending.commandId) return state
  if (data.kind !== 'success') return { ...state, pending: null }
  const next = applySuccessfulArgs(state, pending.args)
  return next === null ? { ...state, pending: null } : { ...next, pending: null }
}

/** Wire value published to the Web client (one terminal row reads this). */
export function advisorWireView(state) {
  return Object.freeze({
    enabled: state.enabled === true,
    provider: state.provider,
    model: state.model,
    effort: state.effort,
  })
}

const viewCache = new WeakMap()

/** Reuse the published view object while the visible selection is unchanged. */
export function advisorWireViewCached(state) {
  const cached = viewCache.get(state)
  if (cached !== undefined) return cached
  const view = advisorWireView(state)
  viewCache.set(state, view)
  return view
}

function invalid(message) {
  throw new Error(`advisor-seat: ${message}`)
}

/** Restore-time validation of one persisted projection checkpoint. */
export function parseAdvisorState(value) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) invalid('persisted projection state is not an object')
  const state = /** @type {any} */ (value)
  if (state.enabled !== undefined && typeof state.enabled !== 'boolean') invalid('persisted enabled is not a boolean')
  for (const key of ['provider', 'model', 'effort']) {
    if (state[key] !== undefined && state[key] !== null && typeof state[key] !== 'string') {
      invalid(`persisted ${key} is not a string`)
    }
  }
  const pending = state.pending
  if (pending !== undefined && pending !== null
    && (typeof pending.commandId !== 'string' || typeof pending.args !== 'string')) {
    invalid('persisted pending command is malformed')
  }
  return Object.freeze({
    inheritedEventCount: Number.isSafeInteger(state.inheritedEventCount) ? state.inheritedEventCount : 0,
    enabled: state.enabled === true,
    provider: typeof state.provider === 'string' ? state.provider : null,
    model: typeof state.model === 'string' ? state.model : null,
    effort: typeof state.effort === 'string' ? state.effort : null,
    pending: pending === undefined || pending === null
      ? null
      : Object.freeze({ commandId: pending.commandId, args: pending.args }),
  })
}

/** Runtime-checkable schema object: `ProjectionDefinition.stateSchema` only calls `parse`. */
export const advisorStateSchema = Object.freeze({
  parse: parseAdvisorState,
  safeParse(value) {
    try {
      return { success: true, data: parseAdvisorState(value) }
    } catch (error) {
      return { success: false, error }
    }
  },
})

/** Wire-view schema object, same duck-type contract. */
export const advisorViewSchema = Object.freeze({
  parse(value) {
    const state = parseAdvisorState({ ...(typeof value === 'object' && value !== null ? value : {}), pending: null })
    return advisorWireView(state)
  },
})
