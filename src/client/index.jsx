/**
 * Web client half of the advisor seat.
 *
 * Two entry points, one picker:
 * - the model menu's advisor row, which dismisses the menu and opens the picker;
 * - a `commandUi` action decoration on the bare `/advisor` command, so bare
 *   `/advisor` opens the same picker while argued forms still execute Host-side.
 *
 * The picker is our own overlay card in the composer's overlay slot. We do not
 * use the host popupSelect shell: it is shared by other command UIs, and in DSH
 * 0.3 its card position/background collides with the composer when opened from
 * either entry (see docs/DESIGN.md).
 */
import { AdvisorMenuRow } from './row.jsx'
import { AdvisorPickerOverlay } from './picker.jsx'
import { createOpenStore } from './open-store.js'
import { NS, en, zh } from './locales.js'
import { ADVISOR_COMMAND } from '../shared/command-line.js'

/** Browser services required by this plugin. */
export const inject = ['slots', 'locale', 'commandUi', 'sessions', 'remote', 'remote:commands', 'remote:models']

/**
 * Mount the two advisor entries and the shared picker overlay.
 * @param {object} ctx - Client context with the injected services.
 */
export function apply(ctx) {
  ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'advisor-seat: dictionaries')
  const t = ctx.locale.bind(NS)
  const openStore = createOpenStore()

  const readCurrent = (sessionId) => {
    try {
      const binding = ctx.sessions.binding(sessionId)
      const face = binding?.session?.projections?.faceOf?.('advisorSeat')
      return face?.getSnapshot?.() ?? null
    } catch {
      return null
    }
  }

  const loadCatalog = async () => {
    const response = await ctx.remote.models.catalog()
    if (response === null || typeof response !== 'object' || response.ok !== true) {
      throw new Error(response?.error?.message ?? 'the model catalog is unavailable')
    }
    return response.value
  }

  const runCommand = async (sessionId, line) => {
    try {
      const response = await ctx.remote.commands.execute(sessionId, line, [])
      if (response === null || typeof response !== 'object' || response.ok !== true) {
        return { ok: false, message: response?.error?.message ?? 'the command could not be executed' }
      }
      const value = response.value
      if (value === undefined) return { ok: false, message: `unknown or malformed command: ${line}` }
      if (value.result?.kind === 'error') return { ok: false, message: value.result.text ?? `/${ADVISOR_COMMAND} failed` }
      return { ok: true }
    } catch (error) {
      return { ok: false, message: error instanceof Error ? error.message : String(error) }
    }
  }

  const focusComposer = (sessionId) => {
    try {
      const actx = ctx.sessions.scope(sessionId)
      if (actx === undefined) return
      const conversation = actx.get?.('conversation')
      conversation?.input?.for?.(actx)?.focus?.()
    } catch {
      // Focus restoration is best effort; closing the picker must not throw.
    }
  }

  const openPicker = (sessionId) => {
    if (typeof sessionId !== 'string' || sessionId.length === 0) return
    openStore.open(sessionId)
  }

  const closePicker = (sessionId, focus = false) => {
    openStore.close(sessionId)
    if (focus) focusComposer(sessionId)
  }

  // Entry 1: the model menu's advisor row.
  ctx.inject(['slots'], (scope) => {
    scope.slots.inject('conversation.input.model.options', () => scope.slots.register({
      name: 'conversation.input.model.options',
      id: 'advisor-seat',
      order: 100,
      locale: NS,
      inject: () => ({ openPicker }),
    }, AdvisorMenuRow))
  })

  // The shared picker card in the composer overlay slot.
  ctx.inject(['slots'], (scope) => {
    scope.slots.inject('conversation.input.overlay', () => scope.slots.register({
      name: 'conversation.input.overlay',
      id: 'advisor-seat-picker',
      order: 2,
      locale: NS,
      inject: (sessionId) => ({
        sessionId,
        picker: openStore.view(sessionId),
        closePicker: (focus = false) => { closePicker(sessionId, focus) },
        loadCatalog,
        runCommand,
        readCurrent,
      }),
    }, AdvisorPickerOverlay))
  })

  // Entry 2: bare `/advisor` opens the same picker; argued forms stay Host-side.
  ctx.inject(['commandUi', 'sessions'], (scope) => {
    scope.effect(() => scope.commandUi.decorate({
      name: ADVISOR_COMMAND,
      available: session => scope.sessions.subagentAddress(session.sessionId) === undefined,
      ui: { kind: 'action', run: session => openPicker(session.sessionId) },
    }), 'advisor-seat: /advisor action decoration')
  })
}
