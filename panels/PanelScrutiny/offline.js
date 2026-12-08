// Offline recipe (@sfgrp/taxonpages-plugin-offline): the requests
// PanelScrutiny.vue makes, so an offline site can answer them.

export default {
  panel: 'panel:scrutiny',

  hooks: {
    // `binds`: the panel's `bind` of every place the layout shows it, each
    // with the scrutiny term it asks for.
    async otu(ctx, binds) {
      if (!ctx.taxonId) return

      const termIds = [...new Set(binds.map((bind) => bind.scrutinyTermId).filter(Boolean))]

      await Promise.all(termIds.map((termId) => scrutinies(ctx, termId)))
    }
  }
}

async function scrutinies(ctx, termId) {
  const { status, data } = await ctx.get('/data_attributes.json', {
    attribute_subject_id: ctx.taxonId,
    controlled_vocabulary_term_id: termId
  })
  if (status !== 200 || !Array.isArray(data)) return

  // getCitationsFor(): the citations of each scrutiny.
  await Promise.all(
    data.map((scrutiny) =>
      ctx.get('/citations.json', {
        citation_object_id: scrutiny.id,
        citation_object_type: 'DataAttribute'
      })
    )
  )
}
