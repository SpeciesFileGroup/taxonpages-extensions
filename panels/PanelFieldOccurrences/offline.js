// Offline recipe (@sfgrp/taxonpages-plugin-offline): the requests
// PanelFieldOccurrences.vue makes, so an offline site can answer them.

export default {
  panel: 'panel:field-occurrences',

  hooks: {
    async otu(ctx) {
      const { status, data } = await ctx.get(`/otus/${ctx.otuId}/inventory/dwc.json`)
      if (status !== 200 || !Array.isArray(data)) return

      // getMediaImages(): every associatedMedia link, as it is.
      const links = data
        .flatMap((item) => (item.associatedMedia ? item.associatedMedia.split('|') : []))
        .map((link) => link.trim())
        .filter((link) => ctx.isApiUrl(link))

      await Promise.all(
        links.map((link) => ctx.get(link, { extend: ['attribution', 'depictions', 'source'] }))
      )
    }
  }
}
