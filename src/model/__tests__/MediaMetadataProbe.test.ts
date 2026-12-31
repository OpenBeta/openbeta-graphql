import { jest } from '@jest/globals'
import sharp from 'sharp'
import type { Sharp } from 'sharp'

import { MAX_MEDIA_FILE_BYTES, storageMediaMetadataProbe } from '../MediaMetadataProbe.js'

describe('storageMediaMetadataProbe', () => {
  let fetchSpy: jest.SpiedFunction<typeof fetch>

  beforeEach(() => {
    fetchSpy = jest.spyOn(globalThis, 'fetch')
  })

  afterEach(() => {
    fetchSpy.mockRestore()
  })

  const image = (): Sharp => sharp({
    create: {
      width: 4,
      height: 3,
      channels: 3,
      background: { r: 255, g: 0, b: 0 }
    }
  })

  it('reads metadata from the uploaded file', async () => {
    const bytes = await image().jpeg().toBuffer()
    fetchSpy.mockResolvedValue(new Response(bytes))

    const metadata = await storageMediaMetadataProbe.probe('/u/user/photo.jpg')

    expect(metadata).toEqual({
      width: 4,
      height: 3,
      format: 'jpeg',
      size: bytes.byteLength
    })
    expect(String(fetchSpy.mock.calls[0][0])).toBe('https://media.openbeta.io/u/user/photo.jpg')
  })

  it('reads AVIF files as avif', async () => {
    const bytes = await image().avif().toBuffer()
    fetchSpy.mockResolvedValue(new Response(bytes))

    const metadata = await storageMediaMetadataProbe.probe('/u/user/photo.avif')

    expect(metadata).toEqual({
      width: 4,
      height: 3,
      format: 'avif',
      size: bytes.byteLength
    })
  })

  it('does not follow redirects and times out', async () => {
    fetchSpy.mockResolvedValue(new Response(await image().jpeg().toBuffer()))

    await storageMediaMetadataProbe.probe('/u/user/photo.jpg')

    expect(fetchSpy.mock.calls[0][1]).toEqual({
      redirect: 'error',
      signal: expect.any(AbortSignal)
    })
  })

  it('rejects files that cannot be downloaded', async () => {
    fetchSpy.mockRejectedValue(new TypeError('fetch failed'))

    await expect(storageMediaMetadataProbe.probe('/u/user/photo.jpg')).rejects.toThrow(/Could not download/)
  })

  it('rejects files missing from storage', async () => {
    fetchSpy.mockResolvedValue(new Response(null, { status: 404 }))

    await expect(storageMediaMetadataProbe.probe('/u/user/missing.jpg')).rejects.toThrow(/not found/)
  })

  it('rejects files whose declared size is over the limit', async () => {
    fetchSpy.mockResolvedValue(new Response('small body', {
      headers: { 'content-length': String(MAX_MEDIA_FILE_BYTES + 1) }
    }))

    await expect(storageMediaMetadataProbe.probe('/u/user/large.jpg')).rejects.toThrow(/too large/)
  })

  it('rejects files whose body is over the limit', async () => {
    fetchSpy.mockResolvedValue(new Response(Buffer.alloc(MAX_MEDIA_FILE_BYTES + 1)))

    await expect(storageMediaMetadataProbe.probe('/u/user/large.jpg')).rejects.toThrow(/too large/)
  })

  it('rejects files that are not images', async () => {
    fetchSpy.mockResolvedValue(new Response('not an image'))

    await expect(storageMediaMetadataProbe.probe('/u/user/text.jpg')).rejects.toThrow(/Unreadable/)
  })

  it.each([
    'u/user/relative.jpg',
    '//evil.example/photo.jpg',
    'https://evil.example/photo.jpg'
  ])('rejects mediaUrl %s outside the media server', async (mediaUrl) => {
    await expect(storageMediaMetadataProbe.probe(mediaUrl)).rejects.toThrow(/Invalid mediaUrl/)
    expect(fetchSpy).not.toHaveBeenCalled()
  })
})
