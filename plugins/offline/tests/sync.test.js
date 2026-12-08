import { describe, it, expect } from 'vitest'
import { dirname, join } from 'node:path'
import { createRequire } from 'node:module'
import { loadSiteDatasets, runSync } from '../src/sync/sync.js'
import { loadPackageRecipes } from '../src/sync/packageRecipes.js'
import { panelsInLayout, isAvailableForRank } from '../src/sync/layout.js'
import { RemoteClient } from '../src/remote.js'
import { resolveOfflineConfig } from '../src/config.js'
import { canonicalKey, serializeParams } from '../src/params.js'
import { tempStore, tempDir, fakeFetch, writeFiles, jpeg } from './helpers.js'
import { serve } from '../src/recipes/index.js'
import { runKey } from '../src/recipes/modules/interactiveKeys/engine.js'
import { buildModel } from '../src/recipes/modules/interactiveKeys/model.js'
import { CS, D, MATRIX_ID, complexMatrixResponses, reader } from './fixtures/complexMatrix.js'

const require = createRequire(import.meta.url)
const packageRoot = dirname(require.resolve('@sfgrp/taxonpages/package.json'))

const SOURCE = 'https://tw.example.org/api/v1'
const GENUS = 'NomenclaturalRank::Iczn::GenusGroup::Genus'
const SPECIES = 'NomenclaturalRank::Iczn::SpeciesGroup::Species'

const configuration = {
  url: SOURCE,
  project_token: 't',
  i18n: { locales: ['en', 'es'] },
  taxa_page: {
    overview: {
      panels: [
        [
          [
            { id: 'panel:gallery', bind: { sort_order: ['Otu'] } },
            'panel:type-specimen',
            {
              id: 'panel:content',
              bind: { en: { params: { topic_id: [1] } }, es: { params: { topic_id: [2] } } }
            },
            'panel:map'
          ]
        ]
      ]
    }
  }
}

/**
 * A tiny project: genus OTU 1 with species 2 and 3. Every other request
 * answers an empty object, or an empty page for indexes.
 */
function tree(key) {
  const otu = key.match(/^otus\/(\d+)\?extend\[\]=parents$/)
  if (otu) {
    const id = Number(otu[1])
    const parents = id === 9 ? {} : id === 1 ? { Root: [{ id: 9 }] } : { Root: [{ id: 9 }], Aus: [{ id: 1 }] }
    return { data: { id, taxon_name_id: id * 10, global_id: `gid://Otu/${id}`, object_tag: `Taxon ${id}`, parents } }
  }

  const name = key.match(/^taxon_names\/(\d+)$/)
  if (name) return { data: { id: Number(name[1]), rank_string: name[1] === '10' ? GENUS : SPECIES } }

  if (key === 'otus/1/inventory/taxonomy.json?max_descendants_depth=1') {
    return { data: { descendants: [{ otu_id: 2 }, { otu_id: 3 }] } }
  }

  if (key === 'otus/1/inventory/distribution.json') {
    return { data: { cached_map: { id: 77, geo_json: '{}' } } }
  }

  // OTUs a filter by geographic area 5 finds: species 2 only.
  if (key.startsWith('otus?geo_shape_id')) {
    return { data: [{ id: 2, taxon_name_id: 20, object_tag: 'Taxon 2' }], headers: { 'pagination-total-pages': '1' } }
  }

  if (/^(sources|news|otus)\?/.test(key)) {
    return { data: [], headers: { 'pagination-total-pages': '1' } }
  }

  return { data: {} }
}

async function sync(store, fetch, { roots = [1], fresh = false, missing = false, signal, projectRoot = tempDir(), site = configuration, offline = {} } = {}) {
  const config = { ...resolveOfflineConfig({ ...site, offline: { roots, media: false, ...offline } }, '/tmp') }
  const remote = new RemoteClient({ url: SOURCE, token: 't', requestsPerSecond: 10000, retries: 0, fetch })

  return runSync({
    config,
    store,
    remote,
    configuration: site,
    packageRoot,
    projectRoot,
    fresh,
    missing,
    signal,
    logger: { info() {}, warn() {}, error() {} }
  })
}

describe('runSync', () => {
  it('walks a subtree and requests what each page shows', async () => {
    const store = tempStore()
    const { fetch, calls } = fakeFetch(tree)

    const result = await sync(store, fetch)

    expect(result).toMatchObject({ phase: 'completed', done: 3, failed: 0, queued: 3 })

    // Genus: aggregate map and its cached map; no type specimens.
    expect(calls).toContain('otus/1/inventory/distribution.json')
    expect(calls).toContain('cached_maps/77')
    expect(calls).not.toContain('otus/1/inventory/type_material.json')

    // Species: shapes and type specimens.
    expect(calls).toContain('otus/2/inventory/distribution.geojson')
    expect(calls).toContain('otus/3/inventory/type_material.json')

    // Gallery: once as the server renders it, once as the browser does.
    expect(calls.filter((c) => c.startsWith('otus/2/inventory/images.json'))).toHaveLength(2)

    // Content: one request per locale's topics.
    expect(calls).toContain('otus/2/inventory/content?topic_id[]=1&extend[]=depiction')
    expect(calls).toContain('otus/2/inventory/content?topic_id[]=2&extend[]=depiction')

    // Stored under the key the site will ask for.
    expect(store.getResponse('otus/1/inventory/taxonomy?max_descendants_depth=1').data.descendants).toHaveLength(2)
    expect(store.searchOtus('"taxon"*', 10)).toHaveLength(3)
  })

  it('syncs the OTU pages the synonyms link to, without walking their subtrees', async () => {
    // 1 has synonym 4 (and one without OTU); 2, synonym 5; 4 lists child 6.
    const withSynonyms = (key) => {
      if (key === 'otus/1/inventory/taxonomy.json?max_descendants_depth=1') {
        return { data: { nomenclatural_synonyms_otu_id: [4, null], descendants: [{ otu_id: 2 }, { otu_id: 3 }] } }
      }
      if (key === 'otus/2/inventory/taxonomy.json?max_descendants_depth=1') {
        return { data: { nomenclatural_synonyms_otu_id: [5], descendants: [] } }
      }
      if (key === 'otus/4/inventory/taxonomy.json?max_descendants_depth=1') {
        return { data: { descendants: [{ otu_id: 6 }] } }
      }
      return tree(key)
    }
    const { fetch, calls } = fakeFetch(withSynonyms)

    const result = await sync(tempStore(), fetch)

    const pages = calls.filter((c) => /^otus\/\d+\?extend\[\]=parents$/.test(c)).map((c) => Number(c.match(/\d+/)[0]))
    expect([...new Set(pages)].sort()).toEqual([1, 2, 3, 4, 5])
    expect(result).toMatchObject({ done: 5, failed: 0 })
  })

  it('requests the page of an invalid name as the site does, and syncs the page of its valid name', async () => {
    // 2 is an invalid name, valid name on OTU 7; 3 has no rank.
    const withInvalid = (key) => {
      if (key === 'taxon_names/20') return { data: { id: 20, is_valid: false, rank_string: SPECIES } }
      if (key === 'taxon_names/20/inventory/summary?extend[]=type_taxon_name_relationship') {
        return { data: { valid_name: { id: 70, otu_id: 7 } } }
      }
      if (key === 'taxon_names/30') return { data: { id: 30, is_valid: true } }
      return tree(key)
    }
    const { fetch, calls } = fakeFetch(withInvalid)

    const result = await sync(tempStore(), fetch)

    expect(result).toMatchObject({ done: 4, failed: 0 })
    expect(calls).toContain('otus/7?extend[]=parents')

    // Invalid name: its own OTU only.
    const images = (id) => calls.filter((c) => c.startsWith(`otus/${id}/inventory/images.json`))
    expect(images(2)).toHaveLength(2)
    expect(images(2).every((c) => c.includes('otu_scope[]=all') && !c.includes('coordinate_otus'))).toBe(true)
    expect(images(7)).toHaveLength(2)
    expect(images(7).every((c) => c.includes('otu_scope[]=coordinate_otus'))).toBe(true)
    expect(calls).toContain('otus/2/inventory/distribution.geojson?coordinate_otus=false')
    expect(calls).toContain('otus/2/inventory/distribution_is_absent.geojson?coordinate_otus=false')
    expect(calls).not.toContain('otus/2/inventory/distribution.geojson')

    // Valid name: with its coordinate OTUs.
    expect(calls).toContain('otus/7/inventory/distribution.geojson')
    expect(calls).toContain('otus/7/inventory/distribution_is_absent.geojson')

    // No rank: mapped as a species, not as an aggregate.
    expect(calls).toContain('otus/3/inventory/distribution.geojson')
    expect(calls).not.toContain('otus/3/inventory/distribution.json')
  })

  it('maps the absences of the aggregate map with the coordinate OTUs, when the shapes fail', async () => {
    const { fetch, calls } = fakeFetch((key) => {
      if (key === 'taxon_names/20') return { data: { id: 20, is_valid: false, rank_string: SPECIES } }
      if (key === 'otus/2/inventory/distribution.geojson?coordinate_otus=false') return { status: 404, data: {} }
      return tree(key)
    })

    await sync(tempStore(), fetch)

    expect(calls).toContain('otus/2/inventory/distribution.json')
    expect(calls).toContain('otus/2/inventory/distribution_is_absent.geojson')
    expect(calls).not.toContain('otus/2/inventory/distribution_is_absent.geojson?coordinate_otus=false')
  })

  it('requests the tags of the biological associations where the panel shows them', async () => {
    const site = {
      ...configuration,
      taxa_page: {
        overview: { panels: [[[{ id: 'panel:biological-associations', bind: { tags: true } }]]] },
        other: { panels: [[['panel:biological-associations']]] }
      }
    }
    const { fetch, calls } = fakeFetch((key) =>
      key.startsWith('biological_associations/basic?') && key.includes('otu_id][]=1&')
        ? { data: [{ id: 41 }, { id: 42 }], headers: { 'pagination-total-pages': '1' } }
        : tree(key)
    )

    await sync(tempStore(), fetch, { site })

    expect(calls).toContain('tags?tag_object_type[]=BiologicalAssociation&tag_object_id[]=41&tag_object_id[]=42&per=200')
    // Without `tags` in its bind, the panel does not request them.
    expect(calls.filter((c) => c.startsWith('tags?') && c.includes('tag_object_id[]=41'))).toHaveLength(1)
  })

  it('resumes an interrupted run without fetching again', async () => {
    const store = tempStore()
    const first = fakeFetch(tree)
    const controller = new AbortController()

    // Stop as soon as the first OTU page is done.
    const interrupted = await sync(store, (url, init) => {
      if (url.includes('otus/2')) controller.abort()
      return first.fetch(url, init)
    }, { signal: controller.signal })

    expect(interrupted.phase).toBe('interrupted')

    const second = fakeFetch(tree)
    const resumed = await sync(store, second.fetch)

    expect(resumed).toMatchObject({ phase: 'completed', failed: 0 })
    expect(resumed.skipped).toBeGreaterThan(0)
    // Nothing requested twice across the two runs, but for project-wide lists.
    const repeated = second.calls.filter((c) => first.calls.includes(c) && !/^(otus|sources|news)\?/.test(c))
    expect(repeated).toEqual([])
  })

  it('stops during the project-wide lists when aborted', async () => {
    const store = tempStore()
    const controller = new AbortController()
    const { fetch, calls } = fakeFetch((key) => {
      if (key.startsWith('sources?')) {
        controller.abort()
        return { data: [{ id: 1, cached: 'A' }], headers: { 'pagination-total-pages': '40' } }
      }
      return tree(key)
    })

    const result = await sync(store, fetch, { signal: controller.signal })

    expect(result.phase).toBe('interrupted')
    expect(calls.filter((c) => c.startsWith('sources?'))).toHaveLength(1)
    expect(calls.some((c) => c.startsWith('otus/1?'))).toBe(false)
  })

  it('starts over when asked, or when the previous run completed', async () => {
    const store = tempStore()
    await sync(store, fakeFetch(tree).fetch)

    const again = fakeFetch(tree)
    const result = await sync(store, again.fetch)

    expect(result.run).toBe(2)
    expect(result.skipped).toBe(0)
    expect(again.calls).toContain('otus/1?extend[]=parents')
  })

  it('downloads media apart from the pages, and keeps what is left for the next run', async () => {
    const IMAGE = 'https://img.example.org/2.jpg'
    const routes = (key) => {
      if (key.startsWith('otus/2/inventory/images.json')) return { data: { images: { 1: { thumb: IMAGE } } } }
      if (key === IMAGE) return { body: Buffer.from('jpg') }
      return tree(key)
    }
    const store = tempStore()

    const first = fakeFetch(routes)
    const offline = (url, init) => (url === IMAGE ? Promise.reject(new TypeError('fetch failed')) : first.fetch(url, init))
    const result = await sync(store, offline, { offline: { media: true } })

    // The pages do not wait for their media, nor fail with them.
    expect(result).toMatchObject({ phase: 'completed', done: 3, failed: 0, media: 0 })
    expect(store.queuedMedia()).toEqual([{ key: IMAGE, url: IMAGE, field: 'thumb' }])

    const again = await sync(store, fakeFetch(routes).fetch, { offline: { media: true } })

    expect(again.media).toBe(1)
    expect(store.queuedMedia()).toEqual([])
    expect(store.getMedia(IMAGE).hash).toBeTruthy()
  })

  it('converts full-size images as configured, and not the other sizes', async () => {
    const FULL = 'images/5/scale_to_box/0/0/1200/600/1200/600'
    const THUMB = 'https://img.example.org/t5.jpg'
    const [full, thumb] = await Promise.all([jpeg(1200, 600), jpeg(100, 50)])
    const { fetch } = fakeFetch((key) => {
      if (key.startsWith('otus/2/inventory/images.json')) {
        return { data: { images: { 5: { original_png: `/api/v1/${FULL}`, thumb: THUMB } } } }
      }
      if (key === FULL) return { body: full }
      if (key === THUMB) return { body: thumb }
      return tree(key)
    })
    const store = tempStore()

    const result = await sync(store, fetch, { offline: { media: true, images: { format: 'webp', max_size: 400 } } })

    expect(store.getMedia(FULL).content_type).toBe('image/webp')
    expect(store.getMedia(FULL).size).toBeLessThan(full.length)
    expect(store.getMedia(THUMB).content_type).toBe('image/jpeg')
    expect(result.converted).toMatchObject({ files: 1, bytesBefore: full.length })
  })

  it('times a run across the sessions of a resumed one', async () => {
    const store = tempStore()
    const controller = new AbortController()
    const first = fakeFetch(tree)

    await sync(store, (url, init) => {
      if (url.includes('otus/2')) controller.abort()
      return first.fetch(url, init)
    }, { signal: controller.signal })

    // As if the first session had taken a minute.
    store.setMeta('sync.run', { ...store.getMeta('sync.run'), elapsedMs: 60000 })

    const resumed = await sync(store, fakeFetch(tree).fetch)

    expect(resumed.phase).toBe('completed')
    expect(resumed.elapsed).toBeGreaterThanOrEqual(60000)
    expect(store.getMeta('sync.run').elapsedMs).toBe(resumed.elapsed)

    // A new run starts its own clock.
    const next = await sync(store, fakeFetch(tree).fetch)
    expect(next.elapsed).toBeLessThan(60000)
  })

  it('stores every page of a paginated list', async () => {
    const store = tempStore()
    const { fetch, calls } = fakeFetch((key) => {
      const page = key.match(/^sources\?.*page=(\d+)/)
      if (page) return { data: [{ id: Number(page[1]), cached: `Source ${page[1]}` }], headers: { 'pagination-total-pages': '3' } }
      return tree(key)
    })

    await sync(store, fetch)

    expect(calls.filter((c) => c.startsWith('sources?'))).toHaveLength(3)
    expect(store.querySources({ page: 1, per: 10 }).total).toBe(3)
  })

  it('syncs the pages when project-wide data fails, and fetches it again next run', async () => {
    const store = tempStore()
    const { fetch } = fakeFetch((key) => (key === 'stats' ? { status: 500, data: {} } : tree(key)))

    const result = await sync(store, fetch)

    expect(result).toMatchObject({ phase: 'completed', done: 3, failed: 0 })
    expect(store.getMeta('sync.project_done_run')).toBeUndefined()
  })

  it('records a failing OTU and carries on', async () => {
    const store = tempStore()
    const { fetch } = fakeFetch((key) => (key.startsWith('otus/3?') ? { status: 500, data: {} } : tree(key)))

    const result = await sync(store, fetch)

    expect(result).toMatchObject({ done: 2, failed: 1 })
    expect(store.stats().failedOtus).toBe(1)
  })
})

describe('datasets', () => {
  const IMAGE = 'images/abc?extend[]=attribution&extend[]=depictions&extend[]=source'
  const THUMB = 'https://img.example.org/abc.jpg'

  /** Species 2 maps a specimen (with two images, one elsewhere) and a field occurrence. */
  function withPoints(key) {
    if (key === 'otus/2/inventory/distribution.geojson') {
      return {
        data: {
          type: 'FeatureCollection',
          features: [
            { properties: { base: { type: 'CollectionObject', id: 50 } } },
            { properties: { base: { type: 'FieldOccurrence', id: 60 } } },
            { properties: { base: { type: 'AssertedDistribution', id: 70 } } }
          ]
        }
      }
    }
    if (key === 'collection_objects/50/dwc') {
      return { data: { catalogNumber: 'X1', associatedMedia: `${SOURCE}/images/abc | https://elsewhere.org/img/1` } }
    }
    if (key === 'field_occurrences/60/dwc') return { data: { eventDate: '2020-01-01' } }
    if (key === IMAGE) return { data: { id: 1, thumb: THUMB } }
    if (key === THUMB) return { body: Buffer.from('jpg') }
    return tree(key)
  }

  const dwcCalls = (calls) => calls.filter((c) => /dwc$|^images\//.test(c)).sort()

  it('leaves the map point details out unless included', async () => {
    const { fetch, calls } = fakeFetch(withPoints)
    await sync(tempStore(), fetch)
    expect(dwcCalls(calls)).toEqual([])
  })

  it('stores the table of every map point, and the images it lists', async () => {
    const store = tempStore()
    const { fetch, calls } = fakeFetch(withPoints)

    await sync(store, fetch, { offline: { media: true, include: { 'map:dwc': true } } })

    // Only API images: the site loads the other from the network anyway.
    expect(dwcCalls(calls)).toEqual(['collection_objects/50/dwc', 'field_occurrences/60/dwc', IMAGE])
    expect(store.getResponse('collection_objects/50/dwc').data.catalogNumber).toBe('X1')
    // Found again by the key the site asks with, from the rewritten link plus
    // the token DwcCategories.js appends.
    const asked = canonicalKey('/images/abc', [
      ['project_token', 't'],
      ...serializeParams({ extend: ['attribution', 'depictions', 'source'] })
    ])
    expect(store.getResponse(asked).data.id).toBe(1)
    expect(store.getMedia(THUMB).hash).toBeTruthy()

    const sizes = store.datasetSizes()
    expect(sizes['map:dwc'].items).toBe(3)
    expect(sizes['media:thumb'].items).toBe(1)
    expect(sizes.page.items).toBeGreaterThan(0)
  })

  it('does not fetch a panel left out', async () => {
    const { fetch, calls } = fakeFetch(tree)

    await sync(tempStore(), fetch, { offline: { include: { 'panel:gallery': false, 'project:bibliography': false } } })

    expect(calls.some((c) => c.includes('inventory/images'))).toBe(false)
    expect(calls.some((c) => c.startsWith('sources?'))).toBe(false)
    expect(calls.some((c) => c.includes('inventory/content'))).toBe(true)
  })

  it('adds a dataset fetching only what is missing', async () => {
    const store = tempStore()
    await sync(store, fakeFetch(withPoints).fetch)

    const second = fakeFetch(withPoints)
    const result = await sync(store, second.fetch, { missing: true, offline: { include: { 'map:dwc': true } } })

    expect(result).toMatchObject({ phase: 'completed', missing: true, failed: 0 })
    // Nothing stored is fetched again; the empty bibliography and news of
    // this project are listed again, having nothing stored.
    const fetched = second.calls.filter((c) => !/^(sources|news)\?/.test(c)).sort()
    expect(fetched).toEqual(dwcCalls(second.calls))
    expect(fetched).toHaveLength(3)
  })

  it('prunes what only datasets left out need', async () => {
    const store = tempStore()
    const include = { 'map:dwc': true }
    await sync(store, fakeFetch(withPoints).fetch, { offline: { media: true, include } })

    const { pruneDatasets } = await import('../src/prune.js')
    const { resolveDatasets } = await import('../src/datasets.js')
    const { default: { datasets: mapDatasets } } = await import('../src/recipes/panels/map.js')
    const datasets = resolveDatasets({
      panels: ['panel:map'],
      recipeDatasets: mapDatasets,
      include: { 'map:dwc': false, 'media:thumb': false }
    })

    const result = pruneDatasets({ store, datasets })

    expect(result).toMatchObject({ responses: 3, media: 1, files: 1 })
    expect(store.getResponse('collection_objects/50/dwc')).toBeNull()
    expect(store.getMedia(THUMB)).toBeNull()
    // Pages are kept, and still read back whole.
    expect(store.getResponse(canonicalKey('/otus/2', serializeParams({ extend: ['parents'] }))).data.id).toBe(2)
  })
})

describe('interactive keys', () => {
  const MEDIUM = 'https://tw.example.org/s/medium'
  const keysSite = { ...configuration, taxa_page: { overview: { panels: [[['panel:keys']]] } } }

  /** Species 2 lists the complex matrix of the TaxonWorks specs, answered as stored. */
  function withKey(responses) {
    return (key) => {
      if (key === 'otus/2/inventory/keys') {
        return { data: { observation_matrices: { in: [{ id: MATRIX_ID, is_media: false }] }, leads: {} } }
      }
      if (key === MEDIUM) return { body: Buffer.from('jpg') }

      const [path, query = ''] = key.split('?')
      return responses.get(canonicalKey(path, new URLSearchParams(query))) ?? tree(key)
    }
  }

  it('stores what the key is computed from, and answers it as the fixture does', async () => {
    const responses = complexMatrixResponses({ observationsPerPage: 30 })
    const store = tempStore()
    const { fetch, calls } = fakeFetch(withKey(responses))

    const result = await sync(store, fetch, { site: keysSite, offline: { media: true } })
    expect(result).toMatchObject({ phase: 'completed', failed: 0 })

    // Every stored piece was asked for, once
    const asked = new Set(calls.map((c) => canonicalKey(c.split('?')[0], new URLSearchParams(c.split('?')[1] || ''))))
    for (const key of responses.keys()) expect(asked).toContain(key)

    // Only the figure distinguish shows
    expect(store.getMedia(MEDIUM).hash).toBeTruthy()
    expect(calls).not.toContain('https://tw.example.org/s/original')
    expect(calls).not.toContain('https://tw.example.org/s/thumb')

    const query = new URLSearchParams({ selected_descriptors: `${D(1)}:${CS(1)}`, otu_filter: '' })
    const answer = serve(`observation_matrices/${MATRIX_ID}/key`, query, store)
    const expected = runKey(buildModel(reader(responses), MATRIX_ID), query)

    expect(answer.status).toBe(200)
    expect(answer.data).toEqual(expected)
    expect(answer.data.remaining).toHaveLength(4)

    // The keys of each of the 3 OTU pages are the panel's request, shared, not made again
    expect(calls.filter((c) => c === 'otus/2/inventory/keys')).toHaveLength(1)
    const sizes = store.datasetSizes()
    expect(sizes['keys:interactive'].items).toBe(responses.size + 3)
    expect(sizes['media:medium'].items).toBe(1)
  })

  it('leaves the keys out when their dataset is', async () => {
    const { fetch, calls } = fakeFetch(withKey(complexMatrixResponses()))

    await sync(tempStore(), fetch, { site: keysSite, offline: { include: { 'keys:interactive': false } } })

    expect(calls).toContain('otus/2/inventory/keys')
    expect(calls.some((c) => c.startsWith('observation_matrices/'))).toBe(false)
  })

  it('leaves the keys out where the layout does not show the keys panel', async () => {
    const { fetch, calls } = fakeFetch(withKey(complexMatrixResponses()))

    await sync(tempStore(), fetch)

    expect(calls.some((c) => c.includes('inventory/keys') || c.startsWith('observation_matrices/'))).toBe(false)
  })

  it('falls through when the matrix is not stored', () => {
    const query = new URLSearchParams()
    expect(serve(`observation_matrices/${MATRIX_ID}/key`, query, tempStore())).toBeNull()
  })
})

describe('panelsInLayout', () => {
  it('collects each panel with its binds and rank limits', () => {
    const panels = panelsInLayout(
      {
        a: { panels: [[['panel:map', { id: 'panel:sounds', rank_group: ['GenusGroup'] }]]] },
        b: { rank_group: ['SpeciesGroup'], panels: [[['panel:map']]] }
      },
      (bind) => [bind]
    )

    expect(panels.get('panel:map')).toHaveLength(2)
    expect(panels.get('panel:sounds')[0].rankGroups).toEqual([[], ['GenusGroup']])
    expect(panels.get('panel:map')[1].rankGroups).toEqual([['SpeciesGroup'], []])
  })

  it('applies both tab and panel rank limits', () => {
    expect(isAvailableForRank([[], []], SPECIES)).toBe(true)
    expect(isAvailableForRank([['SpeciesGroup'], []], GENUS)).toBe(false)
    expect(isAvailableForRank([[], ['GenusGroup', 'SpeciesGroup']], SPECIES)).toBe(true)
  })
})

describe('recipes from packages', () => {
  const withPanel = (id, bind) => ({
    ...configuration,
    taxa_page: { overview: { panels: [[[{ id, bind }, 'panel:map']]] } }
  })

  it('runs a local panel recipe where the layout shows it, with its binds and rank limits', async () => {
    const projectRoot = tempDir()
    writeFiles(projectRoot, {
      'package.json': '{}',
      'panels/PanelEty/main.js': 'export default {}',
      'panels/PanelEty/offline.js': `
        export default {
          panel: 'panel:ety',
          rankGroup: ['SpeciesGroup'],
          hooks: {
            async otu(ctx, binds) {
              await ctx.get('/taxon_name_classifications', { taxon_name_id: ctx.taxonId, per: binds[0].per })
            }
          }
        }`
    })
    const { fetch, calls } = fakeFetch(tree)

    await sync(tempStore(), fetch, { projectRoot, site: withPanel('panel:ety', { per: 5 }) })

    const requested = calls.filter((c) => c.startsWith('taxon_name_classifications'))
    expect(requested.sort()).toEqual([
      'taxon_name_classifications?taxon_name_id=20&per=5',
      'taxon_name_classifications?taxon_name_id=30&per=5'
    ])
  })

  it('runs recipes without a panel on every OTU, and project recipes once, given the site', async () => {
    const projectRoot = tempDir()
    writeFiles(projectRoot, {
      'package.json': JSON.stringify({ dependencies: { 'taxonpages-module-home': '1.0.0' } }),
      'modules/scrutiny/router/index.js': 'export default []',
      'modules/scrutiny/offline.js': `
        export default {
          hooks: { async otu(ctx) { await ctx.get('/data_attributes', { attribute_subject_id: ctx.otuId }) } }
        }`,
      'node_modules/taxonpages-module-home/package.json': JSON.stringify({
        name: 'taxonpages-module-home',
        version: '1.0.0',
        taxonpages: { type: 'module', offline: './sync/recipe.js' }
      }),
      'node_modules/taxonpages-module-home/src/router/index.js': 'export default []',
      // A function: it receives the site, and reads its configuration.
      'node_modules/taxonpages-module-home/sync/recipe.js': `
        export default async function ({ configuration }) {
          const per = configuration.i18n.locales.length + 1
          return { hooks: { async project(ctx) { await ctx.get('/taxon_names', { per }) } } }
        }`
    })
    const { fetch, calls } = fakeFetch(tree)

    await sync(tempStore(), fetch, { projectRoot })

    expect(calls.filter((c) => c.startsWith('data_attributes'))).toHaveLength(3)
    expect(calls.filter((c) => c === 'taxon_names?per=3')).toHaveLength(1)
  })

  it('lets a package replace the core recipe of a panel it overrides', async () => {
    const projectRoot = tempDir()
    writeFiles(projectRoot, {
      'package.json': '{}',
      'panels/PanelMap/main.js': 'export default {}',
      'panels/PanelMap/offline.js': `
        export default { panel: 'panel:map', hooks: { async otu(ctx) { await ctx.get('/my/map/' + ctx.otuId) } } }`
    })
    const { fetch, calls } = fakeFetch(tree)

    await sync(tempStore(), fetch, { projectRoot })

    expect(calls).toContain('my/map/1')
    expect(calls.some((c) => c.includes('distribution'))).toBe(false)
  })

  describe('datasets of panels', () => {
    const layout = (...panels) => ({ ...configuration, taxa_page: { overview: { panels: [[panels]] } } })

    async function datasetsOf(site, projectRoot = tempDir()) {
      const datasets = await loadSiteDatasets({
        config: resolveOfflineConfig({ ...site, offline: {} }, '/tmp'),
        configuration: site,
        packageRoot,
        projectRoot,
        logger: { warn() {} }
      })
      return new Map(datasets.list.map((dataset) => [dataset.id, dataset]))
    }

    it('lists those of the panels the layout shows, and only those', async () => {
      const shown = await datasetsOf(layout('panel:map', 'panel:keys'))
      expect(shown.has('map:dwc')).toBe(true)
      expect(shown.has('keys:interactive')).toBe(true)

      const without = await datasetsOf(layout('panel:gallery'))
      expect(without.has('map:dwc')).toBe(false)
      expect(without.has('keys:interactive')).toBe(false)
      // Datasets of no panel stay.
      expect(without.has('project:news')).toBe(true)
    })

    it('lists those of the recipe a package replaces a panel with, not the core one', async () => {
      const projectRoot = tempDir()
      writeFiles(projectRoot, {
        'package.json': '{}',
        'panels/PanelMap/main.js': 'export default {}',
        'panels/PanelMap/offline.js': `
          export default {
            panel: 'panel:map',
            datasets: [
              { id: 'map:dwc', group: 'map', label: 'My point details', default: true },
              { id: 'my-map:layers', label: 'Extra layers' }
            ],
            hooks: { async otu() {} }
          }`,
        'panels/PanelOther/main.js': 'export default {}',
        'panels/PanelOther/offline.js': `
          export default {
            panel: 'panel:other',
            datasets: [{ id: 'other:extra', label: 'Extra' }],
            hooks: { async otu() {} }
          }`
      })

      const datasets = await datasetsOf(layout('panel:map'), projectRoot)

      expect(datasets.get('map:dwc')).toMatchObject({ label: 'My point details', included: true, source: 'PanelMap' })
      expect(datasets.has('my-map:layers')).toBe(true)
      // A package panel the layout does not show.
      expect(datasets.has('other:extra')).toBe(false)
    })

    it('keeps those of a module the panel opens when a package replaces the panel', async () => {
      const projectRoot = tempDir()
      writeFiles(projectRoot, {
        'package.json': '{}',
        'panels/PanelKeys/main.js': 'export default {}',
        'panels/PanelKeys/offline.js': `export default { panel: 'panel:keys', hooks: { async otu() {} } }`
      })

      const datasets = await datasetsOf(layout('panel:keys'), projectRoot)

      // The interactive keys module still syncs where the layout shows the panel.
      expect(datasets.has('keys:interactive')).toBe(true)
    })
  })

  it('fails the OTU with the package named when its recipe throws', async () => {
    const projectRoot = tempDir()
    writeFiles(projectRoot, {
      'package.json': '{}',
      'panels/PanelBad/main.js': 'export default {}',
      'panels/PanelBad/offline.js': `export default { hooks: { async otu() { throw new Error('boom') } } }`
    })
    const store = tempStore()
    const warnings = []
    const { fetch } = fakeFetch(tree)

    const result = await runSync({
      config: resolveOfflineConfig({ ...configuration, offline: { roots: [1], media: false } }, '/tmp'),
      store,
      remote: new RemoteClient({ url: SOURCE, token: 't', requestsPerSecond: 10000, retries: 0, fetch }),
      configuration,
      packageRoot,
      projectRoot,
      logger: { info() {}, warn: (m) => warnings.push(m), error() {} }
    })

    expect(result.failed).toBe(3)
    expect(warnings[0]).toMatch(/PanelBad: boom/)
  })

  it('ignores a manifest path that leaves the package', async () => {
    const projectRoot = tempDir()
    writeFiles(projectRoot, {
      'package.json': JSON.stringify({ dependencies: { 'taxonpages-panel-evil': '1.0.0' } }),
      'node_modules/taxonpages-panel-evil/package.json': JSON.stringify({
        name: 'taxonpages-panel-evil',
        version: '1.0.0',
        taxonpages: { type: 'panel', offline: '../outside.js' }
      }),
      'node_modules/taxonpages-panel-evil/src/main.js': 'export default {}',
      'node_modules/outside.js': `export default { hooks: { async project(ctx) { await ctx.get('/pwned') } } }`
    })
    const { fetch, calls } = fakeFetch(tree)

    await sync(tempStore(), fetch, { projectRoot })

    expect(calls).not.toContain('pwned')
  })

  it('warns about recipes that would silently never run', async () => {
    const projectRoot = tempDir()
    writeFiles(projectRoot, {
      'package.json': '{}',
      'panels/PanelNamed/main.js': 'export default {}',
      'panels/PanelNamed/offline.js': `export const panel = 'panel:named'; export async function otu() {}`,
      'panels/PanelTypo/main.js': 'export default {}',
      'panels/PanelTypo/offline.js': `export default { panel: 'panel:typo', hooks: { otus() {} } }`,
      'panels/PanelFlat/main.js': 'export default {}',
      'panels/PanelFlat/offline.js': `export default { panel: 'panel:flat', otu() {} }`
    })
    const warnings = []

    const recipes = await loadPackageRecipes({
      projectRoot,
      packageRoot,
      configuration,
      logger: { warn: (message) => warnings.push(message) }
    })

    expect(recipes.panels.size).toBe(0)
    expect(warnings).toEqual(
      expect.arrayContaining([
        expect.stringMatching(/PanelNamed: .*by name; export the recipe by default/),
        expect.stringMatching(/PanelTypo: unknown hook `otus`\. Did you mean `otu`\?/),
        expect.stringMatching(/PanelFlat: unknown `otu` .*hooks go under `hooks`/)
      ])
    )
  })
})

describe('list scope', () => {
  // A filter by geographic area, as Filter OTUs writes it.
  const area = { geo_shape_id: [5], geo_shape_type: ['GeographicArea'], geo_mode: false }
  const listing = (calls) => calls.find((c) => c.startsWith('otus?geo_shape_id'))
  const pages = (calls) =>
    calls.filter((c) => /^otus\/\d+\?extend\[\]=parents$/.test(c)).map((c) => Number(c.match(/\d+/)[0])).sort()

  it('syncs the OTUs a filter finds, without walking their subtrees', async () => {
    const { fetch, calls } = fakeFetch(tree)

    const result = await sync(tempStore(), fetch, { roots: [], offline: { otu_filter: area } })

    expect(listing(calls)).toBe('otus?geo_shape_id[]=5&geo_shape_type[]=GeographicArea&geo_mode=false&per=500&page=1')
    expect(pages(calls)).toEqual([2])
    expect(result).toMatchObject({ done: 1, failed: 0 })
  })

  it('adds the OTUs of the synonyms of every OTU in scope', async () => {
    const { fetch, calls } = fakeFetch((key) =>
      key === 'otus/2/inventory/taxonomy.json?max_descendants_depth=1'
        ? { data: { nomenclatural_synonyms_otu_id: [5], descendants: [] } }
        : tree(key)
    )

    const result = await sync(tempStore(), fetch, { roots: [], offline: { otu_filter: area } })

    expect(pages(calls)).toEqual([2, 5])
    expect(result).toMatchObject({ done: 2, failed: 0 })
  })

  it('limits a filter to the subtrees of the roots', async () => {
    const { fetch, calls } = fakeFetch(tree)

    await sync(tempStore(), fetch, { roots: [1], offline: { otu_filter: area } })

    expect(listing(calls)).toContain('&taxon_name_id[]=10&descendants=true')
    expect(pages(calls)).toEqual([1, 2]) // 1 only to read its taxon name
  })

  it('adds the ancestors of every OTU in scope, without their subtrees', async () => {
    const { fetch, calls } = fakeFetch(tree)

    const result = await sync(tempStore(), fetch, { roots: [], offline: { otu_filter: area, include_ancestors: true } })

    // 2, then its breadcrumb (9, 1); not 1's other child, 3.
    expect(pages(calls)).toEqual([1, 2, 9])
    expect(result.done).toBe(3)
  })

  it('adds ancestors to a subtree too', async () => {
    const { fetch, calls } = fakeFetch(tree)

    await sync(tempStore(), fetch, { roots: [1], offline: { include_ancestors: true } })

    expect(pages(calls)).toEqual([1, 2, 3, 9])
  })

  it('starts a new run when the scope changes', async () => {
    const store = tempStore()
    const controller = new AbortController()
    const first = fakeFetch(tree)

    await sync(store, (url, init) => {
      if (url.includes('otus/2')) controller.abort()
      return first.fetch(url, init)
    }, { signal: controller.signal })

    const result = await sync(store, fakeFetch(tree).fetch, { offline: { include_ancestors: true } })

    expect(result.run).toBe(2)
    expect(result.skipped).toBe(0)
  })
})

describe('filter scope', () => {
  const pages = (calls) =>
    calls.filter((c) => /^otus\/\d+\?extend\[\]=parents$/.test(c)).map((c) => Number(c.match(/\d+/)[0])).sort()

  // OTUs tagged 4: species 3 only.
  const tagged = (key) =>
    key.startsWith('otus?tag_id')
      ? { data: [{ id: 3, taxon_name_id: 30, object_tag: 'Taxon 3' }], headers: { 'pagination-total-pages': '1' } }
      : tree(key)

  it('syncs the OTUs a TaxonWorks filter finds, without walking their subtrees', async () => {
    const { fetch, calls } = fakeFetch(tagged)

    const result = await sync(tempStore(), fetch, { roots: [], offline: { otu_filter: { tag_id: [4], per: 50 } } })

    expect(calls.find((c) => c.startsWith('otus?tag_id'))).toBe('otus?tag_id[]=4&per=500&page=1')
    expect(pages(calls)).toEqual([3])
    expect(result).toMatchObject({ done: 1, failed: 0, scope: { otuFilter: 'tag_id[]=4' } })
  })

  it('limits a filter to the subtrees of the roots', async () => {
    const { fetch, calls } = fakeFetch(tagged)

    await sync(tempStore(), fetch, { roots: [1], offline: { otu_filter: { tag_id: [4] } } })

    expect(calls.find((c) => c.startsWith('otus?tag_id'))).toBe('otus?tag_id[]=4&taxon_name_id[]=10&descendants=true&per=500&page=1')
    expect(pages(calls)).toEqual([1, 3]) // 1 only to read its taxon name
  })

  it('stops when the filter sets what the roots set', async () => {
    await expect(
      sync(tempStore(), fakeFetch(tagged).fetch, { roots: [1], offline: { otu_filter: { taxon_name_id: [99] } } })
    ).rejects.toThrow('taxon_name_id')
  })
})

describe('ancestorIds', () => {
  it('lists the OTU ids of a breadcrumb', async () => {
    const { ancestorIds } = await import('../src/sync/sync.js')
    expect(ancestorIds({ parents: { Root: [{ id: 9 }], Aus: [{ id: 1 }, { id: 4 }], Bad: null } })).toEqual([9, 1, 4])
  })
})
