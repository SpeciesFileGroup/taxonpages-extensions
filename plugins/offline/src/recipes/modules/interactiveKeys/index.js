import { ok } from '../../utils.js'
import { runKey, supports } from './engine.js'
import {
  depictionIdsOf,
  depictionRequest,
  keyRequest,
  keywordIdsOf,
  languageRequest,
  observationsRequest,
  otuRankRequest,
  otuRowRequest,
  storedModel,
  tagsRequest,
  totalPages
} from './model.js'

// The interactiveKeys module (/interactive_keys/:id), through
// @sfgrp/distinguish, opened from the keys panel for matrices that are not
// media matrices. TaxonWorks computes the key for every combination of
// chosen states, so the sync stores the data of the matrix (model.js) and
// the server computes it the same way (engine.js).

const module = 'interactive-keys'

// Opened from the keys panel: synced where the layout shows it.
const panel = 'panel:keys'

const DATASET = 'keys:interactive'

const datasets = [
  {
    id: DATASET,
    group: 'panels',
    label: 'Interactive keys',
    description: 'The matrices of the interactive keys the keys panel lists, to answer them offline.'
  }
]

/**
 * The interactive keys the keys panel of the OTU lists. Its request is the
 * panel's, so it is not made twice.
 */
async function otu(ctx) {
  const response = await ctx.get(`/otus/${ctx.otuId}/inventory/keys`)
  if (!ok(response)) return

  const { scoped = [], in: listed = [] } = response.data.observation_matrices || {}

  await Promise.all(
    [...scoped, ...listed]
      .filter((item) => !item.is_media)
      .map(({ id }) => ctx.once(`interactive-key:${id}`, () => interactiveKey(ctx, id)))
  )
}

/**
 * Everything the key of a matrix is computed from (see model.js), and the
 * figures it shows.
 *
 * @param {object} ctx
 * @param {number} matrixId
 */
export async function interactiveKey(ctx, matrixId) {
  const response = await ctx.get(...keyRequest(matrixId))
  if (!ok(response)) return

  const base = response.data
  const keywordIds = keywordIdsOf(base)
  const objectRows = (base.remaining || [])
    .map(({ object }) => object)
    .filter((object) => object?.observation_object_type !== 'Otu')

  await Promise.all([
    everyPage(ctx, (page) => observationsRequest(matrixId, page)),
    keywordIds.length ? everyPage(ctx, (page) => tagsRequest(keywordIds, page)) : null,
    ...(base.descriptor_available_languages || []).map((language) =>
      ctx.get(...languageRequest(matrixId, language.id))
    ),
    ctx.get(...otuRankRequest(matrixId)),
    ...objectRows.map((row) => ctx.get(...otuRowRequest(matrixId, row.id))),
    ...depictionIdsOf(base).map((id) => ctx.get(...depictionRequest(id), { media: ['medium'] }))
  ])
}

async function everyPage(ctx, request) {
  const first = await ctx.get(...request(1))
  if (!ok(first)) return

  const pages = Array.from({ length: totalPages(first) - 1 }, (_, i) => i + 2)
  await Promise.all(pages.map((page) => ctx.get(...request(page))))
}

const serve = {
  'observation_matrices/:id/key'(query, store, { id }) {
    const model = storedModel(store, Number(id))
    if (!model || !supports(model, query)) return null

    return { status: 200, data: runKey(model, query) }
  }
}

const unavailable = [
  {
    match: /^observation_matrices\/\d+\/key\?(.*&)?identified_to_rank=(?!otu(&|$))[^&]/,
    reason: 'Interactive keys identified to a rank other than OTU: they need the taxonomy of every row, from TaxonWorks.'
  },
  {
    match: /^observation_matrices\/\d+\/key/,
    reason: 'Interactive keys of matrices not synced: those the keys panel lists of OTUs in scope, with keys:interactive included.'
  }
]

export default { module, panel, datasets, hooks: { otu }, serve, unavailable }
