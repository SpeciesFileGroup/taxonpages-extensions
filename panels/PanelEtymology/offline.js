// Offline recipe (@sfgrp/taxonpages-plugin-offline): the requests
// PanelEtymology.vue makes, so an offline site can answer them.

export default {
  panel: 'panel:etymology',
  rankGroup: ['GenusGroup', 'SpeciesGroup', 'SpeciesAndInfraspeciesGroup'],

  hooks: {
    async otu(ctx) {
      if (!ctx.taxonId) return

      await ctx.get('/taxon_name_classifications', {
        taxon_name_id: [ctx.taxonId]
      })
    }
  }
}
