/**
 * Usage journal: one JSON line per consultation.
 *
 * Storage is a per-session sidecar under `$DSH_HOME/state/advisor-seat/`
 * (the second legal persistence path; it never enters the session log).
 * Token counts are reported as unknown rather than estimated when a provider
 * omits them.
 */
import { appendFile, mkdir, readFile } from 'node:fs/promises'
import { dirname } from 'node:path'

const RESULTS = new Set(['advice', 'empty', 'timeout', 'error'])

/** One durable usage record, already normalized. */
export function makeUsageRecord(fields) {
  const record = {
    at: typeof fields.at === 'string' ? fields.at : new Date().toISOString(),
    provider: typeof fields.provider === 'string' ? fields.provider : '',
    model: typeof fields.model === 'string' ? fields.model : '',
    effort: typeof fields.effort === 'string' ? fields.effort : null,
    durationMs: Number.isFinite(fields.durationMs) ? Math.max(0, Math.round(fields.durationMs)) : null,
    transcriptChars: Number.isFinite(fields.transcriptChars) ? Math.max(0, Math.round(fields.transcriptChars)) : null,
    redactions: Number.isFinite(fields.redactions) ? Math.max(0, Math.round(fields.redactions)) : 0,
    result: RESULTS.has(fields.result) ? fields.result : 'error',
  }
  if (fields.truncated === true) record.truncated = true
  if (Number.isFinite(fields.images)) record.images = Math.max(0, Math.round(fields.images))
  if (Number.isFinite(fields.omittedChars)) record.omittedChars = Math.max(0, Math.round(fields.omittedChars))
  if (typeof fields.failureKind === 'string' && fields.failureKind.length > 0) {
    record.failureKind = fields.failureKind.slice(0, 50)
  }
  const usage = fields.usage
  if (usage !== null && typeof usage === 'object') {
    for (const key of ['inputTokens', 'outputTokens', 'cacheReadTokens', 'cacheWriteTokens', 'totalTokens']) {
      if (Number.isFinite(usage[key])) record[key] = Math.max(0, Math.round(usage[key]))
    }
  }
  if (typeof fields.error === 'string' && fields.error.length > 0) record.error = fields.error.slice(0, 500)
  return record
}

/** Append one record; a failed journal write must never fail the consultation. */
export async function appendUsageRecord(file, record) {
  await mkdir(dirname(file), { recursive: true })
  await appendFile(file, `${JSON.stringify(record)}\n`, 'utf8')
}

/** Read all readable records; malformed lines are skipped. */
export async function readUsageRecords(file) {
  let text
  try {
    text = await readFile(file, 'utf8')
  } catch (error) {
    if (error?.code === 'ENOENT') return []
    throw error
  }
  const records = []
  for (const line of text.split('\n')) {
    const trimmed = line.trim()
    if (trimmed.length === 0) continue
    try {
      const value = JSON.parse(trimmed)
      if (value !== null && typeof value === 'object') records.push(value)
    } catch {
      // A torn final line after a crash is expected; ignore it.
    }
  }
  return records
}

const TOKEN_MAP = { inputTokens: 'input', outputTokens: 'output', cacheReadTokens: 'cacheRead', cacheWriteTokens: 'cacheWrite' }

/**
 * Aggregate one session's journal.
 * @param {readonly object[]} records - parsed records.
 * @returns {{count: number, results: Record<string, number>, tokens: null | object, unknownTokens: boolean, last: object | null}}
 */
export function summarizeUsage(records) {
  const results = { advice: 0, empty: 0, timeout: 0, error: 0 }
  const tokens = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }
  let unknownTokens = false
  let last = null
  for (const record of records) {
    const result = RESULTS.has(record.result) ? record.result : 'error'
    results[result] = (results[result] ?? 0) + 1
    for (const [recordKey, aggregateKey] of Object.entries(TOKEN_MAP)) {
      if (Number.isFinite(record[recordKey])) tokens[aggregateKey] += record[recordKey]
    }
    // A successful answer whose provider omitted the required input/output pair
    // is counted but reported as unknown; nothing is estimated.
    if (result === 'advice' && (!Number.isFinite(record.inputTokens) || !Number.isFinite(record.outputTokens))) {
      unknownTokens = true
    }
    last = record
  }
  return {
    count: records.length,
    results,
    tokens: unknownTokens ? null : tokens,
    unknownTokens,
    last,
  }
}
