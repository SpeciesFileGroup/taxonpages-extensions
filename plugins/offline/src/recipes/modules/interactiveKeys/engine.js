import { formatG, idiv, isBlank, split, toF, toI } from './ruby.js'
import { getAll } from '../../../params.js'

/**
 * The interactive key of TaxonWorks (lib/tools/interactive_key.rb, served by
 * GET /observation_matrices/:id/key), ported to answer offline from the data
 * of a matrix (model.js).
 *
 * It follows the Ruby step by step, quirks included, so a key answers as it
 * does online. The comments name the Ruby method each part ports. What it
 * deliberately does differently:
 *
 *   - `keyword_ids` works. TaxonWorks reads the array distinguish sends with
 *     `keyword_ids.to_s.split('|')`, which gives no keyword at all, so it
 *     leaves no descriptor. Here every id given filters, as an array or
 *     separated by `|`.
 *   - `usefulness` is always a number. For continuous and sample descriptors
 *     TaxonWorks computes it in BigDecimal and sends it as a string.
 *   - `identified_to_rank` is only answered for `otu`; other ranks need the
 *     taxonomy of every row (see supports()).
 */

export const OBSERVATION_TYPES = new Set([
  'Observation::Continuous',
  'Observation::PresenceAbsence',
  'Observation::Qualitative',
  'Observation::Sample'
])

const QUALITATIVE = 'Descriptor::Qualitative'
const PRESENCE_ABSENCE = 'Descriptor::PresenceAbsence'
const CONTINUOUS = 'Descriptor::Continuous'
const SAMPLE = 'Descriptor::Sample'

/** Unset bounds of continuous and sample descriptors (useful_descriptors). */
const MIN_SENTINEL = 999999
const MAX_SENTINEL = -999999

/**
 * Whether the model can answer these parameters. When it cannot, the request
 * goes on to the proxy, or to the miss log.
 *
 * @param {import('./model.js').KeyModel} model
 * @param {URLSearchParams} query
 */
export function supports(model, query) {
  const rank = query.get('identified_to_rank')
  if (!isBlank(rank) && !(rank === 'otu' && model.otuRank)) return false
  if (keywordIds(query) && !model.keywords) return false
  return true
}

/**
 * Answer a key request, in the shape of key.json.jbuilder.
 *
 * @param {import('./model.js').KeyModel} model
 * @param {URLSearchParams} query
 */
export function runKey(model, query) {
  const params = readParams(query)
  const { base } = model

  const descriptors = descriptorsWithKeywords(model, params)
  const descriptorsHash = descriptorsHashInitiate(model, descriptors, params)
  const rowHash = rowHashInitiate(model, params)

  const remaining = remainingTaxa(rowHash, descriptorsHash, params)
  const eliminated = eliminatedTaxa(rowHash)
  const eliminatedForKey = eliminatedTaxaForKey(rowHash)
  const listOfDescriptors = usefulDescriptors(rowHash, descriptorsHash, params)

  return {
    observation_matrix_id: base.observation_matrix_id,
    project_id: base.project_id,
    observation_matrix_citation: base.observation_matrix_citation ?? null,
    descriptor_available_languages: base.descriptor_available_languages ?? [],
    language_id: params.raw.language_id,
    language_to_use: languageToUse(base, params),
    keyword_ids: params.raw.keyword_ids,
    descriptor_available_keywords: base.descriptor_available_keywords ?? [],
    row_filter: params.raw.row_filter,
    row_id_filter_array: params.rowFilter,
    otu_filter: params.raw.otu_filter,
    otu_id_filter_array: params.otuFilter,
    sorting: params.sorting,
    error_tolerance: params.errorTolerance,
    eliminate_unknown: params.eliminateUnknown,
    identified_to_rank: params.raw.identified_to_rank,
    selected_descriptors: params.raw.selected_descriptors,
    selected_descriptors_hash: Object.fromEntries(params.selected),
    list_of_descriptors: listOfDescriptors,
    observation_matrix: base.observation_matrix,
    remaining: remaining.map(rowResponse),
    eliminated: eliminated.map(rowResponse),
    eliminated_for_key: eliminatedForKey.map(rowResponse)
  }
}

function rowResponse({ object, errors, errorDescriptors }) {
  return { errors, error_descriptors: errorDescriptors, object }
}

/**
 * The parameters as the controller permits them and the constructor reads
 * them: absent ones take the constructor defaults, present ones are echoed as
 * they came.
 */
function readParams(query) {
  const value = (name) => (query.has(name) ? query.get(name) : null)
  const keywords = getAll(query, 'keyword_ids')

  const raw = {
    language_id: value('language_id'),
    keyword_ids: keywords.length ? keywords : null,
    row_filter: value('row_filter'),
    otu_filter: value('otu_filter'),
    identified_to_rank: value('identified_to_rank'),
    selected_descriptors: value('selected_descriptors')
  }

  return {
    raw,
    language: isBlank(raw.language_id) ? null : toI(raw.language_id),
    keywords: keywordIds(query),
    rowFilter: isBlank(raw.row_filter) ? null : split(raw.row_filter, '|').map(toI),
    otuFilter: isBlank(raw.otu_filter) ? null : split(raw.otu_filter, '|').map(toI),
    sorting: query.has('sorting') ? query.get('sorting') : 'weighted',
    errorTolerance: query.has('error_tolerance') ? toI(query.get('error_tolerance')) : 0,
    eliminateUnknown: query.get('eliminate_unknown') === 'true',
    rank: isBlank(raw.identified_to_rank) ? null : raw.identified_to_rank,
    selected: selectedDescriptorsHash(raw.selected_descriptors)
  }
}

/** The keyword ids asked for, or null for none. */
function keywordIds(query) {
  const ids = getAll(query, 'keyword_ids')
    .flatMap((value) => split(value, '|'))
    .filter((value) => !isBlank(value))
    .map(toI)

  return ids.length ? ids : null
}

/**
 * selected_descriptors_hash_initiate:
 * "123:1|3||125:3|5||140:3-5" → { 123: ['1', '3'], 125: ['3', '5'], 140: ['3-5'] }
 *
 * @returns {Map<number, Array<string|null>>}
 */
function selectedDescriptorsHash(selected) {
  const hash = new Map()
  if (isBlank(selected)) return hash

  const items = selected.includes('||') ? split(selected, '||') : [selected]

  for (const item of items) {
    const [id, values] = split(item, ':')
    hash.set(toI(id), values?.includes('|') ? split(values, '|') : [values ?? null])
  }

  return hash
}

function languageToUse(base, params) {
  if (params.language === null) return null
  return (base.descriptor_available_languages || []).find((language) => language.id === params.language) ?? null
}

/** The name of a descriptor or character state in the language asked for (target_name(:key, language)). */
function nameIn(item, language) {
  const translated = language === null ? undefined : item.names.get(language)
  return translated ?? item.names.get(null) ?? ''
}

/**
 * descriptors and descriptors_with_keywords: weighted keys list descriptors
 * by weight (nulls first, as PostgreSQL sorts them descending) then position,
 * the others by position.
 */
function descriptorsWithKeywords(model, params) {
  const byPosition = (a, b) => (a.position ?? 0) - (b.position ?? 0)
  const order =
    params.sorting === 'weighted'
      ? (a, b) => weightDesc(a.weight, b.weight) || byPosition(a, b)
      : byPosition

  const list = [...model.descriptors].sort(order)
  if (!params.keywords) return list

  const tagged = new Set(params.keywords.flatMap((id) => [...(model.keywords.get(id) || [])]))
  return list.filter((descriptor) => tagged.has(descriptor.id))
}

function weightDesc(a, b) {
  if (a === b) return 0
  if (a === null || a === undefined) return -1
  if (b === null || b === undefined) return 1
  return b - a
}

/**
 * row_hash_initiate: every row of the matrix, with the object it identifies
 * at the rank asked for.
 */
function rowHashInitiate(model, params) {
  return model.rows.map((row) => {
    const atRank = params.rank === 'otu' && row.otuObject ? row.otuObject : row.object

    return {
      row,
      object: atRank,
      objectKey: `${atRank.base_class}|${atRank.id}`,
      errors: 0,
      errorsForKey: 0,
      errorDescriptors: [],
      status: 'remaining'
    }
  })
}

/**
 * descriptors_hash_initiate: per descriptor, its observations by row object,
 * and the values they hold (`observation_hash`).
 */
function descriptorsHashInitiate(model, descriptors, params) {
  const hash = new Map()

  for (const descriptor of descriptors) {
    const entry = {
      descriptor,
      stateIds: new Map(),
      count: 0,
      observations: new Map(),
      observationHash: new Map(),
      status: params.selected.has(descriptor.id) ? 'used' : 'useless'
    }

    if (descriptor.type === CONTINUOUS || descriptor.type === SAMPLE) {
      entry.min = MIN_SENTINEL
      entry.max = MAX_SENTINEL
    }

    if (descriptor.type === PRESENCE_ABSENCE) {
      entry.stateIds.set('true', { rows: new Set(), status: 'useless' })
      entry.stateIds.set('false', { rows: new Set(), status: null })
    }

    hash.set(descriptor.id, entry)
  }

  for (const observation of model.observations) {
    const entry = hash.get(observation.descriptorId)
    if (!entry) continue

    const key = observation.objectKey
    if (!entry.observations.has(key)) entry.observations.set(key, [])
    entry.observations.get(key).push(observation)

    if (!entry.observationHash.has(key)) entry.observationHash.set(key, [])
    const values = entry.observationHash.get(key)
    if (observation.characterStateId != null) values.push(String(observation.characterStateId))
    if (observation.continuousValue != null) values.push(formatG(observation.continuousValue))
    if (observation.presence != null) values.push(String(observation.presence))
  }

  return hash
}

/**
 * remaining_taxa: count the errors of every row against the states chosen,
 * apply the row and OTU filters, and keep the rows within the tolerance, one
 * per object.
 */
function remainingTaxa(rowHash, descriptorsHash, params) {
  const remaining = new Map()

  for (const entry of rowHash) {
    const key = entry.row.objectKey

    for (const [descriptorId, chosen] of params.selected) {
      const d = descriptorsHash.get(descriptorId)
      if (!d) continue

      const name = `${nameIn(d.descriptor, params.language)}: `
      const values = d.observationHash.get(key)
      const observations = d.observations.get(key) || []

      if (params.eliminateUnknown && !values) {
        entry.errors += 1
        entry.errorDescriptors.push(`${name}unknown`)
        continue
      }

      if (!values) {
        // Not scored: no error
        entry.errorsForKey += 1
        continue
      }

      switch (d.descriptor.type) {
        case CONTINUOUS:
        case PRESENCE_ABSENCE:
        case QUALITATIVE: {
          if (!values.some((value) => chosen.includes(value))) {
            entry.errors += 1
            entry.errorDescriptors.push(name + observations.map((o) => scoredAs(d.descriptor, o, params)).join(' OR '))
          }
          if (values.some((value) => !chosen.includes(value))) entry.errorsForKey += 1
          break
        }
        case SAMPLE: {
          const [low, high] = split(chosen[0] ?? '', '-')
          const dMin = toF(low)
          const dMax = high === undefined ? dMin : toF(high)

          const overlaps = observations.some((o) => {
            const sMin = toF(o.sampleMin)
            const sMax = o.sampleMax == null ? sMin : toF(o.sampleMax)
            return (dMin >= sMin && dMin <= sMax) || (dMax >= sMin && dMax <= sMax) || (dMin <= sMin && dMax >= sMax)
          })

          if (!overlaps) {
            entry.errors += 1
            entry.errorDescriptors.push(
              name + observations.map((o) => `${o.sampleMin ?? ''}–${o.sampleMax ?? ''}`).join(' OR ')
            )
          }
          // `errors_for_key` never grows for samples: the Ruby sets `p1`
          // where it tests `p2`.
          break
        }
      }
    }

    const filteredOut =
      (params.rowFilter && !params.rowFilter.includes(entry.row.id)) ||
      (params.otuFilter && !params.otuFilter.includes(entry.row.otuId))

    if (filteredOut) {
      entry.status = 'eliminated'
      entry.errors = 'F'
      entry.errorDescriptors = ['Filtered out']
    }

    if (entry.errors === 'F' || entry.errors > params.errorTolerance) {
      entry.status = 'eliminated'
    } else if (!remaining.has(entry.objectKey)) {
      remaining.set(entry.objectKey, entry)
    }
  }

  return [...remaining.values()]
}

/** How an observation reads in `error_descriptors`. */
function scoredAs(descriptor, observation, params) {
  switch (descriptor.type) {
    case CONTINUOUS:
      return observation.continuousValue == null ? '' : formatG(observation.continuousValue)
    case PRESENCE_ABSENCE:
      return observation.presence == null ? '' : String(observation.presence)
    default: {
      const state = descriptor.states.get(String(observation.characterStateId))
      return state ? nameIn(state, params.language) : ''
    }
  }
}

/**
 * eliminated_taxa: the eliminated rows, one per object. The Ruby means to
 * leave out objects also remaining, but compares a string with the remaining
 * records, so it never does.
 */
function eliminatedTaxa(rowHash) {
  const eliminated = new Map()

  for (const entry of rowHash) {
    if (entry.status === 'eliminated' && !eliminated.has(entry.objectKey)) {
      eliminated.set(entry.objectKey, entry)
    }
  }

  return [...eliminated.values()]
}

/** eliminated_taxa_for_key: rows with some state other than those chosen, one per object. */
function eliminatedTaxaForKey(rowHash) {
  const eliminated = new Map()

  for (const entry of rowHash) {
    if (entry.errorsForKey > 0 && entry.errors !== 'F' && !eliminated.has(entry.objectKey)) {
      eliminated.set(entry.objectKey, entry)
    }
  }

  return [...eliminated.values()]
}

/**
 * useful_descriptors: every descriptor with how it splits the remaining
 * objects — its status, the objects of each state and its usefulness — in
 * the order asked for.
 */
function usefulDescriptors(rowHash, descriptorsHash, params) {
  const byRowKey = new Map(rowHash.map((entry) => [entry.row.objectKey, entry]))
  const remainingObjects = new Set(rowHash.filter((entry) => entry.status !== 'eliminated').map((e) => e.objectKey))
  const numberOfTaxa = remainingObjects.size
  const list = []

  for (const [descriptorId, d] of descriptorsHash) {
    const chosen = params.selected.get(descriptorId)
    const unknown = new Map([...remainingObjects].map((key) => [key, true]))

    for (const [rowKey, observations] of d.observations) {
      const entry = byRowKey.get(rowKey)
      if (!entry) continue
      const alive = entry.status !== 'eliminated'

      for (const o of observations) {
        if (o.characterStateId != null) {
          const id = String(o.characterStateId)
          if (!d.stateIds.has(id)) d.stateIds.set(id, { rows: new Set(), status: null })
          markState(d.stateIds.get(id), id, entry, alive, chosen)
        }

        if (o.presence != null) {
          const id = String(o.presence)
          if (d.stateIds.has(id)) markState(d.stateIds.get(id), id, entry, alive, chosen)
        }

        if (o.continuousValue != null && d.min !== undefined) {
          d.stateIds.set(o.id, true)
          if (alive) {
            const value = Number(o.continuousValue)
            d.count += 1
            if (d.min > value) d.min = value
            if (d.max < value) d.max = value
          }
        }

        if (o.sampleMin != null && d.min !== undefined) {
          d.stateIds.set(o.id, { oMin: toF(o.sampleMin), oMax: toF(o.sampleMax) })
          if (alive) {
            const min = Number(o.sampleMin)
            d.count += 1
            if (d.min > min) d.min = min
            if (o.sampleMax != null) {
              if (d.max < Number(o.sampleMax)) d.max = Number(o.sampleMax)
            } else if (d.max < min) {
              d.max = min
            }
          }
        }

        if (!params.eliminateUnknown) unknown.set(entry.objectKey, false)
      }
    }

    const unknownCount = params.eliminateUnknown ? 0 : [...unknown.values()].filter(Boolean).length
    list.push(describe(d, { numberOfTaxa, unknownCount, language: params.language }))
  }

  return sortDescriptors(list, params.sorting)
}

function markState(state, id, entry, alive, chosen) {
  if (alive) state.rows.add(entry.objectKey)
  state.status = chosen && chosen.includes(id) ? 'used' : 'useful'
}

function describe(d, { numberOfTaxa, unknownCount, language }) {
  const { descriptor: source } = d

  const descriptor = {
    id: source.id,
    type: source.type,
    name: nameIn(source, language),
    weight: source.weight ?? null,
    position: source.position ?? null,
    usefulness: 0,
    status: d.status === 'used' ? 'used' : 'useless',
    description: source.description ?? null,
    depiction_ids: source.depictionIds || []
  }

  /** The status of a state, and the descriptor's when the state splits the objects. */
  const stateStatus = (state, rows) => {
    if (descriptor.status === 'used') return state.status === 'used' ? 'used' : 'useful'
    if (rows === numberOfTaxa || rows === 0) return 'useless'
    descriptor.status = 'useful'
    return state.status === 'used' ? 'used' : 'useful'
  }

  switch (source.type) {
    case QUALITATIVE: {
      const numberOfStates = d.stateIds.size
      let s = 0
      descriptor.states = []

      for (const [id, state] of d.stateIds) {
        const characterState = source.states.get(id) || { id: Number(id), names: new Map() }
        const rows = state.rows.size

        descriptor.states.push({
          id: characterState.id,
          name: nameIn(characterState, language),
          position: characterState.position ?? null,
          label: characterState.label ?? null,
          number_of_objects: rows + unknownCount,
          status: stateStatus(state, rows),
          depiction_ids: characterState.depictionIds || []
        })

        s += (idiv(numberOfTaxa, numberOfStates) - rows) ** 2
      }

      if (numberOfStates > 0) descriptor.usefulness = idiv(numberOfTaxa, numberOfStates) + Math.sqrt(s)
      descriptor.states = stableSortBy(descriptor.states, (state) => [state.position ?? 0])
      break
    }

    case CONTINUOUS: {
      descriptor.default_unit = source.defaultUnit ?? null
      descriptor.min = d.min
      descriptor.max = d.max

      const tenth = d.min === MIN_SENTINEL ? idiv(d.min, 10) : d.min / 10
      const s = (d.min - tenth) / (d.max + 0.0000001 - d.min)
      if (numberOfTaxa > 0) descriptor.usefulness = numberOfTaxa * s * (2 - idiv(d.count, numberOfTaxa))

      if (descriptor.status !== 'used' && d.min !== d.max) descriptor.status = 'useful'
      break
    }

    case SAMPLE: {
      descriptor.default_unit = source.defaultUnit ?? null
      descriptor.min = d.min
      descriptor.max = d.max

      let s = 0
      if (d.max !== d.min && d.count > 0) {
        const range = d.max + 0.0000001 - d.min

        for (const state of d.stateIds.values()) {
          if (state.oMin === state.oMax) {
            s += (state.oMin - state.oMin / 10) / d.count / range
          } else {
            s += (state.oMax - state.oMin) / d.count / range
          }
          if (descriptor.status !== 'used' && (state.oMin !== d.min || state.oMax !== d.max)) {
            descriptor.status = 'useful'
          }
        }
      }
      if (numberOfTaxa > 0) descriptor.usefulness = numberOfTaxa * s * (2 - idiv(d.count, numberOfTaxa))
      break
    }

    case PRESENCE_ABSENCE: {
      const numberOfStates = 2
      let s = 0
      descriptor.states = []

      for (const [name, state] of d.stateIds) {
        const rows = state.rows.size

        descriptor.states.push({
          name,
          number_of_objects: rows + unknownCount,
          status: stateStatus(state, rows)
        })

        s += (idiv(numberOfTaxa, numberOfStates) - rows) ** 2
      }

      descriptor.usefulness = idiv(numberOfTaxa, numberOfStates) + Math.sqrt(s)
      // `sort_by! { -name }`: String#-@ is the string itself, so by name
      descriptor.states = stableSortBy(descriptor.states, (state) => [state.name])
      break
    }
  }

  if ('min' in descriptor) {
    if (descriptor.min === MIN_SENTINEL) descriptor.min = null
    if (descriptor.max === MAX_SENTINEL) descriptor.max = null
    if (descriptor.min !== null) descriptor.min = formatG(descriptor.min)
    if (descriptor.max !== null) descriptor.max = formatG(descriptor.max)
  }

  return descriptor
}

/**
 * The order of the list. Any `sorting` but the three the Ruby knows leaves
 * the list nil, as TaxonWorks answers.
 */
function sortDescriptors(list, sorting) {
  switch (sorting) {
    case 'ordered':
      return stableSortBy(list, (d) => [d.position ?? 0])
    case 'weighted':
      return stableSortBy(list, (d) => [-toI(d.weight ?? 0), d.usefulness])
    case 'optimized':
      return stableSortBy(list, (d) => [d.usefulness])
    default:
      return null
  }
}

/** `sort_by` on arrays of keys, stable where Ruby's is not. */
function stableSortBy(list, keysOf) {
  return list
    .map((item, index) => ({ item, index, keys: keysOf(item) }))
    .sort((a, b) => compareKeys(a.keys, b.keys) || a.index - b.index)
    .map(({ item }) => item)
}

function compareKeys(a, b) {
  for (let i = 0; i < a.length; i += 1) {
    if (a[i] < b[i]) return -1
    if (a[i] > b[i]) return 1
  }
  return 0
}
