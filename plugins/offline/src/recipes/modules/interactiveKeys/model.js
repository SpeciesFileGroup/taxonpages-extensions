import { keyFor } from '../../../params.js'
import { OBSERVATION_TYPES } from './engine.js'

/**
 * The data of an interactive key, as the sync stores it and the engine reads
 * it. Every piece is a TaxonWorks request stored like any other, so
 * datasets, pruning and `--missing` apply to them as they are:
 *
 *   key                          the key without parameters: the matrix, its
 *                                rows in order, every descriptor and the
 *                                states observed, languages and keywords
 *   key?language_id=…            the same, named in each language
 *   key?identified_to_rank=otu   the OTUs of the rows
 *   key?identified_to_rank=otu&row_filter=…
 *                                the OTU of each collection object row
 *   observations?observation_matrix_id=…
 *                                what every row is scored as
 *   tags?keyword_id[]=…          the descriptors of each keyword
 *
 * Requests are built here, for the sync to make and the server to find again.
 */

export const OBSERVATIONS_PER = 5000
export const TAGS_PER = 1000

export const keyRequest = (matrixId, params = {}) => [`/observation_matrices/${matrixId}/key`, params]

export const observationsRequest = (matrixId, page) => [
  '/observations',
  { observation_matrix_id: matrixId, per: OBSERVATIONS_PER, page }
]

export const tagsRequest = (keywordIds, page) => [
  '/tags',
  { keyword_id: keywordIds, tag_object_type: ['Descriptor'], per: TAGS_PER, page }
]

/** As distinguish asks for the figures of descriptors and states. */
export const depictionRequest = (depictionId) => [`/depictions/${depictionId}.json`, { extend: ['image'] }]

/** The rows identified to OTU, one request each: those of collection objects. */
export const otuRowRequest = (matrixId, rowId) => keyRequest(matrixId, { identified_to_rank: 'otu', row_filter: rowId })

export const otuRankRequest = (matrixId) => keyRequest(matrixId, { identified_to_rank: 'otu' })

export const languageRequest = (matrixId, languageId) => keyRequest(matrixId, { language_id: languageId })

/** Ids of the keywords of a key. */
export const keywordIdsOf = (base) => (base.descriptor_available_keywords || []).map((keyword) => keyword.id)

/** Every depiction a key shows: of its descriptors and of their states. */
export function depictionIdsOf(base) {
  const ids = new Set()

  for (const descriptor of base.list_of_descriptors || []) {
    for (const id of descriptor.depiction_ids || []) ids.add(id)
    for (const state of descriptor.states || []) {
      for (const id of state.depiction_ids || []) ids.add(id)
    }
  }

  return [...ids]
}

/** The total pages of a paginated response, from the headers TaxonWorks sends. */
export function totalPages(response) {
  return Math.max(1, Number(response?.headers?.['pagination-total-pages']) || 1)
}

/**
 * @typedef {object} KeyModel
 * @property {object} base - The key without parameters, as TaxonWorks answers it
 * @property {KeyRow[]} rows - In the order of the matrix
 * @property {KeyDescriptor[]} descriptors
 * @property {KeyObservation[]} observations
 * @property {Map<number, Set<number>>|null} keywords - The descriptors of each
 *   keyword; null when they were not synced
 * @property {boolean} otuRank - Whether `identified_to_rank=otu` can be answered
 *
 * @typedef {object} KeyRow
 * @property {number} id - The ObservationMatrixRow id
 * @property {string} objectKey - Its observation object, as `Otu12`
 * @property {number|null} otuId - Its OTU, for `otu_filter`
 * @property {object} object - The row, as the key lists it
 * @property {object|null} otuObject - Its OTU, as the key lists it identified to OTU
 *
 * @typedef {object} KeyDescriptor
 * @property {number} id
 * @property {string} type
 * @property {number|null} weight
 * @property {number|null} position
 * @property {string|null} description
 * @property {number[]} depictionIds
 * @property {string|null} defaultUnit
 * @property {Map<number|null, string>} names - By language id; null without one
 * @property {Map<string, { id: number, position: number, label: string, depictionIds: number[], names: Map<number|null, string> }>} states
 *
 * @typedef {object} KeyObservation
 * @property {number} id
 * @property {number} descriptorId
 * @property {string} objectKey
 * @property {number|null} characterStateId
 * @property {string|number|null} continuousValue
 * @property {string|number|null} sampleMin
 * @property {string|number|null} sampleMax
 * @property {boolean|null} presence
 */

/**
 * Build the model of a key from stored responses.
 *
 * @param {(path: string, params: object) => ({ status: number, headers?: object, data: unknown }|null)} read -
 *   The stored response of a request, or null
 * @param {number} matrixId
 * @returns {KeyModel|null} Null when the key or its observations are not stored
 */
export function buildModel(read, matrixId) {
  const ok = (response) => (response && response.status >= 200 && response.status < 300 ? response : null)
  const get = ([path, params]) => ok(read(path, params))

  const base = get(keyRequest(matrixId))?.data
  if (!base || !Array.isArray(base.remaining) || !Array.isArray(base.list_of_descriptors)) return null

  const observations = readObservations(get, matrixId)
  if (!observations) return null

  const otuRank = get(otuRankRequest(matrixId))?.data
  const otus = new Map(
    (otuRank?.remaining || [])
      .map(({ object }) => object)
      .filter((object) => object?.base_class === 'Otu')
      .map((object) => [object.id, object])
  )

  const rows = base.remaining.map(({ object }) => {
    const type = object.observation_object_type
    const otuId = type === 'Otu' ? object.observation_object_id : otuOfRow(get, matrixId, object.id)

    return {
      id: object.id,
      objectKey: `${type}${object.observation_object_id}`,
      otuId,
      object,
      otuObject: otuId === null ? null : (otus.get(otuId) ?? null)
    }
  })

  const rowKeys = new Set(rows.map((row) => row.objectKey))

  return {
    base,
    rows,
    descriptors: readDescriptors(get, matrixId, base),
    observations: observations.filter((o) => rowKeys.has(o.objectKey)),
    keywords: readKeywords(get, base),
    otuRank: Boolean(otuRank)
  }
}

function readObservations(get, matrixId) {
  const first = get(observationsRequest(matrixId, 1))
  if (!first || !Array.isArray(first.data)) return null

  const pages = [first]
  for (let page = 2; page <= totalPages(first); page += 1) {
    const response = get(observationsRequest(matrixId, page))
    if (!response || !Array.isArray(response.data)) return null
    pages.push(response)
  }

  // Pages of an unordered query may overlap: one of each, in id order.
  const byId = new Map()
  for (const item of pages.flatMap((response) => response.data)) {
    if (OBSERVATION_TYPES.has(item.type)) byId.set(item.id, item)
  }

  return [...byId.values()]
    .sort((a, b) => a.id - b.id)
    .map((item) => ({
      id: item.id,
      descriptorId: item.descriptor_id,
      objectKey: `${item.observation_object_type}${item.observation_object_id}`,
      characterStateId: item.character_state_id ?? null,
      continuousValue: item.continuous_value ?? null,
      sampleMin: item.sample_min ?? null,
      sampleMax: item.sample_max ?? null,
      presence: item.presence ?? null
    }))
}

/** The OTU of a collection object row, or null when unknown. */
function otuOfRow(get, matrixId, rowId) {
  const object = get(otuRowRequest(matrixId, rowId))?.data?.remaining?.[0]?.object
  return object?.base_class === 'Otu' ? object.id : null
}

function readDescriptors(get, matrixId, base) {
  const translations = (base.descriptor_available_languages || []).map((language) => ({
    id: language.id,
    list: get(languageRequest(matrixId, language.id))?.data?.list_of_descriptors || []
  }))

  return base.list_of_descriptors.map((item) => {
    const names = new Map([[null, item.name]])
    const states = new Map(
      (item.states || [])
        .filter((state) => state.id !== undefined)
        .map((state) => [
          String(state.id),
          {
            id: state.id,
            position: state.position ?? null,
            label: state.label ?? null,
            depictionIds: state.depiction_ids || [],
            names: new Map([[null, state.name]])
          }
        ])
    )

    for (const { id, list } of translations) {
      const translated = list.find((other) => other.id === item.id)
      if (!translated) continue

      names.set(id, translated.name)
      for (const state of translated.states || []) {
        states.get(String(state.id))?.names.set(id, state.name)
      }
    }

    return {
      id: item.id,
      type: item.type,
      weight: item.weight ?? null,
      position: item.position ?? null,
      description: item.description ?? null,
      depictionIds: item.depiction_ids || [],
      defaultUnit: item.default_unit ?? null,
      names,
      states
    }
  })
}

function readKeywords(get, base) {
  const keywordIds = keywordIdsOf(base)
  const keywords = new Map(keywordIds.map((id) => [id, new Set()]))
  if (!keywordIds.length) return keywords

  const first = get(tagsRequest(keywordIds, 1))
  if (!first || !Array.isArray(first.data)) return null

  const pages = [first]
  for (let page = 2; page <= totalPages(first); page += 1) {
    const response = get(tagsRequest(keywordIds, page))
    if (!response || !Array.isArray(response.data)) return null
    pages.push(response)
  }

  for (const tag of pages.flatMap((response) => response.data)) {
    if (tag.tag_object_type === 'Descriptor') keywords.get(tag.keyword_id)?.add(tag.tag_object_id)
  }

  return keywords
}

const cache = new WeakMap()

/**
 * The model of a key from the store, built once and rebuilt when a sync has
 * written to the database since.
 *
 * @param {import('../../../store.js').OfflineStore} store
 * @param {number} matrixId
 * @returns {KeyModel|null}
 */
export function storedModel(store, matrixId) {
  const version = store.dataVersion()

  if (!cache.has(store)) cache.set(store, new Map())
  const models = cache.get(store)

  const cached = models.get(matrixId)
  if (cached && cached.version === version) return cached.model

  const model = buildModel((path, params) => store.getResponse(keyFor(path, params)), matrixId)
  models.set(matrixId, { version, model })

  return model
}
