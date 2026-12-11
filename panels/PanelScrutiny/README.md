# PanelScrutiny

A TaxonPages panel that displays scrutiny entries for a given taxon. It fetches `DataAttribute` records of the scrutiny vocabulary term from the TaxonWorks API and renders each entry alongside its supporting citations.

**Panel ID:** `panel:scrutiny`

## Installation

### Via npm

```bash
npm install @sfgrp/taxonpages-panel-scrutiny
```

### Manual

Copy the `PanelScrutiny/` folder into your project's `panels/` directory:

```
panels/
  PanelScrutiny/
```

### Usage

Add the panel to your `config/taxa_page.yml`:

```yaml
taxa_page:
  overview:
    panels:
      - - - id: panel:scrutiny
            bind:
              scrutinyTermId: 3102
```

### Options

Set them in `bind`, or in the TaxonPages setup editor.

| Option           | Type   | Default | Description                                                                                         |
| ---------------- | ------ | ------- | --------------------------------------------------------------------------------------------------- |
| `scrutinyTermId` | Number | —       | ID of the controlled vocabulary term of scrutinies in your TaxonWorks project. Without it the panel shows nothing |

## How it works

1. **Fetching scrutinies** — Requests `/data_attributes.json` filtered by `attribute_subject_id` (the taxon ID) and `controlled_vocabulary_term_id` (`scrutinyTermId`, the scrutiny term).

2. **Fetching citations** — For each scrutiny entry, requests `/citations.json` with `citation_object_id` set to the scrutiny's ID and `citation_object_type` set to `DataAttribute`.

3. **Display** — Each scrutiny is rendered as a list item containing its `value` (followed by a period if it doesn't already end with one) and a semicolon-separated list of `citation_source_body` strings from the matching citations.

4. **Visibility** — The card is hidden entirely when no scrutiny entries exist for the taxon, or when `scrutinyTermId` is not set.

## Offline

`offline.js` declares the requests above to the offline plugin
(`@sfgrp/taxonpages-plugin-offline`), so an offline site can answer them, for the `scrutinyTermId` of each place the layout shows
the panel.

## Translations

The panel's interface strings are translated with the TaxonPages i18n system
(TaxonPages 0.8.0 or later). It ships an English catalog in `locales/en.yml`,
which TaxonPages discovers and merges automatically. A string with no
translation for the active locale falls back to the site's fallback locale
(`i18n.fallback`, the default locale unless set).

Every key lives under `panel.scrutiny`. To change a string, or to add a language,
define its keys in your site's `locales/<locale>.yml`, which takes precedence
over the panel's own catalog:

```yaml
# locales/es.yml
panel:
  scrutiny:
    ...
```

See `locales/en.yml` for the full list of keys.

## Project structure

```
PanelScrutiny/
├── main.js                # Panel entry point and registration
├── PanelScrutiny.vue      # Main panel component
├── setup.schema.json      # Setup editor configuration schema
├── offline.js             # Offline recipe for the offline plugin
└── locales/               # Message catalog (en)
```
