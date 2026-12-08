import { keyFor } from '../../src/params.js'
import {
  depictionRequest,
  keyRequest,
  languageRequest,
  observationsRequest,
  otuRankRequest,
  otuRowRequest,
  tagsRequest
} from '../../src/recipes/modules/interactiveKeys/model.js'

/**
 * The "complex observation matrix" of TaxonWorks
 * (spec/support/shared_contexts/shared_observation_matrices.rb), as the
 * responses a sync stores for it. The expectations of
 * spec/lib/tools/interactive_key_spec.rb hold on it.
 *
 *   row  object   d1     d2  d3  d4  d5    d6  d7
 *   r1   otu1     cs1+2  6   7   10  1-2   1   true
 *   r2   otu2     cs2    5   8   9   2-3   2   false
 *   r3   otu3     cs3    4   7   10  1-3   3   true
 *   r4   otu4     cs1    6   -   -   3-4   4   false
 *   r5   otu5     cs2    5   7   10  2-4   1   true
 *   r6   otu6     cs3    4   8   9   1-2   2   false
 *   r7   otu7     cs1    6   7   10  1-3   3   true
 *   r8   otu8     cs2    5   8   9   2-3   4   false
 *   r9   otu9     cs3    4   7   10  1-2   1   true
 *   r10  CO 100   cs1    6   8   9   1     2   true    (determined as otu1)
 *
 * d1–d4 qualitative, d5 sample, d6 continuous, d7 presence/absence. The
 * descriptors are tagged: d1 with keyword 1, d2 with keyword 2. d1 and cs1
 * are named in Russian (language 2).
 */

export const MATRIX_ID = 7
export const PROJECT_ID = 1

export const OTU = (n) => n
export const CO_ID = 100
export const ROW = (n) => 10 + n
export const D = (n) => n
export const CS = (n) => n
export const KEYWORD = (n) => 50 + n
export const RUSSIAN = 2
export const ENGLISH = 1
export const DEPICTION = 900

const QUALITATIVE = [
  { descriptor: 1, states: [1, 2, 3] },
  { descriptor: 2, states: [4, 5, 6] },
  { descriptor: 3, states: [7, 8] },
  { descriptor: 4, states: [9, 10] }
]

// [d1 states, d2, d3, d4, d5 [min, max], d6, d7] per row
const SCORES = [
  [[1, 2], 6, 7, 10, ['1.0', '2.0'], '1.0', true],
  [[2], 5, 8, 9, ['2.0', '3.0'], '2.0', false],
  [[3], 4, 7, 10, ['1.0', '3.0'], '3.0', true],
  [[1], 6, null, null, ['3.0', '4.0'], '4.0', false],
  [[2], 5, 7, 10, ['2.0', '4.0'], '1.0', true],
  [[3], 4, 8, 9, ['1.0', '2.0'], '2.0', false],
  [[1], 6, 7, 10, ['1.0', '3.0'], '3.0', true],
  [[2], 5, 8, 9, ['2.0', '3.0'], '4.0', false],
  [[3], 4, 7, 10, ['1.0', '2.0'], '1.0', true],
  [[1], 6, 8, 9, ['1.0', null], '2.0', true]
]

const languages = [
  { id: ENGLISH, english_name: 'English' },
  { id: RUSSIAN, english_name: 'Russian' }
]

const keywords = [
  { id: KEYWORD(1), name: 'Head', definition: 'Head descriptors' },
  { id: KEYWORD(2), name: 'Body', definition: 'Body descriptors' }
]

function objectOfRow(n) {
  return n === 10 ? { type: 'CollectionObject', id: CO_ID } : { type: 'Otu', id: OTU(n) }
}

function rowObject(n) {
  const { type, id } = objectOfRow(n)
  return {
    object_tag: `${type} ${id}`,
    object_label: `${type} ${id}`,
    global_id: `gid://taxon-works/ObservationMatrixRow/${ROW(n)}`,
    base_class: 'ObservationMatrixRow',
    id: ROW(n),
    observation_matrix_id: MATRIX_ID,
    position: n,
    observation_object_id: id,
    observation_object_type: type
  }
}

function otuObject(n) {
  return {
    object_tag: `otu${n}`,
    object_label: `otu${n}`,
    global_id: `gid://taxon-works/Otu/${OTU(n)}`,
    base_class: 'Otu',
    id: OTU(n),
    name: `otu${n}`
  }
}

function stateName(id, language) {
  return language === RUSSIAN && id === CS(1) ? 'Состояние1' : `State${id}`
}

function descriptorName(id, language) {
  return language === RUSSIAN && id === D(1) ? 'Признак 1' : `Descriptor ${id}`
}

function listOfDescriptors(language = null) {
  const qualitative = QUALITATIVE.map(({ descriptor, states }) => ({
    id: D(descriptor),
    type: 'Descriptor::Qualitative',
    name: descriptorName(descriptor, language),
    weight: null,
    position: descriptor,
    description: null,
    depiction_ids: descriptor === 1 ? [DEPICTION] : [],
    states: states.map((id, i) => ({
      id: CS(id),
      name: stateName(id, language),
      position: i + 1,
      label: String(i),
      depiction_ids: []
    }))
  }))

  const other = (n, type, extra) => ({
    id: D(n),
    type,
    name: `Descriptor ${n}`,
    weight: null,
    position: n,
    description: null,
    depiction_ids: [],
    ...extra
  })

  return [
    ...qualitative,
    other(5, 'Descriptor::Sample', { default_unit: 'mm' }),
    other(6, 'Descriptor::Continuous', { default_unit: 'mm' }),
    other(7, 'Descriptor::PresenceAbsence', { states: [] })
  ]
}

function key(extra = {}) {
  return {
    observation_matrix_id: String(MATRIX_ID),
    project_id: PROJECT_ID,
    observation_matrix_citation: null,
    descriptor_available_languages: languages,
    descriptor_available_keywords: keywords,
    list_of_descriptors: listOfDescriptors(),
    observation_matrix: {
      id: MATRIX_ID,
      name: 'Matrix',
      base_class: 'ObservationMatrix',
      global_id: `gid://taxon-works/ObservationMatrix/${MATRIX_ID}`
    },
    remaining: Array.from({ length: 10 }, (_, i) => ({ errors: 0, error_descriptors: [], object: rowObject(i + 1) })),
    eliminated: [],
    eliminated_for_key: [],
    ...extra
  }
}

function observations() {
  const list = []
  let id = 1000

  const add = (descriptor, n, values) => {
    const { type, id: objectId } = objectOfRow(n)
    list.push({
      id: (id += 1),
      descriptor_id: D(descriptor),
      observation_object_type: type,
      observation_object_id: objectId,
      character_state_id: null,
      continuous_value: null,
      sample_min: null,
      sample_max: null,
      presence: null,
      ...values
    })
  }

  SCORES.forEach((scores, i) => {
    const n = i + 1
    const [d1, d2, d3, d4, [min, max], d6, d7] = scores

    for (const state of d1) add(1, n, { type: 'Observation::Qualitative', character_state_id: CS(state) })
    add(2, n, { type: 'Observation::Qualitative', character_state_id: CS(d2) })
    if (d3) add(3, n, { type: 'Observation::Qualitative', character_state_id: CS(d3) })
    if (d4) add(4, n, { type: 'Observation::Qualitative', character_state_id: CS(d4) })
    add(5, n, { type: 'Observation::Sample', sample_min: min, sample_max: max })
    add(6, n, { type: 'Observation::Continuous', continuous_value: d6 })
    add(7, n, { type: 'Observation::PresenceAbsence', presence: d7 })
  })

  // Not one of the types the key uses
  add(1, 1, { type: 'Observation::Working', description: 'notes' })

  return list
}

/**
 * The stored responses of the matrix, by request key.
 *
 * @param {object} [options]
 * @param {number} [options.observationsPerPage] - Split the observations in pages
 * @returns {Map<string, { status: number, headers: object, data: unknown }>}
 */
export function complexMatrixResponses({ observationsPerPage = Infinity } = {}) {
  const responses = new Map()
  const put = ([path, params], data, headers = {}) => responses.set(keyFor(path, params), { status: 200, headers, data })

  put(keyRequest(MATRIX_ID), key())
  put(languageRequest(MATRIX_ID, ENGLISH), key({ language_id: String(ENGLISH) }))
  put(languageRequest(MATRIX_ID, RUSSIAN), key({ language_id: String(RUSSIAN), list_of_descriptors: listOfDescriptors(RUSSIAN) }))

  // Identified to OTU: the CO joins otu1
  put(
    otuRankRequest(MATRIX_ID),
    key({ remaining: Array.from({ length: 9 }, (_, i) => ({ errors: 0, error_descriptors: [], object: otuObject(i + 1) })) })
  )
  put(otuRowRequest(MATRIX_ID, ROW(10)), key({ remaining: [{ errors: 0, error_descriptors: [], object: otuObject(1) }] }))

  const all = observations()
  const per = Math.min(observationsPerPage, all.length)
  const pages = Math.ceil(all.length / per)
  for (let page = 1; page <= pages; page += 1) {
    put(observationsRequest(MATRIX_ID, page), all.slice((page - 1) * per, page * per), {
      'pagination-total-pages': String(pages)
    })
  }

  put(
    tagsRequest([KEYWORD(1), KEYWORD(2)], 1),
    [
      { id: 1, tag_object_type: 'Descriptor', tag_object_id: D(1), keyword_id: KEYWORD(1) },
      { id: 2, tag_object_type: 'Descriptor', tag_object_id: D(2), keyword_id: KEYWORD(2) }
    ],
    { 'pagination-total-pages': '1' }
  )

  put(depictionRequest(DEPICTION), {
    id: DEPICTION,
    image: {
      original: 'https://tw.example.org/s/original',
      thumb: 'https://tw.example.org/s/thumb',
      medium: 'https://tw.example.org/s/medium',
      original_png: '/api/v1/images/abc/scale_to_box/0/0/100/100/100/100'
    }
  })

  return responses
}

/** A `read` for buildModel over stored responses. */
export function reader(responses) {
  return (path, params) => responses.get(keyFor(path, params)) ?? null
}
