/**
 * One advisor consultation: capability detection, the structured transcript,
 * redaction, the one-shot model call with a hard wall-clock limit, usage
 * accounting, and a model-facing result that never interrupts the running turn.
 *
 * Failure semantics follow the reviewed MiniMax Code runtime where DSH exposes
 * the same facts: user cancellation, the call deadline, context overflow,
 * provider failure, empty output and truncated output stay distinct, and every
 * outcome converges to one readable tool result.
 */
import { collectAdvisorStream } from './llm.js'
import { advisorSystemPrompt } from './prompts.js'
import { redactSecrets } from './redact.js'
import { serializeTranscript } from './transcript.js'
import { appendUsageRecord, makeUsageRecord } from './usage.js'

/** Model-facing text when the advisor is intentionally off. */
export const NOT_ENABLED_TEXT = 'Advisor is not enabled for this session. Do not invent advisor feedback; '
  + 'the user can enable it with /advisor or the model menu\'s advisor row.'

/** Appended to advice cut off at the advisor's output limit. */
export const TRUNCATED_NOTE = "\n\n[The advice was cut off at the advisor model's output limit.]"

/** Failure texts, each one readable and non-blocking. */
export const FAILURE_TEXTS = Object.freeze({
  timed_out: 'The advisor did not answer in time, so this consultation was stopped. Continue with your own judgement.',
  cancelled: 'The advisor consultation was cancelled. Continue with your own judgement.',
  context_overflow: "The conversation exceeds the advisor model's context window, so no advice was returned this time. Continue with your own judgement.",
  empty: 'The advisor returned no advice (the advisor model returned an empty response). Continue with your own judgement.',
  unfinished: 'The advisor returned no advice (the advisor stream ended without a finish). Continue with your own judgement.',
  output_limit: "The advisor used its whole output budget on reasoning before writing advice, so no advice was returned this time. "
    + 'Raise maxOutputTokens or lower the advisor reasoning effort. Continue with your own judgement.',
})

/**
 * Model-facing text for one failed consultation.
 * @param {string} kind - one of the failure kinds.
 * @param {string} [reason] - short provider reason, already redacted by the caller when needed.
 */
export function failureText(kind, reason) {
  if (kind === 'provider_error') {
    const detail = typeof reason === 'string' && reason.length > 0 ? `: ${reason}` : ''
    return `The advisor returned no advice${detail}. Continue with your own judgement.`
  }
  return FAILURE_TEXTS[kind] ?? FAILURE_TEXTS.unfinished
}

/** Render one advisor answer as the tool result text. */
export function formatAdvice(provider, model, effort, text) {
  const selection = `${provider}/${model}${typeof effort === 'string' && effort.length > 0 ? ` @ ${effort}` : ''}`
  return `Advisor second opinion (${selection}):\n\n${text}`
}

/** First line of an error, cut to a length that fits a tool result. */
export function shortReason(error) {
  const text = error instanceof Error ? error.message : String(error ?? '')
  const first = text.split(/\r?\n/u).find(line => line.trim().length > 0)?.trim() ?? ''
  if (first.length === 0) return 'the request failed'
  return first.length > 200 ? `${first.slice(0, 199)}…` : first
}

function isContextOverflow(value) {
  const code = value?.code
  if (typeof code === 'string' && (code === 'CONTEXT_WINDOW_EXCEEDED' || code === 'IMAGE_OFFLOAD_REQUIRED')) return true
  const message = value instanceof Error ? value.message : typeof value?.message === 'string' ? value.message : ''
  return /context window|context length|too many tokens|exceeds the context/iu.test(message)
}

/**
 * Decide whether the selected advisor model accepts image input.
 * Unknown or failed capability lookups fall back to "no images" so the prompt
 * never claims images were seen when they may not have been. The lookup is
 * bounded on its own so a provider that never answers cannot hang the tool
 * before the call deadline starts.
 */
export async function resolveSeesImages(llm, config, provider, model) {
  if (config?.images === 'off') return false
  // Zero images allowed is the same user decision as no images at all: keep the
  // advisor prompt consistent with the transcript it will actually receive.
  if (config?.maxImages === 0) return false
  if (llm === null || llm === undefined || typeof llm.resolveModelInfo !== 'function') return false
  const controller = new AbortController()
  let timer
  const fallback = new Promise((resolve) => {
    timer = setTimeout(() => {
      controller.abort(new Error('advisor capability lookup timed out'))
      resolve(false)
    }, 5_000)
  })
  try {
    const lookup = Promise.resolve()
      .then(() => llm.resolveModelInfo(provider, model, controller.signal))
      .then(
        info => Array.isArray(info?.inputModalities) && info.inputModalities.includes('image'),
        () => false,
      )
    return await Promise.race([lookup, fallback])
  } finally {
    clearTimeout(timer)
  }
}

/**
 * Call the advisor model once under a hard wall-clock limit.
 * @param {object} options
 * @param {object} options.llm - `ctx.llm` service.
 * @param {string} options.provider
 * @param {string} options.model
 * @param {string|null} options.effort
 * @param {string} options.systemPrompt
 * @param {readonly object[]} options.content - one user message's content blocks.
 * @param {number} options.maxTokens
 * @param {number} options.timeoutMs
 * @param {AbortSignal} [options.signal] - caller cancellation.
 * @param {string} [options.sessionId]
 * @returns {Promise<{ok: boolean, kind: string, text: string, usage: object|null, durationMs: number, error?: string}>}
 */
export async function callAdvisor(options) {
  const startedAt = Date.now()
  const controller = new AbortController()
  const forwardAbort = () => controller.abort(options.signal?.reason ?? new Error('aborted'))
  if (options.signal !== undefined) {
    if (options.signal.aborted) forwardAbort()
    else options.signal.addEventListener('abort', forwardAbort, { once: true })
  }
  let timer
  const deadline = new Promise((resolve) => {
    timer = setTimeout(() => {
      const reason = new Error('The advisor call reached its time limit.')
      reason.name = 'AdvisorCallTimeout'
      controller.abort(reason)
      resolve({ timedOut: true })
    }, options.timeoutMs)
  })
  const running = (async () => {
    const stream = options.llm.stream({
      provider: options.provider,
      model: options.model,
      ...(typeof options.effort === 'string' && options.effort.length > 0 ? { reasoningEffort: options.effort } : {}),
      system: options.systemPrompt,
      messages: [{ role: 'user', content: options.content }],
      temperature: 0,
      maxTokens: options.maxTokens,
      ...(typeof options.sessionId === 'string' ? { sessionId: options.sessionId } : {}),
      signal: controller.signal,
    })
    return await collectAdvisorStream(stream)
  })().then(
    value => ({ settled: true, value }),
    error => ({ settled: false, error }),
  )
  let first
  try {
    first = await Promise.race([running, deadline])
  } finally {
    clearTimeout(timer)
    options.signal?.removeEventListener?.('abort', forwardAbort)
  }
  const durationMs = Date.now() - startedAt
  if (first.timedOut === true) {
    return { ok: false, kind: 'timed_out', text: '', usage: null, durationMs }
  }
  if (first.settled === false) {
    if (options.signal?.aborted === true) return { ok: false, kind: 'cancelled', text: '', usage: null, durationMs }
    if (isContextOverflow(first.error)) return { ok: false, kind: 'context_overflow', text: '', usage: null, durationMs }
    return { ok: false, kind: 'provider_error', text: '', usage: null, durationMs, error: shortReason(first.error) }
  }
  const collected = first.value
  if (collected.sawFinish !== true) {
    return { ok: false, kind: 'unfinished', text: '', usage: collected.usage, durationMs }
  }
  if (collected.finishKind === 'error' || collected.finishKind === 'aborted') {
    if (options.signal?.aborted === true) return { ok: false, kind: 'cancelled', text: '', usage: collected.usage, durationMs }
    if (isContextOverflow(collected.failure)) return { ok: false, kind: 'context_overflow', text: '', usage: collected.usage, durationMs }
    const reason = collected.failure?.message ?? collected.finishKind
    return { ok: false, kind: 'provider_error', text: '', usage: collected.usage, durationMs, error: shortReason(reason) }
  }
  if (collected.text.length === 0) {
    // A reasoning model at a high effort can spend the whole output budget on
    // reasoning and never write advice; report that separately from an empty
    // response so the cause and the fix are visible.
    if (collected.finishKind === 'max-tokens') {
      return { ok: false, kind: 'output_limit', text: '', usage: collected.usage, durationMs }
    }
    return { ok: false, kind: 'empty', text: '', usage: collected.usage, durationMs }
  }
  if (collected.finishKind === 'max-tokens') {
    return { ok: true, kind: 'truncated', text: `${collected.text}${TRUNCATED_NOTE}`, usage: collected.usage, durationMs }
  }
  return { ok: true, kind: 'advice', text: collected.text, usage: collected.usage, durationMs }
}

function systemText(content) {
  if (!Array.isArray(content)) return ''
  return content
    .filter(block => block?.type === 'text' && typeof block.text === 'string')
    .map(block => block.text)
    .join('\n')
}

/**
 * Fold the derived system messages into the effective system prompt.
 *
 * DSH 0.3 logs the initial prompt and later `system/message` section updates
 * (`source.sections`, `contentIndex`, optional `reset`); only `contentIndex`
 * blocks are instructions, notice blocks are supersession text. Legacy
 * whole-prompt messages without sections still replace everything before them.
 * @param {readonly object[]} messages - `session.deriveMessages()`.
 * @returns {string} effective instructions in prompt order, joined by blank lines.
 */
export function effectiveSystemPrompt(messages) {
  const sections = new Map()
  for (const message of Array.isArray(messages) ? messages : []) {
    if (message?.role !== 'system' || !Array.isArray(message.content)) continue
    const source = message.source
    const updates = source?.sections
    if (!Array.isArray(updates)) {
      const text = systemText(message.content)
      if (text.length > 0) {
        sections.clear()
        sections.set('\u0000legacy', { name: '', order: Number.NEGATIVE_INFINITY, text })
      }
      continue
    }
    if (source.reset === true) sections.clear()
    for (const update of updates) {
      if (update === null || typeof update !== 'object' || typeof update.name !== 'string') continue
      if (update.state === 'retired') {
        sections.delete(update.name)
        continue
      }
      const block = Number.isSafeInteger(update.contentIndex) && update.contentIndex >= 0
        ? message.content[update.contentIndex]
        : undefined
      if (block?.type !== 'text' || typeof block.text !== 'string') continue
      sections.set(update.name, {
        name: update.name,
        order: typeof update.order === 'number' && Number.isFinite(update.order) ? update.order : 0,
        text: block.text,
      })
    }
  }
  return [...sections.values()]
    .sort((left, right) => left.order - right.order || (left.name < right.name ? -1 : left.name > right.name ? 1 : 0))
    .map(section => section.text)
    .filter(text => text.length > 0)
    .join('\n\n')
}

/** Redact every text block of one transcript without touching image blocks. */
export function redactTranscriptContent(content) {
  let total = 0
  const next = content.map((part) => {
    if (part?.type !== 'text' || typeof part.text !== 'string') return part
    const result = redactSecrets(part.text)
    total += result.total
    return result.total > 0 ? { ...part, text: result.text } : part
  })
  return { content: next, total }
}

/** Map one call outcome onto the journal's stable result vocabulary. */
function journalResult(outcome) {
  if (outcome.kind === 'advice' || outcome.kind === 'truncated') return 'advice'
  if (outcome.kind === 'empty') return 'empty'
  if (outcome.kind === 'timed_out') return 'timeout'
  return 'error'
}

/**
 * Execute one consultation against the current session.
 * @param {object} deps
 * @param {object} deps.llm - `ctx.llm`.
 * @param {object} deps.session - owning session.
 * @param {{enabled: boolean, provider: string|null, model: string|null, effort: string|null}} deps.state
 * @param {object} deps.config - normalized plugin config.
 * @param {string} deps.usageFile - per-session journal path.
 * @param {AbortSignal} [deps.signal]
 * @param {number} [deps.timeoutMs] - override for tests.
 */
export async function consultSession(deps) {
  const { llm, session, state, config } = deps
  if (state === undefined || state === null || state.enabled !== true
    || typeof state.provider !== 'string' || typeof state.model !== 'string') {
    return NOT_ENABLED_TEXT
  }
  const messages = typeof session.deriveMessages === 'function' ? session.deriveMessages() : []
  const seesImages = await resolveSeesImages(llm, config, state.provider, state.model)
  const transcript = serializeTranscript({
    messages,
    systemPrompt: effectiveSystemPrompt(messages),
    options: {
      maxChars: config.maxTranscriptChars,
      maxImages: config.maxImages,
      supportsImages: seesImages,
    },
  })
  const redacted = config.redaction ? redactTranscriptContent(transcript.content) : { content: transcript.content, total: 0 }
  const outcome = await callAdvisor({
    llm,
    provider: state.provider,
    model: state.model,
    effort: typeof state.effort === 'string' ? state.effort : null,
    systemPrompt: advisorSystemPrompt(seesImages),
    content: redacted.content,
    maxTokens: config.maxOutputTokens,
    timeoutMs: Number.isSafeInteger(deps.timeoutMs) && deps.timeoutMs > 0 ? deps.timeoutMs : config.timeoutMs,
    ...(deps.signal !== undefined ? { signal: deps.signal } : {}),
    sessionId: typeof session.id === 'string' ? session.id : undefined,
  })
  if (config.usageJournal && typeof deps.usageFile === 'string') {
    const record = makeUsageRecord({
      at: new Date().toISOString(),
      provider: state.provider,
      model: state.model,
      effort: state.effort,
      durationMs: outcome.durationMs,
      transcriptChars: transcript.meta.keptChars,
      redactions: redacted.total,
      result: journalResult(outcome),
      truncated: outcome.kind === 'truncated',
      images: transcript.meta.imagesAttached,
      omittedChars: transcript.meta.omittedChars,
      ...(outcome.kind !== 'advice' && outcome.kind !== 'truncated' ? { failureKind: outcome.kind } : {}),
      usage: outcome.usage,
      ...(outcome.error !== undefined ? { error: outcome.error } : {}),
    })
    try {
      await appendUsageRecord(deps.usageFile, record)
    } catch {
      // A journal write failure is best effort; it must never turn a consultation into a failure.
    }
  }
  if (outcome.ok !== true) {
    const text = failureText(outcome.kind, outcome.error)
    return config.redaction ? redactSecrets(text).text : text
  }
  return formatAdvice(state.provider, state.model, state.effort, outcome.text)
}
