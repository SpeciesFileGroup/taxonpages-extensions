# @sfgrp/taxonpages-plugin-offline

Serve a [TaxonPages](https://github.com/SpeciesFileGroup/taxonpages) site from a
local SQLite copy of its TaxonWorks data, with no connection to the TaxonWorks
API.

The plugin mounts an API at `/offline/api/v1` that answers the same requests as
TaxonWorks, with the same responses, and points the site at it. The data comes
from a sync you run while online: the whole project, the subtrees under the
OTUs you choose, the OTUs a TaxonWorks filter finds (by geographic area, or
anything else the filter can do), or both together.

## Requirements

- Node.js 22.13 or later (`node:sqlite`)
- A TaxonPages release after 0.8.2: the plugin relies on relative API URLs
  and the `setupServer()` plugin hook

## Install

```bash
npm install @sfgrp/taxonpages-plugin-offline
```

Or copy this folder into the site as `plugins/offline/`.

Add the database directory to the site's `.gitignore`:

```
.taxonpages/
```

## Use

1. Configure the TaxonWorks API as usual in `config/api.yml`. The sync reads
   from it.
2. Build the database:

   ```bash
   npx taxonpages offline:sync
   ```

3. Turn offline mode on in `config/offline.yml` (below) and start or rebuild
   the site. `dev`, `dev:ssr` and `serve` all work; a static `build` served by
   another web server does not, since the API is served by TaxonPages itself.

All of this can also be done from `taxonpages setup`, under **Plugins → Offline
mode**: settings, choosing subtree roots and a TaxonWorks filter, running and stopping the sync with
live progress, and the list of requests the database could not answer.

## Configuration

`config/offline.yml`:

```yaml
offline:
  # Serve the site from the local database. Rebuild the site after changing it.
  enabled: false

  # What to do with a request the database cannot answer:
  #   strict  answer 404 (fully offline)
  #   proxy   fetch it from TaxonWorks, when there is a connection
  mode: strict

  # In proxy mode, keep what is fetched so it is there next time.
  proxy_store: true

  # Record requests the database could not answer, to misses.jsonl next to
  # the database.
  log_misses: false

  # What to sync (see "Scope" below). All empty: the whole project.
  roots: []              # OTU ids: their subtrees
  otu_filter: {}         # TaxonWorks /otus filter parameters: the OTUs it finds
  include_ancestors: false

  # Download the images and sounds the site displays.
  media: true

  # Datasets to include or leave out, by id (see "What is stored" below).
  include:
    map:dwc: false

  # Convert images before storing them (see "Images" below).
  images:
    format: original   # original | webp | jpeg | avif
    quality: 80        # 1-100
    max_size: 0        # longest side in pixels; 0 keeps the size
    fields: [original_png]

  database: .taxonpages/offline/offline.db

  # How fast the sync asks TaxonWorks for data (see "Sync speed" below).
  sync:
    pacing: adaptive            # adaptive | fixed
    parallel_requests: 8        # adaptive: requests waiting on TaxonWorks at once
    max_requests_per_second: 20 # adaptive: a ceiling; 0 for none (default: 2.5 × parallel_requests)
    requests_per_second: 8      # fixed: requests sent every second
    parallel_downloads: 4       # images and sounds downloaded at once
    downloads_per_second: 8     # fixed: downloads started every second
    retries: 3
```

Changing `mode`, `proxy_store` or `log_misses` takes effect when the server is
restarted.

## Commands

| Command | |
| --- | --- |
| `taxonpages offline:sync` | Build or update the database. `--root <id...>` and `--filter <url>` override `roots` and `otu_filter`; `--fresh` starts over instead of resuming; `--missing` fetches only what the database does not hold yet. |
| `taxonpages offline:status` | What the database holds, and the last run. |
| `taxonpages offline:misses` | Requests the database could not answer, with why when they cannot be synced. `--clear` empties the log. |
| `taxonpages offline:images` | Convert the images already downloaded, as `images` says. |
| `taxonpages offline:prune` | Delete what the database holds for datasets left out in `include`. |
| `taxonpages offline:wipe --yes` | Delete everything synced, the database contents and the media files, to start from nothing. A site server running meanwhile sees the database empty at once. |

A sync can be interrupted with Ctrl+C and resumed by running it again: OTUs
already done in the run are skipped, and media files not downloaded yet are
downloaded then.

The sync reports how long it took, and `offline:status` and the setup wizard
show it for the last run. A resumed run counts the time of all its sessions. A new run starts once the previous one
completed, when the scope changes, or with `--fresh`.

## Sync speed

A sync makes many requests to TaxonWorks, which other people use at the same
time, so it paces them. `pacing` chooses how:

- `adaptive` (default): a few requests at a time, `parallel_requests`, and
  the next one as soon as one is answered. The sync goes as fast as
  TaxonWorks answers: quick answers free their place quickly, a slow one (a
  large map) holds only its own place, and when TaxonWorks is busy and
  answers slowly the sync slows down with it. `max_requests_per_second`
  caps it, for a site close to the server, where answers come so quickly
  that a few at a time can still be many per second.
- `fixed`: `requests_per_second` requests every second, however long
  TaxonWorks takes to answer. The load is always the same, but most of the
  time is spent waiting for the next turn: most requests take TaxonWorks a
  few milliseconds.

As a reference, the pages of a genus of 26 OTUs (1,141 requests, without
media) took:

| Settings | Time |
| --- | --- |
| `fixed`, 8 per second | 2m 26s |
| `adaptive`, 4 at a time | 2m 01s |
| `adaptive`, 8 at a time, at most 20 per second (the default) | 1m 20s |
| `adaptive`, 8 at a time, no ceiling | 1m 05s |

Lower `parallel_requests` if TaxonWorks answers with errors or becomes slow
for its other users while a sync runs. Unless set, `max_requests_per_second`
follows it: 2.5 per second for each request at a time, what each reaches with
answers taking 400 ms, so it holds the sync back only when TaxonWorks answers
faster than that. Failed requests (busy server, network errors) are retried
`retries` times, waiting longer each time.

Images and sounds are paced apart, so they do not use the API's share:
`parallel_downloads` at a time, and with `fixed`, `downloads_per_second` at
most.

## Scope

| Set | Synced |
| --- | --- |
| nothing | Every OTU in the project |
| `roots` | The OTUs under each root, walking down the taxonomy |
| `otu_filter` | The OTUs a TaxonWorks filter finds |
| both | The OTUs the filter finds within the subtrees of the roots |

### TaxonWorks filter

`otu_filter` holds the parameters of the TaxonWorks `/otus` filter. In the
setup wizard, run a filter in TaxonWorks, copy the URL from the address bar and
paste it under *TaxonWorks filter*: it is parsed into `otu_filter`.

The URL of another filter works too, when TaxonWorks can filter OTUs by it
(collection objects, taxon names, biological associations, asserted
distributions, images, sources…): its parameters are nested under its
subquery, for the OTUs of what it finds. A collection object filter

```
https://tw.example.org/tasks/collection_objects/filter?collecting_event_query[country]=Argentina&per=50
```

becomes

```yaml
otu_filter:
  collection_object_query:
    collecting_event_query:
      country: Argentina
```

To sync the OTUs of a country or another geographic area, choose it in the
*Spatial* facet of Filter OTUs (where areas are searched by name, and matched
exactly, with the areas inside them, or by shape) and paste the URL:

```yaml
otu_filter:
  geo_shape_id: [33]
  geo_shape_type: [GeographicArea]
  geo_mode: false   # the area and the areas inside it; true: by shape; omitted: exactly
```

Paging, tokens and response shape (`per`, `page`, `paginate`,
`project_token`, `token`, `extend`, `embed`, `venn`…) are dropped at every
level, from the URL and from `otu_filter` edited by hand: the sync pages and
authenticates on its own. With roots, the filter cannot set `taxon_name_id`
or `descendants`: the sync stops and says so.

A filter is a list of OTUs, not a tree: a species recorded in an area is
included, its genus is not. `include_ancestors` adds the ancestors of every
OTU in scope (the taxa of its breadcrumb), with any scope. Their pages show
what TaxonWorks has for them, including children outside the scope. The pages
of OTUs in scope are not filtered either: a species shows its worldwide
distribution and specimens. Children outside the scope are listed in the
descendants panel, but their pages, and their own children in the tree, are
not available offline.

With any scope, the OTUs of the synonyms of every OTU synced are synced too,
without their subtrees: the descendants panel links each synonym to its page.
So is the OTU of the valid name of an invalid one, which its page links to.

The wizard counts what a filter matches as you paste it, with a few of the
names.

## What is synced

For every OTU in scope, the requests its page makes, exactly as the page makes
them: the OTU, its taxon name, catalog and summary, and the requests of every
panel the `taxa_page` layout shows for its rank (gallery, content per locale,
map, type material, citations, keys and their image matrices, interactive
keys and dichotomous keys, sounds and their observations, biological
associations with their images, distributions and citations, descendants).

Project-wide: statistics, news, the bibliography, and the OTU list for search.

Media: thumbnails, full-size images (`original_png`, as the gallery and viewer
request them), key figures, the figures of interactive keys (`medium`) and
sound files. Other `medium` images are not downloaded: the site only shows
them in `GalleryMosaic`, in hand-written pages.

Full-size images are by far the largest part of the data. As a reference,
a genus of 72 OTUs took 5.5 minutes and 1,469 requests to sync, and used 26 MB
of database (most of it the project's 17,000-source bibliography) and 175 MB of
media, 172 MB of which were full-size images.

## Images

Full-size images (`original_png`, the gallery and the viewer) are nearly all
of the media, and TaxonWorks sends them at full resolution. They can be
converted before they are stored: to another format, to a smaller size, or
both. The site requests them as before and receives the converted file.

Converting needs [sharp](https://sharp.pixelplumbing.com), an optional
dependency installed with the plugin. Images are kept as downloaded unless
`images.format` is set.

As a reference, on 30 full-size images of a real project (2100×1200 JPEGs,
14.6 MB):

| Settings | Size | Time per image |
| --- | --- | --- |
| `webp`, quality 80 | 72% smaller | 200 ms |
| `jpeg`, quality 80 | 66% smaller | 175 ms |
| `webp`, quality 80, `max_size: 2048` | 85% smaller | 120 ms |
| `avif`, quality 50, `max_size: 2048` | 92% smaller | 2.2 s |

Time grows with the size of the image. For a 6000×4000 photo, `avif` at full
size took 56 s, `avif` with `max_size: 2048` 10 s, and `webp` with
`max_size: 2048` under a second. Images are converted one at a time: several
at once run out of memory.

`fields` sets which images are converted, by the response field that refers
to them: `original_png` (gallery and viewer), `original` (carousel and
dichotomous keys), `image` (key figures), `thumb`. Images that already match
the settings, and images that are not photos (SVG), are left as they are.

The settings apply to images downloaded from then on. `taxonpages
offline:images` converts those already in the database; converted files
replace the downloaded ones.

## What is stored

What a sync stores is organized in datasets, each of which can be left out
with `include`:

| Dataset | Default | |
| --- | --- | --- |
| `page` | always | The OTU, its taxon name, catalog, summary and taxonomy |
| `panel:<id>` | included | One per panel of the `taxa_page` layout that requests data |
| `map:dwc` | left out | The Darwin Core table of each map point, and the images it lists: one request per specimen or field occurrence |
| `keys:interactive` | included | The data the interactive keys of the keys panel are computed from (see "Interactive keys" below) |
| `project:bibliography`, `project:news`, `project:stats` | included | |
| `media:thumb`, `media:original_png`, `media:original`, `media:image`, `media:medium`, `media:sound_file` | included | Media, by the field that refers to them; `media: false` leaves them all out |

Packages add their own (see below). What is left out is answered as not
available in strict mode, and fetched from TaxonWorks in proxy mode.

The datasets of a panel, such as `map:dwc` of the map or `keys:interactive`
of the keys panel, are listed only when the `taxa_page` layout shows the
panel, and only those of the recipe the panel has: when a package replaces a
panel, the datasets of the core's recipe for it give way to the package's,
which may reuse their ids. The datasets of a module the panel opens
(`keys:interactive`) stay with the panel whichever recipe it has.

Including a dataset takes effect on the next sync. To add it without syncing
everything again, run `taxonpages offline:sync --missing`: it fetches only
what the database does not hold. Leaving one out stops syncing it; `taxonpages
offline:prune` deletes what the database already holds for it.

Every response and file is recorded under the dataset that asked for it, and
`offline:status` and the setup wizard show the size of each. Data synced
before this was recorded belongs to no dataset until synced again.

## How responses are stored

Responses are stored as TaxonWorks sent them, found again by the exact request
(path and parameters, in any order, without the project token). Nothing is
rebuilt: labels, catalogs and trees come from TaxonWorks as they are.

Pieces that repeat across responses are stored once and referenced: GeoJSON
coordinates (the same country under thousands of species; the same aggregate
map in `distribution.json`, `distribution.geojson` and `cached_maps/:id`),
long strings, and TaxonWorks records such as the parent OTUs repeated under
every sibling. Everything is Brotli-compressed.

Search endpoints cannot be answered from stored responses, and are answered
from tables instead:

| Endpoint | Difference from TaxonWorks |
| --- | --- |
| `otus/autocomplete` | Ranked by full-text relevance, not TaxonWorks' match tiers |
| `sources` (bibliography) | Same filters; `query_term` and `author` match substrings |
| `news` | Current as of the sync |
| `otus/inventory/alphabetical` | Without DwC filters only (see below) |
| `observation_matrices/:id/key` | Computed from the matrix (see below) |

### Interactive keys

TaxonWorks computes an interactive key for every combination of chosen
states, filters and options, so it cannot be stored request by request.
The sync stores what TaxonWorks computes it from instead, for each matrix
the keys panel lists that is not a media matrix: the key without
parameters (the matrix, its rows, descriptors and states), the same in each
language it is translated to, what every row is scored as
(`observations?observation_matrix_id=…`), the descriptors of each keyword
(`tags`), the OTU of each row, and the figures of descriptors and states.
The server computes each key from them with a port of TaxonWorks' own
(`lib/tools/interactive_key.rb`, in `src/recipes/modules/interactiveKeys/`),
and answers in the same shape.

It answers as TaxonWorks does, but:

- `keyword_ids` limits the descriptors to those of the keywords. In
  TaxonWorks, the array the key sends leaves no descriptor at all.
- `usefulness` is always a number. TaxonWorks sends a string for
  continuous and sample descriptors, computed in BigDecimal, so the last
  decimals may differ.
- `identified_to_rank` is answered for `otu` only: other ranks need the
  taxonomy of every row (see "Not available offline").
- A collection object row whose OTU the sync could not get is left out by
  an OTU filter.

## Panels and modules from other packages

The sync only knows what TaxonPages' own panels and modules request. A panel,
module or plugin that requests other data from the TaxonWorks API declares
it in an `offline.js` at its root (`offline.mjs` if its package.json does not
say `"type": "module"`; an NPM package may point elsewhere with
`"taxonpages": { "offline": "./path.js" }`), whose default export describes
its recipe. Every key is optional:

```js
// panels/PanelEtymology/offline.js
export default {
  // The panel id, as in main.js. main.js imports .vue files and cannot be
  // loaded by the sync, so the id is repeated here.
  panel: 'panel:etymology',

  // The ranks the panel is limited to, as in main.js.
  rankGroup: ['GenusGroup', 'SpeciesGroup', 'SpeciesAndInfraspeciesGroup'],

  // Parts of what the hooks fetch that a site can leave out with
  // `offline.include`. The hooks ask `ctx.includes(id)`. Those of a recipe
  // with a `panel` are listed only where the layout shows the panel.
  datasets: [
    { id: 'etymology:citations', label: 'Etymology citations', description: '…', default: false }
  ],

  hooks: {
    // Once per OTU page where the layout shows the panel, with the panel's
    // `bind` values resolved for each locale. Without `panel`, on every OTU
    // page.
    async otu(ctx, binds) {
      await ctx.get('/taxon_name_classifications', { taxon_name_id: [ctx.taxonId] })
    },

    // Once per sync, for data outside OTU pages.
    async project(ctx) {
      await ctx.get('/stats')
    }
  }
}
```

The default export can also be a function, maybe async, that receives the
site and returns the recipe, the way a TaxonPages plugin returns its hooks:

```js
// modules/homepage/offline.js
export default function ({ configuration, projectRoot }) {
  const keys = configuration.home?.keys || []

  return {
    hooks: {
      async project(ctx) {
        await Promise.all(keys.map((id) => ctx.get(`/leads/key/${id}.json`)))
      }
    }
  }
}
```

The sync warns about a recipe that would otherwise silently never run: an
`offline.js` without a default export, a hook not under `hooks`, or a hook or
key it does not know (suggesting the likely name).

`ctx.get(path, params)` must be called with exactly the path and params the
component passes to `makeAPIRequest.get` — that is the key the response is
found by. It stores the response, downloads the media it refers to, and
resolves to `{ status, data, headers }`, so follow-up requests can be built from
it. It does not throw on HTTP errors: a 404 is stored and answered like any
other response.

`ctx.get` also takes an absolute URL into the TaxonWorks API, as responses
link to them (DwC `associatedMedia`); `ctx.isApiUrl(url)` tells which are.

A third argument, `{ media: [...fields] }`, names the fields whose files to
download from that response instead of all of those the site shows
(`thumb`, `original_png`, `original`, `image`, `sound_file`). It also takes
`medium`, which is otherwise never downloaded:

```js
await ctx.get(`/depictions/${id}.json`, { extend: ['image'] }, { media: ['medium'] })
```

It takes any other field name too, for an endpoint whose media are under
fields the sync does not know. The list replaces the default one, so name
every field to download from that response:

```js
await ctx.get('/my_endpoint.json', { otu_id: ctx.otuId }, { media: ['photo', 'thumb'] })
```

A field holds a URL: a path under `/api/v1/`, an absolute URL into the API, or
any other `http(s)` URL. A field holding several, separated by `|` (`a | b`),
has each of them downloaded, and each pointed at its local copy when the
response is served. Do not name a field whose links
into the API answer with data rather than a file (DwC `associatedMedia`, which
links depictions): its responses would be kept as plain files, without the
media they refer to. Split them in the recipe and `ctx.get` each one instead,
to store what it answers and download its media. A file a component builds the URL of on its own can be
fetched with `ctx.get(url)` when it is served by the TaxonWorks API; from
another server it cannot be synced.

The files of a field are recorded under the dataset `media:<field>`. One no
recipe declares is included unless `include` leaves it out by name. Declare it
in `datasets`, with `group: 'media'`, to list it in the setup wizard and
`offline:status` and to have `media: false` leave it out:

```js
datasets: [
  { id: 'media:photo', group: 'media', label: 'Photos', description: 'The photos of my panel.' }
]
```

To convert them as they are downloaded, add the field to `images.fields`.
`taxonpages offline:images` only finds the files of the fields TaxonPages
knows, so files of other fields already downloaded are not converted.

`ctx` also carries `otuId`, `taxonId`, `rankString`, `otu` and `taxon` (the
records the page loads), `once(id, fn)` to run something once per sync
whichever OTU asks for it (a key shared by many OTUs, for instance), and
`includes(id)` to ask whether a dataset is included.

A recipe that throws fails the OTU, with the package named in the error, and
the OTU is retried when the sync is resumed. To check a recipe, turn
`log_misses` on, browse a page with the panel, and look at
`taxonpages offline:misses`.

A recipe can only cover the TaxonWorks API. Panels that call other services
(GBIF, iNaturalist, Xeno-canto) need the network whatever the mode.

## Not available offline

These go to TaxonWorks in proxy mode, and are recorded as misses otherwise:

- Interactive keys identified to a rank other than OTU, and the keys of
  matrices that were not synced (see "Interactive keys" above).
- The image matrix an interactive key opens for the taxa chosen
  (`observation_matrices/0/image_matrix?otu_filter=…`).
- The DwC filter with any filter set, and its downloads.
- The map's area search, and the DwC details of a map popup unless
  `map:dwc` is included.
- The OTU list of a source in the bibliography.
- Panels from other packages that do not ship an `offline.js` (see above), and
  galleries in hand-written pages.
- OTUs outside the synced subtrees. In strict mode, breadcrumb ancestors
  whose page is not in the database are shown as text rather than links; they
  become links again once their pages are stored (synced, or kept by the
  proxy).

Map tiles and web fonts are not API data and still load from the network.

## Development

```bash
npm install
npm test
```

What the plugin knows of TaxonPages' own panels, modules and global
components is in `src/recipes/`, one file each under `panels/`, `modules/`
and `components/` (or a folder with an `index.js`, for a module that needs
more: `modules/interactiveKeys/`), shaped as a package's `offline.js`. A
module with a `panel` is the one that panel opens: it syncs where the layout
shows the panel, besides the panel's own recipe. The core's can also
answer endpoints that take queries from the database (`serve`: the
bibliography, news, the OTU search, interactive keys) and say which requests
cannot be synced (`unavailable`, shown with the misses). Only what ships with
TaxonPages belongs there.

The interactive key engine is tested against the matrix of TaxonWorks' own
specs (`spec/lib/tools/interactive_key_spec.rb`), in
`tests/fixtures/complexMatrix.js`: when TaxonWorks changes its engine, port
the change and its spec here.
