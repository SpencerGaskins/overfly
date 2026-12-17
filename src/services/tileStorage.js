/**
 * Storage backends for tileStore.js (docs/poi-facts/design.md section 7).
 * Interface, all async: get(key) -> value | null, put(key, value), delete(key).
 * Values are structured-cloneable (strings and plain objects).
 * Packaging option O1 can swap in file storage by implementing the same three methods.
 */

export class MemoryStorage {
  constructor() {
    this.map = new Map()
  }

  async get(key) {
    return this.map.has(key) ? this.map.get(key) : null
  }

  async put(key, value) {
    this.map.set(key, value)
  }

  async delete(key) {
    this.map.delete(key)
  }
}

export class IndexedDBStorage {
  constructor(name = 'flightlevel-tiles') {
    this.name = name
    this.dbPromise = null
  }

  db() {
    if (!this.dbPromise) {
      this.dbPromise = new Promise((resolve, reject) => {
        if (typeof indexedDB === 'undefined') {
          reject(new Error('IndexedDB unavailable'))
          return
        }
        const req = indexedDB.open(this.name, 1)
        req.onupgradeneeded = () => req.result.createObjectStore('kv')
        req.onsuccess = () => resolve(req.result)
        req.onerror = () => reject(req.error)
      })
    }
    return this.dbPromise
  }

  async run(mode, fn) {
    const db = await this.db()
    return new Promise((resolve, reject) => {
      const tx = db.transaction('kv', mode)
      const req = fn(tx.objectStore('kv'))
      tx.oncomplete = () => resolve(req.result)
      tx.onerror = () => reject(tx.error)
      tx.onabort = () => reject(tx.error)
    })
  }

  async get(key) {
    const value = await this.run('readonly', s => s.get(key))
    return value === undefined ? null : value
  }

  async put(key, value) {
    await this.run('readwrite', s => s.put(value, key))
  }

  async delete(key) {
    await this.run('readwrite', s => s.delete(key))
  }
}
