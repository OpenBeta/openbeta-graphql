import sharp from 'sharp'
import type { Sharp } from 'sharp'

import { toImageFormat } from '../ImageFormat.js'

const createImage = (): Sharp => sharp({
  create: {
    width: 4,
    height: 3,
    channels: 3,
    background: { r: 255, g: 0, b: 0 }
  }
})

const expectDetectedFormat = async (
  encode: (image: Sharp) => Sharp,
  expectedFormat: string
): Promise<void> => {
  const bytes = await encode(createImage()).toBuffer()
  const metadata = await sharp(bytes).metadata()

  expect(metadata.width).toBe(4)
  expect(metadata.height).toBe(3)
  expect(toImageFormat(metadata.format, metadata.compression)).toBe(expectedFormat)
}

describe('toImageFormat', () => {
  it('maps supported sharp formats', () => {
    expect(toImageFormat('jpeg')).toBe('jpeg')
    expect(toImageFormat('png')).toBe('png')
    expect(toImageFormat('webp')).toBe('webp')
    expect(toImageFormat('heif', 'av1')).toBe('avif')
  })

  it('rejects unsupported formats', () => {
    expect(toImageFormat('heif', 'hevc')).toBeUndefined()
    expect(toImageFormat('gif')).toBeUndefined()
    expect(toImageFormat(undefined)).toBeUndefined()
  })
})

describe('sharp tiny-image metadata smoke test', () => {
  it('reads tiny JPEG metadata', async () => {
    await expectDetectedFormat(image => image.jpeg(), 'jpeg')
  })

  it('reads tiny PNG metadata', async () => {
    await expectDetectedFormat(image => image.png(), 'png')
  })

  it('reads tiny WebP metadata', async () => {
    await expectDetectedFormat(image => image.webp(), 'webp')
  })

  it('reads tiny AVIF metadata', async () => {
    await expectDetectedFormat(image => image.avif(), 'avif')
  })
})
