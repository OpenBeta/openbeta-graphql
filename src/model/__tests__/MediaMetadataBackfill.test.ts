import MutableMediaDataSource from '../MutableMediaDataSource.js'
import { MediaMetadataProbe, storageMediaMetadataProbe } from '../MediaMetadataProbe.js'
import { MediaObjectGQLInput } from '../../db/MediaObjectTypes.js'
import { createIndexes } from '../../db/index.js'
import inMemoryDB from '../../utils/inMemoryDB.js'

const USER_UUID = 'a2eb6353-65d1-445f-912c-53c6301404bd'

const FILE_METADATA = {
  width: 4000,
  height: 3000,
  format: 'jpeg',
  size: 5000000
} as const

const mediaInput = (mediaUrl: string, overrides: Partial<MediaObjectGQLInput> = {}): MediaObjectGQLInput => ({
  userUuid: USER_UUID,
  mediaUrl,
  width: 800,
  height: 600,
  format: 'jpeg',
  size: 45000,
  ...overrides
})

describe('MutableMediaDataSource.backfillMissingMetadata', () => {
  let media: MutableMediaDataSource
  const probedUrls: string[] = []

  const probe: MediaMetadataProbe = {
    probe: async (mediaUrl) => {
      probedUrls.push(mediaUrl)
      if (mediaUrl.includes('missing')) throw new Error('not found')
      return FILE_METADATA
    }
  }

  beforeAll(async () => {
    await inMemoryDB.connect()
    media = MutableMediaDataSource.getInstance()
  })

  beforeEach(async () => {
    await inMemoryDB.clear()
    await createIndexes()
    probedUrls.length = 0
    media.metadataProbe = probe
  })

  afterAll(async () => {
    media.metadataProbe = storageMediaMetadataProbe
    await inMemoryDB.close()
  })

  it('updates only media stored with missing metadata', async () => {
    await media.addMediaObjects([
      mediaInput('/u/user/complete.jpg'),
      mediaInput('/u/user/zero-size.jpg', { size: 0 }),
      mediaInput('/u/user/zero-dimensions.jpg', { width: 0, height: 0 })
    ])

    const result = await media.backfillMissingMetadata()

    expect(result).toEqual({ updated: 2, failed: [] })
    expect(probedUrls.sort()).toEqual(['/u/user/zero-dimensions.jpg', '/u/user/zero-size.jpg'])
    const complete = await media.mediaObjectModel.findOne({ mediaUrl: '/u/user/complete.jpg' }).lean()
    expect(complete).toEqual(expect.objectContaining({ width: 800, height: 600, size: 45000 }))
    const fixed = await media.mediaObjectModel.findOne({ mediaUrl: '/u/user/zero-size.jpg' }).lean()
    expect(fixed).toEqual(expect.objectContaining(FILE_METADATA))
  })

  it('updates media stored without metadata fields', async () => {
    await media.addMediaObjects([
      mediaInput('/u/user/no-size.jpg'),
      mediaInput('/u/user/null-width.jpg')
    ])
    await media.mediaObjectModel.collection.updateOne(
      { mediaUrl: '/u/user/no-size.jpg' },
      { $unset: { size: '' } }
    )
    await media.mediaObjectModel.collection.updateOne(
      { mediaUrl: '/u/user/null-width.jpg' },
      { $set: { width: null } }
    )

    const result = await media.backfillMissingMetadata()

    expect(result).toEqual({ updated: 2, failed: [] })
    expect(probedUrls.sort()).toEqual(['/u/user/no-size.jpg', '/u/user/null-width.jpg'])
  })

  it('reports media whose files cannot be read', async () => {
    await media.addMediaObjects([
      mediaInput('/u/user/missing.jpg', { size: 0 })
    ])

    const result = await media.backfillMissingMetadata()

    expect(result).toEqual({ updated: 0, failed: ['/u/user/missing.jpg'] })
    const unchanged = await media.mediaObjectModel.findOne({ mediaUrl: '/u/user/missing.jpg' }).lean()
    expect(unchanged?.size).toBe(0)
  })
})
