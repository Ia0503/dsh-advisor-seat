/**
 * Session projection definition: advisor selection derived from the standard
 * command lifecycle events, with the Web client's wire view.
 */
import {
  ADVISOR_PROJECTION_KEY,
  ADVISOR_STATE_VERSION,
  advisorStateSchema,
  advisorViewSchema,
  advisorWireViewCached,
  applyAdvisorEvent,
  initialState,
} from './state.js'

/** Registration object consumed by `ctx.sessionProjections.register`. */
export const advisorProjectionDefinition = Object.freeze({
  key: ADVISOR_PROJECTION_KEY,
  stateVersion: ADVISOR_STATE_VERSION,
  stateSchema: advisorStateSchema,
  init: (_header, inheritedEventCount) => initialState(
    typeof inheritedEventCount === 'number' && inheritedEventCount > 0 ? inheritedEventCount : 0,
  ),
  apply: applyAdvisorEvent,
  wire: Object.freeze({
    viewSchema: advisorViewSchema,
    view: advisorWireViewCached,
  }),
})
