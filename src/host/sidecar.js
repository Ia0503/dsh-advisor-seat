/**
 * Per-session sidecar: the Agent Teams state captured when the advisor was
 * enabled, so disabling can restore exactly the pre-advisor team state.
 * Selection itself is persisted through command events; only this transient
 * "before" value needs its own file.
 */
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'

const SIDECAR_VERSION = 1

/** Default sidecar value. */
export function emptySessionSidecar() {
  return { version: SIDECAR_VERSION, teamBefore: null, updatedAt: null }
}

/**
 * Read one sidecar file; a missing or malformed file reads as empty.
 * @param {string} file - absolute sidecar path.
 */
export async function readSessionSidecar(file) {
  let text
  try {
    text = await readFile(file, 'utf8')
  } catch (error) {
    if (error?.code === 'ENOENT') return emptySessionSidecar()
    throw error
  }
  try {
    const value = JSON.parse(text)
    if (value === null || typeof value !== 'object') return emptySessionSidecar()
    return {
      version: Number.isSafeInteger(value.version) ? value.version : SIDECAR_VERSION,
      teamBefore: typeof value.teamBefore === 'boolean' ? value.teamBefore : null,
      updatedAt: typeof value.updatedAt === 'string' ? value.updatedAt : null,
    }
  } catch {
    return emptySessionSidecar()
  }
}

/** Atomically replace one sidecar file (temp file + rename). */
export async function writeSessionSidecar(file, value) {
  const normalized = {
    version: SIDECAR_VERSION,
    teamBefore: typeof value?.teamBefore === 'boolean' ? value.teamBefore : null,
    updatedAt: typeof value?.updatedAt === 'string' ? value.updatedAt : new Date().toISOString(),
  }
  await mkdir(dirname(file), { recursive: true })
  const temporary = `${file}.tmp-${process.pid}`
  await writeFile(temporary, `${JSON.stringify(normalized, null, 2)}\n`, 'utf8')
  try {
    await rename(temporary, file)
  } catch (error) {
    // Windows can refuse to replace an existing file in rare states; the
    // direct write is still atomic enough for this single-writer sidecar.
    await writeFile(file, `${JSON.stringify(normalized, null, 2)}\n`, 'utf8')
    if (error?.code !== 'EEXIST' && error?.code !== 'EPERM') throw error
  }
  return normalized
}
