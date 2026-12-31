/**
 * Minimal `AsyncIterable<StreamChunk>` consumer for one advisor call.
 *
 * Equivalent to the shipped BlockAssembler contract for a text-only request:
 * text deltas accumulate per block index, a closed text block replaces its
 * partial text, the last usage chunk wins, and the terminal finish reason is
 * preserved. Written dependency-free so the adapter contract is explicit.
 */

/**
 * Consume one advisor stream.
 * @param {AsyncIterable<object>} stream - chunk stream from `ctx.llm.stream`.
 * @returns {Promise<{text: string, usage: object | null, finishKind: string, failure: object | null}>}
 */
export async function collectAdvisorStream(stream) {
  /** @type {Map<number, string>} */
  const texts = new Map()
  let usage = null
  let finish = null
  let sawFinish = false
  for await (const chunk of stream) {
    if (chunk === null || typeof chunk !== 'object') continue
    if (sawFinish) throw new Error('advisor stream emitted data after its terminal finish')
    switch (chunk.type) {
      case 'text-delta':
        if (typeof chunk.index === 'number') {
          texts.set(chunk.index, (texts.get(chunk.index) ?? '') + (typeof chunk.text === 'string' ? chunk.text : ''))
        }
        break
      case 'block-end':
        if (typeof chunk.index === 'number' && chunk.block?.type === 'text' && typeof chunk.block.text === 'string') {
          texts.set(chunk.index, chunk.block.text)
        }
        break
      case 'usage':
        if (chunk.usage !== null && typeof chunk.usage === 'object') usage = chunk.usage
        break
      case 'finish':
        finish = chunk.reason ?? null
        sawFinish = true
        break
      default:
        break
    }
  }
  const text = [...texts.entries()]
    .sort(([left], [right]) => left - right)
    .map(([, value]) => value)
    .join('')
    .trim()
  return {
    text,
    usage,
    finishKind: typeof finish?.kind === 'string' ? finish.kind : 'none',
    failure: finish?.failure !== null && typeof finish?.failure === 'object' ? finish.failure : null,
    sawFinish,
  }
}
