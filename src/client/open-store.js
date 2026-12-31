/**
 * Cross-slot open state for the advisor picker.
 *
 * The model-menu row (a model-options slot entry) and the `/advisor` action
 * decoration both open the same picker, which lives in the composer's overlay
 * slot. Only one picker is open at a time; the overlay entry for a session
 * observes whether that session is the one currently open.
 */

/** Create the open-state store shared by the two entry points and the overlay. */
export function createOpenStore() {
  let state = { sessionId: null, seq: 0 }
  const listeners = new Set()
  const views = new Map()
  const emit = () => {
    for (const listener of [...listeners]) listener()
  }
  const subscribe = (listener) => {
    listeners.add(listener)
    return () => { listeners.delete(listener) }
  }
  return {
    /** Open the picker for one session; a new sequence reloads its options. */
    open(sessionId) {
      state = { sessionId, seq: state.seq + 1 }
      emit()
    },
    /** Close only when that session is the one currently open. */
    close(sessionId) {
      if (state.sessionId !== sessionId) return
      state = { sessionId: null, seq: state.seq }
      emit()
    },
    subscribe,
    getSnapshot() {
      return state
    },
    /** Stable per-session view: snapshot is the open record, or null while closed. */
    view(sessionId) {
      let view = views.get(sessionId)
      if (view === undefined) {
        view = {
          subscribe,
          getSnapshot: () => (state.sessionId === sessionId ? state : null),
        }
        views.set(sessionId, view)
      }
      return view
    },
  }
}
