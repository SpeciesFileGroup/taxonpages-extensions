import { describe, it, expect } from 'vitest'
import { collectMedia } from '../src/media.js'

const sourceUrl = 'https://tw.example.org/api/v1'

describe('collectMedia', () => {
  it('collects only the sizes the site displays', () => {
    const data = {
      images: {
        5: {
          original_png: '/api/v1/images/5/scale_to_box/0/0/10/10/10/10',
          thumb: 'https://tw.example.org/s/t1',
          medium: 'https://tw.example.org/s/m1'
        }
      },
      sounds: [{ sound_file: 'https://tw.example.org/files/sounds/1.mp3' }],
      figures: [{ original: `${sourceUrl}/images/6/as_png?x=1` }]
    }

    expect(collectMedia(data, { sourceUrl })).toEqual([
      {
        key: 'images/5/scale_to_box/0/0/10/10/10/10',
        url: 'https://tw.example.org/api/v1/images/5/scale_to_box/0/0/10/10/10/10',
        field: 'original_png'
      },
      { key: 'https://tw.example.org/s/t1', url: 'https://tw.example.org/s/t1', field: 'thumb' },
      { key: 'https://tw.example.org/files/sounds/1.mp3', url: 'https://tw.example.org/files/sounds/1.mp3', field: 'sound_file' },
      { key: 'images/6/as_png', url: `${sourceUrl}/images/6/as_png?x=1`, field: 'original' }
    ])
  })

  it('collects each file of a field holding several, separated by |', () => {
    const data = {
      photo: `https://img.example.com/a.jpg | ${sourceUrl}/images/7/as_png|/api/v1/images/8/as_png |  | not-a-url`
    }

    expect(collectMedia(data, { sourceUrl, fields: new Set(['photo']) })).toEqual([
      { key: 'https://img.example.com/a.jpg', url: 'https://img.example.com/a.jpg', field: 'photo' },
      { key: 'images/7/as_png', url: `${sourceUrl}/images/7/as_png`, field: 'photo' },
      { key: 'images/8/as_png', url: 'https://tw.example.org/api/v1/images/8/as_png', field: 'photo' }
    ])
  })

  it('ignores non-URL values in media fields', () => {
    expect(collectMedia({ thumb: 'missing.png', image: { id: 1 } }, { sourceUrl })).toEqual([])
  })
})
