/**
 * Send-time redaction. Only the copy handed to the advisor model is changed;
 * the session log is never touched. Values are replaced, surrounding
 * structure (key names, paths, JSON quoting) is preserved.
 */

/** Marker written in place of one sensitive value. */
export function redactionMarker(kind) {
  return `[redacted:${kind}]`
}

const KEY_VALUE_KINDS = 'password|passwd|pwd|token|secret|api[_-]?key|apikey|access[_-]?key|client[_-]?secret|private[_-]?key|auth[_-]?token|session[_-]?token|refresh[_-]?token'
const KEY_VALUE_RE = new RegExp(`\\b(${KEY_VALUE_KINDS})\\b("?\\s*[=:]\\s*)(["']?)([^\\s"',;]{8,})`, 'gi')

/**
 * Whether a value after `password=` looks like a secret rather than prose.
 * Ordinary words (all lowercase, no digits/punctuation, short) are left alone.
 */
function looksLikeSecretValue(value) {
  if (value.length >= 24) return true
  if (/[0-9]/.test(value)) return true
  if (/[+/=_-]/.test(value)) return true
  return /[a-z]/.test(value) && /[A-Z]/.test(value)
}

const PATTERNS = [
  {
    kind: 'openai-key',
    re: /\bsk-[A-Za-z0-9_-]{16,}\b/g,
  },
  {
    kind: 'github-token',
    re: /\bgh[pousr]_[A-Za-z0-9]{20,}\b/g,
  },
  {
    kind: 'aws-access-key',
    re: /\bAKIA[0-9A-Z]{16}\b/g,
  },
  {
    kind: 'slack-token',
    re: /\bxox[baprs]-[A-Za-z0-9-]{10,}\b/g,
  },
  {
    kind: 'bearer',
    re: /\bBearer\s+[A-Za-z0-9._~+/=-]{16,}/g,
    replace: () => `Bearer ${redactionMarker('bearer')}`,
  },
  {
    kind: 'hex',
    re: /\b[0-9a-fA-F]{32,}\b/g,
  },
  {
    kind: 'base64',
    // Long opaque runs. English words are excluded by requiring a digit,
    // base64 punctuation, or mixed case; a pure lowercase word is prose.
    re: /\b[A-Za-z0-9+/_-]{40,}={0,2}\b/g,
    accept: value => /[0-9+/=_-]/.test(value) || (/[A-Z]/.test(value) && /[a-z]/.test(value)),
  },
]

/**
 * Redact recognizable secrets from one transcript copy.
 * @param {string} text - transcript or user-message text.
 * @returns {{text: string, counts: Record<string, number>, total: number}} redacted copy and per-kind counts.
 */
export function redactSecrets(text) {
  const counts = {}
  if (typeof text !== 'string' || text.length === 0) {
    return { text: typeof text === 'string' ? text : '', counts, total: 0 }
  }
  const bump = (kind) => { counts[kind] = (counts[kind] ?? 0) + 1 }
  let output = text.replace(KEY_VALUE_RE, (match, key, separator, quote, value) => {
    if (!looksLikeSecretValue(value)) return match
    bump('secret')
    return `${key}${separator}${quote}${redactionMarker('secret')}`
  })
  for (const pattern of PATTERNS) {
    output = output.replace(pattern.re, (match) => {
      if (match.includes('[redacted:')) return match
      if (pattern.accept !== undefined && !pattern.accept(match)) return match
      bump(pattern.kind)
      return pattern.replace !== undefined ? pattern.replace(match) : redactionMarker(pattern.kind)
    })
  }
  const total = Object.values(counts).reduce((sum, value) => sum + value, 0)
  return { text: output, counts, total }
}
