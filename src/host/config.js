/**
 * Plugin configuration: defaults, bounds and the load-time schema.
 *
 * The advisor row's config is validated by schemastery at activation; this
 * module owns the dependency-free normalization used by tests and by the
 * runtime so both agree, and rejects unknown keys explicitly (schemastery
 * passes unknown keys through, so a silent typo would otherwise be lost).
 */

/** Defaults documented in README and cordis.patch.yml. */
export const DEFAULT_CONFIG = Object.freeze({
  defaultEnabled: false,
  maxTranscriptChars: 80_000,
  maxOutputTokens: 8_000,
  timeoutMs: 180_000,
  redaction: true,
  usageJournal: true,
  teamSync: true,
  images: 'auto',
  maxImages: 12,
})

/** Numeric bounds that keep a mistyped config from exhausting tokens or time. */
export const NUMERIC_BOUNDS = Object.freeze({
  maxTranscriptChars: Object.freeze({ min: 2_000, max: 2_000_000 }),
  maxOutputTokens: Object.freeze({ min: 64, max: 64_000 }),
  timeoutMs: Object.freeze({ min: 5_000, max: 1_800_000 }),
  maxImages: Object.freeze({ min: 0, max: 64 }),
})

/** Boolean config keys. */
export const BOOLEAN_KEYS = Object.freeze([
  'defaultEnabled',
  'redaction',
  'usageJournal',
  'teamSync',
])

/** Accepted values for the `images` switch. */
export const IMAGE_MODES = Object.freeze(['auto', 'off'])

/** Known config keys, in declaration order. */
export const CONFIG_KEYS = Object.freeze([
  ...BOOLEAN_KEYS,
  ...Object.keys(NUMERIC_BOUNDS),
  'images',
])

/**
 * Validate and normalize one plugin row config.
 * @param {unknown} input - raw row config (absent means "all defaults").
 * @returns {Readonly<typeof DEFAULT_CONFIG>} complete normalized config.
 * @throws {TypeError} on unknown keys, wrong types, or out-of-range numbers.
 */
export function normalizeConfig(input) {
  if (input === undefined || input === null) return { ...DEFAULT_CONFIG }
  if (typeof input !== 'object' || Array.isArray(input)) {
    throw new TypeError('advisor-seat config must be a mapping of configuration keys')
  }
  const unknown = Object.keys(input).filter(key => !CONFIG_KEYS.includes(key))
  if (unknown.length > 0) {
    throw new TypeError(
      `advisor-seat config: unknown key${unknown.length > 1 ? 's' : ''} ${unknown.map(key => `"${key}"`).join(', ')};`
      + ` known keys: ${CONFIG_KEYS.join(', ')}`,
    )
  }
  const config = { ...DEFAULT_CONFIG }
  for (const key of BOOLEAN_KEYS) {
    if (input[key] === undefined) continue
    if (typeof input[key] !== 'boolean') {
      throw new TypeError(`advisor-seat config: "${key}" must be a boolean`)
    }
    config[key] = input[key]
  }
  for (const [key, bounds] of Object.entries(NUMERIC_BOUNDS)) {
    if (input[key] === undefined) continue
    const value = input[key]
    if (typeof value !== 'number' || !Number.isSafeInteger(value)) {
      throw new TypeError(`advisor-seat config: "${key}" must be a safe integer`)
    }
    if (value < bounds.min || value > bounds.max) {
      throw new TypeError(
        `advisor-seat config: "${key}" must be between ${bounds.min} and ${bounds.max}; got ${value}`,
      )
    }
    config[key] = value
  }
  if (input.images !== undefined) {
    if (!IMAGE_MODES.includes(input.images)) {
      throw new TypeError(`advisor-seat config: "images" must be one of ${IMAGE_MODES.join(', ')}`)
    }
    config.images = input.images
  }
  return Object.freeze(config)
}
