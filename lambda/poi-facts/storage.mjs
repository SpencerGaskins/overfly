/**
 * Storage interface for the tile builder and a local-directory implementation.
 *
 * Interface: put(key, bytes, meta), get(key) -> Buffer | null, exists(key).
 * An S3 implementation is NOT written. The documented, unrun upload commands are in
 * README.md. Every local write is confined to the repository's .local folder.
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))
export const REPO_ROOT = path.resolve(here, '..', '..')
export const LOCAL_ROOT = path.join(REPO_ROOT, '.local')

/** Returns the resolved path, or throws when it is not inside <repo>/.local. */
export function assertUnderLocal(p, localRoot = LOCAL_ROOT) {
  const resolved = path.resolve(p)
  const rel = path.relative(localRoot, resolved)
  if (rel.startsWith('..') || path.isAbsolute(rel)) {
    throw new Error(`Refusing path outside ${localRoot}: ${resolved}`)
  }
  return resolved
}

export class LocalDirStorage {
  constructor(root, localRoot = LOCAL_ROOT) {
    this.root = assertUnderLocal(root, localRoot)
  }
  #full(key) {
    const full = path.resolve(this.root, key)
    if (path.relative(this.root, full).startsWith('..')) throw new Error(`Key escapes root: ${key}`)
    return full
  }
  put(key, bytes) {
    const full = this.#full(key)
    fs.mkdirSync(path.dirname(full), { recursive: true })
    fs.writeFileSync(full, bytes)
  }
  get(key) {
    const full = this.#full(key)
    return fs.existsSync(full) ? fs.readFileSync(full) : null
  }
  exists(key) {
    return fs.existsSync(this.#full(key))
  }
}
