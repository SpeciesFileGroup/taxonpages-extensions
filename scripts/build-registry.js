#!/usr/bin/env node
/**
 * Build a TaxonPages package registry (registry.json).
 *
 * The repository decides WHICH packages are listed: every package.json under
 * the configured directories that declares a `taxonpages` manifest. npm
 * decides WHAT is listed for each one: version, description and compatibility
 * come from the latest published version, because that is what
 * `npm install <name>` installs. A package that is not published yet is left
 * out with a warning, so the registry never offers something that cannot be
 * installed.
 *
 * Usage:
 *   node scripts/build-registry.js [--out dist/registry.json] [--offline]
 *
 *   --out      Output path (default: dist/registry.json)
 *   --offline  Skip npm and use the repository manifests as they are.
 *              Meant for previewing the output locally, never for publishing.
 *
 * Configuration lives in registry.config.json at the repository root:
 *   { id, name, homepage, scope, branch, directories }
 *
 * Packages outside `scope` fail the build: the registry only lists packages
 * published by its owner.
 */

import { readFileSync, writeFileSync, mkdirSync, readdirSync, existsSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

export const SCHEMA_VERSION = 1
export const VALID_TYPES = ['panel', 'module', 'plugin']

const NPM_REGISTRY = 'https://registry.npmjs.org'
const NPM_TIMEOUT = 10000

/**
 * Read registry.config.json.
 *
 * @param {string} root - Repository root
 * @returns {{ id: string, name: string, homepage?: string, scope: string, branch: string, directories: string[] }}
 */
export function loadConfig(root) {
  const config = JSON.parse(readFileSync(join(root, 'registry.config.json'), 'utf-8'))

  for (const key of ['id', 'name', 'scope']) {
    if (typeof config[key] !== 'string' || !config[key]) {
      throw new Error(`registry.config.json: "${key}" is required`)
    }
  }

  return {
    branch: 'main',
    directories: ['panels', 'modules', 'plugins'],
    ...config
  }
}

/**
 * Find every TaxonPages package in the repository.
 *
 * Private packages are skipped. A package outside the configured scope, or
 * with an invalid manifest, is reported as an error.
 *
 * @param {string} root
 * @param {ReturnType<typeof loadConfig>} config
 * @returns {{ packages: Array<{ dir: string, pkg: object }>, errors: string[] }}
 */
export function collectPackages(root, config) {
  const packages = []
  const errors = []

  for (const directory of config.directories) {
    const base = join(root, directory)
    if (!existsSync(base)) continue

    const entries = readdirSync(base, { withFileTypes: true })
      .filter((d) => d.isDirectory())
      .sort((a, b) => a.name.localeCompare(b.name))

    for (const entry of entries) {
      const pkgPath = join(base, entry.name, 'package.json')
      if (!existsSync(pkgPath)) continue

      const dir = relative(root, join(base, entry.name)).split('\\').join('/')
      let pkg

      try {
        pkg = JSON.parse(readFileSync(pkgPath, 'utf-8'))
      } catch (err) {
        errors.push(`${dir}: invalid package.json (${err.message})`)
        continue
      }

      if (pkg.private === true) continue

      if (!pkg.name?.startsWith(`${config.scope}/`)) {
        errors.push(`${dir}: "${pkg.name}" is outside the ${config.scope} scope`)
        continue
      }

      if (!VALID_TYPES.includes(pkg.taxonpages?.type)) {
        errors.push(`${dir}: "${pkg.name}" has no valid taxonpages.type`)
        continue
      }

      packages.push({ dir, pkg })
    }
  }

  return { packages, errors }
}

/**
 * Fetch the latest published package.json of a package.
 *
 * @param {string} name
 * @param {typeof fetch} fetchImpl
 * @returns {Promise<object|null>} null when the package is not published
 */
export async function fetchPublished(name, fetchImpl = fetch) {
  const res = await fetchImpl(`${NPM_REGISTRY}/${name}/latest`, {
    signal: AbortSignal.timeout(NPM_TIMEOUT),
    headers: { Accept: 'application/json' }
  })

  if (res.status === 404) return null
  if (!res.ok) throw new Error(`npm returned ${res.status} for ${name}`)

  return res.json()
}

/**
 * Build one registry entry.
 *
 * @param {object} manifest - package.json to describe (published or local)
 * @param {object} options
 * @param {string} options.dir - Package directory, relative to the repository
 * @param {boolean} options.configurable - Ships a setup.schema.json
 * @param {string} [options.repository] - Web URL of the repository
 * @param {string} options.branch
 */
export function toEntry(manifest, { dir, configurable, repository, branch }) {
  const hub = manifest.taxonpages?.hub || {}
  const tree = repository ? `${repository}/tree/${branch}/${dir}` : null

  return {
    name: manifest.name,
    type: manifest.taxonpages.type,
    version: manifest.version,
    runtime: manifest.taxonpages.runtime === 'server' ? 'server' : 'static',
    title: typeof hub.title === 'string' ? hub.title : null,
    description: manifest.description || '',
    author: parseAuthor(manifest.author),
    keywords: Array.isArray(manifest.keywords) ? manifest.keywords : [],
    taxonpages: manifest.peerDependencies?.['@sfgrp/taxonpages'] || null,
    configurable,
    license: manifest.license || null,
    repository: tree,
    readme: repository ? `${repository}/blob/${branch}/${dir}/README.md` : null
  }
}

/**
 * Read a package.json `author` field: an object, or a string such as
 * "Name <email> (url)". The email is left out on purpose: the registry only
 * needs to say who made the package.
 *
 * @param {string|object} [author]
 * @returns {{ name: string, url: string|null }|null}
 */
export function parseAuthor(author) {
  if (typeof author === 'string') {
    const name = author.split(/[<(]/)[0].trim()
    return name ? { name, url: httpUrl(author.match(/\((.*)\)/)?.[1]) } : null
  }

  if (author && typeof author.name === 'string' && author.name.trim()) {
    return { name: author.name.trim(), url: httpUrl(author.url) }
  }

  return null
}

function httpUrl(value) {
  return typeof value === 'string' && /^https?:\/\//.test(value.trim()) ? value.trim() : null
}

/**
 * Turn a package.json `repository` field into a web URL.
 *
 * @param {string|object} [repository]
 * @returns {string|null}
 */
export function repositoryWebUrl(repository) {
  const url = typeof repository === 'string' ? repository : repository?.url
  if (!url) return null

  return url
    .replace(/^git\+/, '')
    .replace(/^git:\/\//, 'https://')
    .replace(/\.git$/, '')
}

/**
 * Build the registry document.
 *
 * @param {string} root
 * @param {object} [options]
 * @param {boolean} [options.offline] - Use repository manifests, skip npm
 * @param {typeof fetch} [options.fetchImpl]
 * @param {(message: string) => void} [options.warn]
 * @returns {Promise<object>}
 */
export async function buildRegistry(root, options = {}) {
  const { offline = false, fetchImpl = fetch, warn = console.warn } = options
  const config = loadConfig(root)
  const { packages, errors } = collectPackages(root, config)

  if (errors.length) {
    throw new Error(`Invalid packages:\n  ${errors.join('\n  ')}`)
  }

  const entries = []

  for (const { dir, pkg } of packages) {
    let manifest = pkg

    if (!offline) {
      manifest = await fetchPublished(pkg.name, fetchImpl)

      if (!manifest) {
        warn(`${pkg.name}: not published on npm, left out`)
        continue
      }

      if (manifest.version !== pkg.version) {
        warn(`${pkg.name}: repository has ${pkg.version}, npm has ${manifest.version}; listing ${manifest.version}`)
      }

      if (!VALID_TYPES.includes(manifest.taxonpages?.type)) {
        warn(`${pkg.name}@${manifest.version}: published version has no valid taxonpages.type, left out`)
        continue
      }
    }

    entries.push(
      toEntry(manifest, {
        dir,
        configurable: existsSync(join(root, dir, 'setup.schema.json')),
        repository: repositoryWebUrl(pkg.repository),
        branch: config.branch
      })
    )
  }

  return {
    schemaVersion: SCHEMA_VERSION,
    id: config.id,
    name: config.name,
    homepage: config.homepage || null,
    generatedAt: new Date().toISOString(),
    packages: entries
  }
}

function parseArgs(argv) {
  const args = { out: 'dist/registry.json', offline: false }

  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--offline') args.offline = true
    else if (argv[i] === '--out') args.out = argv[++i]
    else throw new Error(`Unknown argument: ${argv[i]}`)
  }

  return args
}

async function main() {
  const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
  const args = parseArgs(process.argv.slice(2))
  const registry = await buildRegistry(root, { offline: args.offline })
  const out = resolve(root, args.out)

  mkdirSync(dirname(out), { recursive: true })
  writeFileSync(out, JSON.stringify(registry, null, 2) + '\n', 'utf-8')

  console.log(`Wrote ${registry.packages.length} packages to ${relative(root, out)}`)
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((err) => {
    console.error(err.message)
    process.exit(1)
  })
}
