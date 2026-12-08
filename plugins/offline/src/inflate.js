/**
 * Reading values deflated by refs.js `deflate`: what refers to blobs, and
 * restoring them. Kept apart from refs.js, which hashes with node:crypto, so
 * that code outside Node (a static site in the browser) restores them the
 * same way.
 */

/**
 * Hashes of the blobs a deflated value refers to directly. The blobs of
 * `$ref` markers hold deflated JSON and may refer to more.
 *
 * @param {unknown} value - A value as `deflate` returned it
 * @returns {string[]}
 */
export function blobRefs(value) {
  const hashes = []

  function walk(node) {
    if (Array.isArray(node)) return node.forEach(walk)
    if (!node || typeof node !== 'object') return

    const keys = Object.keys(node)
    if (keys.length === 1) {
      switch (keys[0]) {
        case '$ref':
        case '$str':
          hashes.push(node[keys[0]])
          return
        case '$json':
          return walk(node.$json)
        case '$esc':
          return Object.values(node.$esc).forEach(walk)
      }
    }

    Object.values(node).forEach(walk)
  }

  walk(value)

  return hashes
}

/**
 * Restore a value deflated by `deflate`.
 *
 * @param {unknown} value
 * @param {(hash: string) => string} getBlob - Returns a blob's text
 * @returns {unknown}
 */
export function inflate(value, getBlob) {
  function walk(node) {
    if (Array.isArray(node)) return node.map(walk)
    if (!node || typeof node !== 'object') return node

    const keys = Object.keys(node)

    if (keys.length === 1) {
      switch (keys[0]) {
        case '$ref':
          return walk(JSON.parse(getBlob(node.$ref)))
        case '$str':
          return getBlob(node.$str)
        case '$json':
          return JSON.stringify(walk(node.$json))
        case '$esc':
          return walkEntries(node.$esc)
      }
    }

    return walkEntries(node)
  }

  function walkEntries(object) {
    const out = {}
    for (const [k, v] of Object.entries(object)) out[k] = walk(v)
    return out
  }

  return walk(value)
}
