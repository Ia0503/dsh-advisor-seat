/**
 * DSH_HOME locations for this plugin's sidecar state.
 *
 * The host process always exports DSH_HOME (the launcher sets it); the
 * homedir fallback keeps unit tests and headless runs deterministic.
 */
import { homedir } from 'node:os'
import { join } from 'node:path'

/** Resolve the active DSH home without importing Harness packages. */
export function resolveDshHome(env = process.env) {
  const configured = typeof env.DSH_HOME === 'string' ? env.DSH_HOME.trim() : ''
  return configured.length > 0 ? configured : join(homedir(), '.dsh')
}

/** Directory holding this plugin's per-session sidecar files. */
export function advisorStateDir(env = process.env) {
  return join(resolveDshHome(env), 'state', 'advisor-seat')
}

/** Replace anything that is not filesystem-safe in a session id. */
export function sessionFileStem(sessionId) {
  const raw = typeof sessionId === 'string' && sessionId.length > 0 ? sessionId : 'unknown-session'
  return raw.replace(/[^A-Za-z0-9._-]/g, '_')
}

/** Team-before file for one session. */
export function sessionStateFile(sessionId, env = process.env) {
  return join(advisorStateDir(env), `${sessionFileStem(sessionId)}.json`)
}

/** Usage journal for one session. */
export function sessionUsageFile(sessionId, env = process.env) {
  return join(advisorStateDir(env), `${sessionFileStem(sessionId)}.usage.jsonl`)
}
