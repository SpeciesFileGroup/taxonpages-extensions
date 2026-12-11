import { describe, it, expect } from 'vitest'
import offlinePlugin from '../plugin.js'
import { API_PREFIX } from '../src/config.js'
import { tempDir } from './helpers.js'

const logger = { info() {}, warn() {}, error() {} }

/** Run the plugin's vite() hook and its Vite `config` hook. */
function runViteHooks({ enabled, context }) {
  const plugin = offlinePlugin({
    projectRoot: tempDir(),
    packageRoot: tempDir(),
    configuration: { url: 'https://tw.example.org/api/v1', offline: { enabled } },
    logger
  })
  const viteConfig = { define: { __APP_ENV__: { url: 'https://tw.example.org/api/v1' } } }
  const additions = plugin.vite(viteConfig, context)

  additions.plugins?.[0].config(viteConfig)

  return viteConfig.define.__APP_ENV__
}

describe('vite hook', () => {
  it('stops a static build while offline mode is on', () => {
    expect(() => runViteHooks({ enabled: true, context: { command: 'build', ssr: false } })).toThrow(
      /does not work in a static build/
    )
  })

  it('points SSR builds and dev servers at the local API', () => {
    expect(runViteHooks({ enabled: true, context: { command: 'build', ssr: true } }).url).toBe(API_PREFIX)
    expect(runViteHooks({ enabled: true, context: { command: 'serve', ssr: false } }).url).toBe(API_PREFIX)
  })

  it('keeps working with TaxonPages versions that pass no context', () => {
    expect(runViteHooks({ enabled: true, context: undefined }).url).toBe(API_PREFIX)
  })

  it('lets static builds through when offline mode is off', () => {
    expect(runViteHooks({ enabled: false, context: { command: 'build', ssr: false } }).url).toBe(
      'https://tw.example.org/api/v1'
    )
  })
})
