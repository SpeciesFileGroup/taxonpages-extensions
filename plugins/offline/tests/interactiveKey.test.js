import { describe, it, expect } from 'vitest'
import { runKey, supports } from '../src/recipes/modules/interactiveKeys/engine.js'
import { buildModel } from '../src/recipes/modules/interactiveKeys/model.js'
import { formatG, split, toF, toI } from '../src/recipes/modules/interactiveKeys/ruby.js'
import {
  CO_ID,
  CS,
  D,
  KEYWORD,
  MATRIX_ID,
  OTU,
  ROW,
  RUSSIAN,
  complexMatrixResponses,
  reader
} from './fixtures/complexMatrix.js'

const model = buildModel(reader(complexMatrixResponses()), MATRIX_ID)

function key(params = {}) {
  return runKey(model, new URLSearchParams(params))
}

const selected = (...pairs) => pairs.map(([descriptor, values]) => `${descriptor}:${values}`).join('||')

const count = (answer) => ({
  remaining: answer.remaining.length,
  eliminated: answer.eliminated.length
})

const descriptorOf = (answer, id) => answer.list_of_descriptors.find((d) => d.id === id)
const rowIds = (rows) => rows.map((r) => r.object.id)

// spec/lib/tools/interactive_key_spec.rb, 'interactive key functionality'
describe('interactive key, as TaxonWorks specs it', () => {
  it('lists every row and descriptor of a valid matrix', () => {
    const answer = key()
    expect(count(answer)).toEqual({ remaining: 10, eliminated: 0 })
    expect(answer.list_of_descriptors).toHaveLength(7)
  })

  it.each(['ordered', 'weighted', 'optimized'])('sorts by %s', (sorting) => {
    expect(key({ sorting }).list_of_descriptors).toHaveLength(7)
  })

  it('filters rows', () => {
    expect(count(key({ row_filter: `${ROW(1)}|${ROW(2)}|${ROW(10)}` }))).toEqual({ remaining: 3, eliminated: 7 })
  })

  it('filters OTUs, a collection object by its OTU', () => {
    expect(count(key({ otu_filter: `${OTU(1)}|${OTU(2)}|${OTU(3)}` }))).toEqual({ remaining: 4, eliminated: 6 })
  })

  it('identifies to OTU', () => {
    expect(key({ identified_to_rank: 'otu' }).remaining).toHaveLength(9)
  })

  it.each([
    ['1.1', selected([D(1), CS(1)]), {}, { remaining: 4, eliminated: 6 }],
    ['1.2', selected([D(1), CS(2)]), {}, { remaining: 4, eliminated: 6 }],
    ['1.1 & 1.2', selected([D(1), `${CS(1)}|${CS(2)}`]), {}, { remaining: 7, eliminated: 3 }],
    ['1.1 & 1.2 & 2.5', selected([D(1), `${CS(1)}|${CS(2)}`], [D(2), CS(5)]), {}, { remaining: 3, eliminated: 7 }],
    ['1.1 & 1.2 & 2.5, 1 error', selected([D(1), `${CS(1)}|${CS(2)}`], [D(2), CS(5)]), { error_tolerance: '1' }, { remaining: 7, eliminated: 3 }],
    ['1.1 & 1.2 & 2.5, 2 errors', selected([D(1), `${CS(1)}|${CS(2)}`], [D(2), CS(5)]), { error_tolerance: '2' }, { remaining: 10, eliminated: 0 }],
    ['3.8', selected([D(3), CS(8)]), {}, { remaining: 5, eliminated: 5 }],
    ['3.8, eliminating unknowns', selected([D(3), CS(8)]), { eliminate_unknown: 'true' }, { remaining: 4, eliminated: 6 }],
    ['5:3', selected([D(5), '3']), {}, { remaining: 6, eliminated: 4 }],
    ['5:2-3', selected([D(5), '2-3']), {}, { remaining: 9, eliminated: 1 }],
    ['5:0.5-2', selected([D(5), '0.5-2']), {}, { remaining: 9, eliminated: 1 }],
    ['5:3-5', selected([D(5), '3-5']), {}, { remaining: 6, eliminated: 4 }],
    ['5:0-7', selected([D(5), '0-7']), {}, { remaining: 10, eliminated: 0 }],
    ['6:2', selected([D(6), '2']), {}, { remaining: 3, eliminated: 7 }],
    ['7:true', selected([D(7), 'true']), {}, { remaining: 6, eliminated: 4 }],
    ['7:false', selected([D(7), 'false']), {}, { remaining: 4, eliminated: 6 }]
  ])('selects %s', (_, selected_descriptors, params, expected) => {
    expect(count(key({ selected_descriptors, ...params }))).toEqual(expected)
  })

  // 'respond to' context
  it('limits descriptors to keywords, by `|` and as the array distinguish sends', () => {
    expect(key({ keyword_ids: String(KEYWORD(1)) }).list_of_descriptors.map((d) => d.id)).toEqual([D(1)])
    expect(key({ keyword_ids: `${KEYWORD(1)}|${KEYWORD(2)}` }).list_of_descriptors).toHaveLength(2)

    const query = new URLSearchParams()
    query.append('keyword_ids[]', String(KEYWORD(1)))
    query.append('keyword_ids[]', String(KEYWORD(2)))
    expect(runKey(model, query).list_of_descriptors).toHaveLength(2)
  })

  it('names descriptors and states in the language asked for', () => {
    const answer = key({ language_id: String(RUSSIAN) })

    expect(answer.language_to_use.english_name).toBe('Russian')
    expect(descriptorOf(answer, D(1)).name).toBe('Признак 1')
    expect(descriptorOf(answer, D(1)).states[0].name).toBe('Состояние1')
    expect(descriptorOf(answer, D(2)).name).toBe('Descriptor 2')
    expect(key().language_to_use).toBeNull()
  })
})

describe('interactive key, as the Ruby computes it', () => {
  it('splits qualitative states with integer division', () => {
    // 10 taxa, 3 states with 4, 4 and 3: 10 / 3 = 3, s = 1 + 1 + 0
    const d1 = descriptorOf(key(), D(1))

    expect(d1.status).toBe('useful')
    expect(d1.usefulness).toBeCloseTo(3 + Math.sqrt(2))
    expect(d1.states.map((s) => [s.id, s.number_of_objects, s.status])).toEqual([
      [CS(1), 4, 'useful'],
      [CS(2), 4, 'useful'],
      [CS(3), 3, 'useful']
    ])
  })

  it('counts the objects not scored in every state, unless they are eliminated', () => {
    // otu4 has no score for d3
    const states = (answer) => descriptorOf(answer, D(3)).states.map((s) => s.number_of_objects)

    expect(states(key())).toEqual([5 + 1, 4 + 1])
    expect(states(key({ eliminate_unknown: 'true' }))).toEqual([5, 4])
  })

  it('lists presence and absence, absence first', () => {
    const d7 = descriptorOf(key(), D(7))

    expect(d7.states).toEqual([
      { name: 'false', number_of_objects: 4, status: 'useful' },
      { name: 'true', number_of_objects: 6, status: 'useful' }
    ])
    expect(d7.usefulness).toBeCloseTo(5 + Math.sqrt(2))
  })

  it('gives the range of continuous and sample descriptors as %g', () => {
    const answer = key()

    expect(descriptorOf(answer, D(6))).toMatchObject({ min: '1', max: '4', default_unit: 'mm', status: 'useful' })
    expect(descriptorOf(answer, D(5))).toMatchObject({ min: '1', max: '4', status: 'useful' })
    expect(descriptorOf(answer, D(1))).not.toHaveProperty('min')
  })

  it('says why each row was eliminated', () => {
    const errorsOf = (answer, id) => answer.eliminated.find((r) => r.object.observation_object_id === id)

    const qualitative = key({ selected_descriptors: selected([D(1), CS(1)]) })
    expect(errorsOf(qualitative, OTU(2))).toMatchObject({ errors: 1, error_descriptors: ['Descriptor 1: State2'] })

    const continuous = key({ selected_descriptors: selected([D(6), '2']) })
    expect(errorsOf(continuous, OTU(1)).error_descriptors).toEqual(['Descriptor 6: 1'])

    const sample = key({ selected_descriptors: selected([D(5), '3']) })
    expect(errorsOf(sample, CO_ID).error_descriptors).toEqual(['Descriptor 5: 1.0–'])

    const presence = key({ selected_descriptors: selected([D(7), 'false']) })
    expect(errorsOf(presence, OTU(1)).error_descriptors).toEqual(['Descriptor 7: true'])

    const unknown = key({ selected_descriptors: selected([D(3), CS(8)]), eliminate_unknown: 'true' })
    expect(errorsOf(unknown, OTU(4)).error_descriptors).toEqual(['Descriptor 3: unknown'])

    const filtered = key({ row_filter: String(ROW(1)) })
    expect(errorsOf(filtered, OTU(2))).toMatchObject({ errors: 'F', error_descriptors: ['Filtered out'] })
  })

  it('marks what was chosen as used, and what no longer separates as useless', () => {
    // Left: otu1, otu4, otu7 and the CO, all with State6 in d2
    const answer = key({ selected_descriptors: selected([D(1), CS(1)]) })
    const d1 = descriptorOf(answer, D(1))
    const d2 = descriptorOf(answer, D(2))

    expect(d1.status).toBe('used')
    expect(d1.states.find((s) => s.id === CS(1)).status).toBe('used')
    expect(d2.status).toBe('useless')
    expect(d2.states.map((s) => s.status)).toEqual(['useless', 'useless', 'useless'])
  })

  it('lists rows with other states for the dichotomous key, remaining or not', () => {
    // otu1 has State1 and State2 in d1; the CO, otu4 and otu7 only State1
    const answer = key({ selected_descriptors: selected([D(1), CS(1)]) })

    expect(rowIds(answer.remaining)).toEqual([ROW(1), ROW(4), ROW(7), ROW(10)])
    expect(rowIds(answer.eliminated_for_key)).toEqual([ROW(1), ...rowIds(answer.eliminated)].sort((a, b) => a - b))
  })

  it('identifies to OTU, the collection object as its OTU', () => {
    const answer = key({ identified_to_rank: 'otu', selected_descriptors: selected([D(1), CS(1)]) })

    expect(answer.remaining.map((r) => r.object.base_class)).toEqual(['Otu', 'Otu', 'Otu'])
    expect(rowIds(answer.remaining)).toEqual([OTU(1), OTU(4), OTU(7)])
  })

  it('orders descriptors as asked', () => {
    const ids = (sorting) => key({ sorting }).list_of_descriptors.map((d) => d.id)

    expect(ids('ordered')).toEqual([1, 2, 3, 4, 5, 6, 7])
    // By usefulness, lowest first; ties keep the order of the matrix
    expect(ids('weighted')).toEqual(ids('optimized'))
    expect(key({ sorting: 'nonsense' }).list_of_descriptors).toBeNull()
  })

  it('echoes the parameters as TaxonWorks does', () => {
    const answer = key({ selected_descriptors: '1:1|2||5:2-3', error_tolerance: '1', row_filter: '11|12' })

    expect(answer).toMatchObject({
      observation_matrix_id: String(MATRIX_ID),
      selected_descriptors: '1:1|2||5:2-3',
      selected_descriptors_hash: { 1: ['1', '2'], 5: ['2-3'] },
      error_tolerance: 1,
      eliminate_unknown: false,
      sorting: 'weighted',
      row_filter: '11|12',
      row_id_filter_array: [11, 12],
      otu_filter: null,
      otu_id_filter_array: null,
      identified_to_rank: null
    })
    expect(answer.observation_matrix.name).toBe('Matrix')
  })

  it('ignores selected descriptors the matrix does not have', () => {
    expect(count(key({ selected_descriptors: '999:1' }))).toEqual({ remaining: 10, eliminated: 0 })
  })

  it('only answers ranks it knows the rows at', () => {
    const can = (params) => supports(model, new URLSearchParams(params))

    expect(can({})).toBe(true)
    expect(can({ identified_to_rank: '' })).toBe(true)
    expect(can({ identified_to_rank: 'otu' })).toBe(true)
    expect(can({ identified_to_rank: 'genus' })).toBe(false)
  })
})

describe('the model of a key', () => {
  it('reads observations over several pages, and only the types the key uses', () => {
    const paged = buildModel(reader(complexMatrixResponses({ observationsPerPage: 7 })), MATRIX_ID)

    expect(paged.observations).toEqual(model.observations)
    expect(model.observations.every((o) => o.descriptorId >= 1 && o.descriptorId <= 7)).toBe(true)
    // o1–o68 of the spec and o1a
    expect(model.observations).toHaveLength(69)
  })

  it('cannot be built without the key or every page of observations', () => {
    const responses = complexMatrixResponses({ observationsPerPage: 7 })
    const pageTwo = [...responses.keys()].find((k) => k.startsWith('observations') && k.includes('page=2'))
    responses.delete(pageTwo)

    expect(buildModel(reader(responses), MATRIX_ID)).toBeNull()
    expect(buildModel(() => null, MATRIX_ID)).toBeNull()
  })

  it('knows the OTU of a collection object row from its own request', () => {
    expect(model.rows.at(-1)).toMatchObject({ id: ROW(10), objectKey: `CollectionObject${CO_ID}`, otuId: OTU(1) })
  })

  it('leaves keywords and ranks unanswered when they were not synced', () => {
    const responses = complexMatrixResponses()
    for (const k of [...responses.keys()]) {
      if (k.startsWith('tags') || k.includes('identified_to_rank')) responses.delete(k)
    }
    const partial = buildModel(reader(responses), MATRIX_ID)

    expect(supports(partial, new URLSearchParams({ keyword_ids: String(KEYWORD(1)) }))).toBe(false)
    expect(supports(partial, new URLSearchParams({ identified_to_rank: 'otu' }))).toBe(false)
    // Without its OTU, the CO row is left out by an OTU filter
    expect(count(runKey(partial, new URLSearchParams({ otu_filter: `${OTU(1)}` })))).toEqual({ remaining: 1, eliminated: 9 })
  })
})

describe('Ruby conversions', () => {
  it.each([
    [1, '1'],
    ['2.0', '2'],
    [2.5, '2.5'],
    [3.14159265, '3.14159'],
    [123456.7, '123457'],
    [1000000, '1e+06'],
    [0.0001, '0.0001'],
    [0.00001, '1e-05'],
    [-12.5, '-12.5'],
    [0, '0']
  ])('formats %s as %g → %s', (value, expected) => {
    expect(formatG(value)).toBe(expected)
  })

  it('reads numbers as to_i and to_f do', () => {
    expect([toI('12abc'), toI(''), toI(null), toI('x')]).toEqual([12, 0, 0, 0])
    expect([toF('1.5mm'), toF(''), toF('.5'), toF('abc')]).toEqual([1.5, 0, 0.5, 0])
  })

  it('splits dropping trailing empty pieces', () => {
    expect(split('1|2|', '|')).toEqual(['1', '2'])
    expect(split('-5', '-')).toEqual(['', '5'])
    expect(split('3-', '-')).toEqual(['3'])
  })
})
