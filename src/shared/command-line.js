/**
 * The `/advisor` command line grammar shared by the Host parser and the
 * Client picker. Kept dependency-free so both bundles can import it.
 */

/** Registered command name (without the leading slash). */
export const ADVISOR_COMMAND = 'advisor'

/** Parse outcome for one advisor command line's argument text. */
export const OPERATIONS = Object.freeze({
  OPEN: 'open',
  ON: 'on',
  OFF: 'off',
  STATUS: 'status',
  ERROR: 'error',
})

/** Build the argument text that enables one explicit advisor selection. */
export function formatAdvisorOn(provider, model, effort) {
  const parts = [String(provider), String(model)]
  if (typeof effort === 'string' && effort.length > 0) parts.push(effort)
  return parts.join(' ')
}

/** Argument text for disabling the advisor. */
export function formatAdvisorOff() {
  return 'off'
}

/** The full command line submitted through the client command surface. */
export function advisorOnLine(provider, model, effort) {
  return `/${ADVISOR_COMMAND} on ${formatAdvisorOn(provider, model, effort)}`
}

/** Full command line for disabling. */
export function advisorOffLine() {
  return `/${ADVISOR_COMMAND} ${formatAdvisorOff()}`
}

const SAFE_TOKEN = /^[^\s"'`\\]{1,200}$/

/**
 * Parse the raw argument text of one `/advisor` invocation.
 * @param {string} rawInput - text after the command name (leading space included).
 * @returns {{op: string, provider?: string, model?: string, effort?: string|null, reason?: string}}
 */
export function parseAdvisorArgs(rawInput) {
  const text = typeof rawInput === 'string' ? rawInput.trim() : ''
  if (text.length === 0) return { op: OPERATIONS.OPEN }
  const tokens = text.split(/\s+/)
  const [verb, ...rest] = tokens
  if (verb === 'off') {
    return rest.length === 0
      ? { op: OPERATIONS.OFF }
      : { op: OPERATIONS.ERROR, reason: '/advisor off takes no arguments' }
  }
  if (verb === 'status') {
    return rest.length === 0
      ? { op: OPERATIONS.STATUS }
      : { op: OPERATIONS.ERROR, reason: '/advisor status takes no arguments' }
  }
  if (verb === 'on') {
    if (rest.length === 0) return { op: OPERATIONS.ON }
    if (rest.length === 1) {
      return { op: OPERATIONS.ERROR, reason: 'a selection needs both provider and model: /advisor on <provider> <model> [effort]' }
    }
    if (rest.length > 3) {
      return { op: OPERATIONS.ERROR, reason: 'too many arguments for /advisor on: /advisor on <provider> <model> [effort]' }
    }
    const [provider, model, effort] = rest
    for (const token of [provider, model, ...(effort === undefined ? [] : [effort])]) {
      if (!SAFE_TOKEN.test(token)) {
        return { op: OPERATIONS.ERROR, reason: `invalid identifier "${token}"` }
      }
    }
    return { op: OPERATIONS.ON, provider, model, effort: effort ?? null }
  }
  return { op: OPERATIONS.ERROR, reason: `unknown /advisor operation "${verb}"; use on, off or status` }
}

/** Render a selection for user-facing text. */
export function formatSelection(provider, model, effort) {
  if (typeof provider !== 'string' || typeof model !== 'string') return '未设置'
  const base = `${provider}/${model}`
  return typeof effort === 'string' && effort.length > 0 ? `${base} (reasoning: ${effort})` : base
}
