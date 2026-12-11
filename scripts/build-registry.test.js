import { describe, it, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { buildRegistry, repositoryWebUrl, parseAuthor } from './build-registry.js'

const created = []

afterEach(() => {
  while (created.length) rmSync(created.pop(), { recursive: true, force: true })
})

const CONFIG = {
  id: 'sfgrp',
  name: 'TaxonPages Official',
  homepage: 'https://example.org',
  scope: '@sfgrp',
  branch: 'main',
  directories: ['panels', 'plugins']
}

const REPOSITORY = {
  type: 'git',
  url: 'https://github.com/SpeciesFileGroup/taxonpages-extensions.git'
}

function createRepo(files) {
  const root = mkdtempSync(join(tmpdir(), 'registry-test-'))
  created.push(root)

  for (const [path, content] of Object.entries({ 'registry.config.json': CONFIG, ...files })) {
    const target = join(root, path)
    mkdirSync(dirname(target), { recursive: true })
    writeFileSync(target, typeof content === 'string' ? content : JSON.stringify(content))
  }

  return root
}

function pkg(name, type, extra = {}) {
  return { name, version: '1.0.0', description: `${name} description`, repository: REPOSITORY, taxonpages: { type }, ...extra }
}

/** A fake npm registry serving `published` (name -> package.json). */
function fakeNpm(published) {
  return async (url) => {
    const name = url.replace('https://registry.npmjs.org/', '').replace(/\/latest$/, '')
    const manifest = published[name]
    return manifest
      ? { ok: true, status: 200, json: async () => manifest }
      : { ok: false, status: 404, json: async () => ({}) }
  }
}

const silent = () => {}

describe('buildRegistry', () => {
  it('lists published packages with the metadata of their npm version', async () => {
    const root = createRepo({
      'panels/PanelGBIF/package.json': pkg('@sfgrp/taxonpages-panel-gbif', 'panel'),
      'plugins/offline/package.json': pkg('@sfgrp/taxonpages-plugin-offline', 'plugin', { version: '0.2.0' }),
      'plugins/offline/setup.schema.json': '{}'
    })

    const registry = await buildRegistry(root, {
      warn: silent,
      fetchImpl: fakeNpm({
        '@sfgrp/taxonpages-panel-gbif': pkg('@sfgrp/taxonpages-panel-gbif', 'panel', {
          author: { name: 'SpeciesFileGroup', email: 'someone@example.org' },
          taxonpages: { type: 'panel', hub: { title: 'GBIF' } }
        }),
        '@sfgrp/taxonpages-plugin-offline': pkg('@sfgrp/taxonpages-plugin-offline', 'plugin', {
          version: '0.1.0',
          taxonpages: { type: 'plugin', runtime: 'server' },
          peerDependencies: { '@sfgrp/taxonpages': '>=0.8.2' }
        })
      })
    })

    assert.equal(registry.schemaVersion, 1)
    assert.equal(registry.id, 'sfgrp')
    assert.deepEqual(
      registry.packages.map((p) => [p.name, p.type, p.version, p.runtime, p.taxonpages, p.configurable]),
      [
        ['@sfgrp/taxonpages-panel-gbif', 'panel', '1.0.0', 'static', null, false],
        // npm wins over the unpublished version bump in the repository
        ['@sfgrp/taxonpages-plugin-offline', 'plugin', '0.1.0', 'server', '>=0.8.2', true]
      ]
    )
    assert.equal(registry.packages[0].title, 'GBIF')
    assert.deepEqual(registry.packages[0].author, { name: 'SpeciesFileGroup', url: null })
    assert.equal(registry.packages[1].author, null)
    assert.equal(
      registry.packages[0].repository,
      'https://github.com/SpeciesFileGroup/taxonpages-extensions/tree/main/panels/PanelGBIF'
    )
    assert.equal(
      registry.packages[1].readme,
      'https://github.com/SpeciesFileGroup/taxonpages-extensions/blob/main/plugins/offline/README.md'
    )
  })

  it('leaves out packages that are not published and warns', async () => {
    const root = createRepo({
      'panels/PanelA/package.json': pkg('@sfgrp/taxonpages-panel-a', 'panel')
    })
    const warnings = []

    const registry = await buildRegistry(root, { warn: (m) => warnings.push(m), fetchImpl: fakeNpm({}) })

    assert.deepEqual(registry.packages, [])
    assert.match(warnings[0], /not published/)
  })

  it('fails when a package is outside the scope', async () => {
    const root = createRepo({
      'panels/PanelA/package.json': pkg('@someone/taxonpages-panel-a', 'panel')
    })

    await assert.rejects(buildRegistry(root, { offline: true }), /outside the @sfgrp scope/)
  })

  it('fails when a package has no valid taxonpages type', async () => {
    const root = createRepo({
      'panels/PanelA/package.json': pkg('@sfgrp/taxonpages-panel-a', 'widget')
    })

    await assert.rejects(buildRegistry(root, { offline: true }), /no valid taxonpages.type/)
  })

  it('skips private packages', async () => {
    const root = createRepo({
      'panels/PanelA/package.json': pkg('@someone/panel-a', 'panel', { private: true })
    })

    const registry = await buildRegistry(root, { offline: true })

    assert.deepEqual(registry.packages, [])
  })

  it('fails instead of dropping packages when npm cannot be reached', async () => {
    const root = createRepo({
      'panels/PanelA/package.json': pkg('@sfgrp/taxonpages-panel-a', 'panel')
    })
    const failing = async () => ({ ok: false, status: 503 })

    await assert.rejects(buildRegistry(root, { fetchImpl: failing }), /npm returned 503/)
  })
})

describe('repositoryWebUrl', () => {
  it('turns git URLs into web URLs', () => {
    assert.equal(repositoryWebUrl('git+https://github.com/a/b.git'), 'https://github.com/a/b')
    assert.equal(repositoryWebUrl({ url: 'git://github.com/a/b.git' }), 'https://github.com/a/b')
    assert.equal(repositoryWebUrl(undefined), null)
  })
})

describe('parseAuthor', () => {
  it('reads objects and strings, and never keeps the email', () => {
    assert.deepEqual(parseAuthor({ name: 'Ana', email: 'a@x.org', url: 'https://x.org' }), { name: 'Ana', url: 'https://x.org' })
    assert.deepEqual(parseAuthor('Ana Pérez <a@x.org> (https://x.org)'), { name: 'Ana Pérez', url: 'https://x.org' })
    assert.deepEqual(parseAuthor('Ana <a@x.org>'), { name: 'Ana', url: null })
    assert.deepEqual(parseAuthor('Ana (javascript:alert(1))'), { name: 'Ana', url: null })
    assert.equal(parseAuthor(''), null)
    assert.equal(parseAuthor(undefined), null)
  })
})
