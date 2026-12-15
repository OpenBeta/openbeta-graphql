import { ApolloServer } from '@apollo/server'
import express from 'express'
import muuid from 'uuid-mongodb'

import { InMemoryDB } from '../utils/inMemoryDB.js'
import { muuidToString } from '../utils/helpers.js'
import { queryAPI, setUpServer } from '../utils/testUtils.js'
import MutableAreaDataSource from '../model/MutableAreaDataSource.js'
import { AreaType } from '../db/AreaTypes.js'

const ADD_MEDIA = `
  mutation AddMediaObjects($input: [NewMediaObjectInput]) {
    addMediaObjects(input: $input) {
      id
      mediaUrl
      width
      height
      format
      size
      entityTags { id targetId }
    }
  }
`

const MEDIA_QUERY = `
  query MediaById($input: MediaInput) {
    media(input: $input) {
      id
      mediaUrl
      width
      height
      format
      size
      uploadTime
      entityTags {
        id
        targetId
        areaName
        ancestors
        type
        lng
        lat
        topoData
      }
    }
  }
`

describe('media GraphQL mutations', () => {
  let server: ApolloServer
  let app: express.Application
  let inMemoryDB: InMemoryDB
  let user: muuid.MUUID
  let userUuid: string
  let areas: MutableAreaDataSource
  let usa: AreaType
  let state: AreaType

  beforeAll(async () => {
    ({ server, app, inMemoryDB } = await setUpServer())
    user = muuid.mode('relaxed').v4()
    userUuid = muuidToString(user)
  })

  beforeEach(async () => {
    await inMemoryDB.clear()
    areas = MutableAreaDataSource.getInstance()
    usa = await areas.addCountry('usa')
    state = await areas.addArea(user, 'Media Mutation State', usa.metadata.area_id)
  })

  afterAll(async () => {
    await server?.stop()
    await inMemoryDB?.close()
  })

  const mediaInput = (overrides: Record<string, unknown> = {}): Record<string, unknown> => ({
    userUuid,
    width: 800,
    height: 600,
    format: 'jpeg',
    size: 12345,
    mediaUrl: `/media-mutation/${muuidToString(muuid.v4())}.jpg`,
    ...overrides
  })

  const addMedia = async (overrides: Record<string, unknown> = {}): Promise<any> => {
    const res = await queryAPI({
      app,
      query: ADD_MEDIA,
      operationName: 'AddMediaObjects',
      variables: { input: [mediaInput(overrides)] },
      userUuid,
      roles: []
    })
    expect(res.statusCode).toBe(200)
    expect(res.body.errors).toBeUndefined()
    return res.body.data.addMediaObjects[0]
  }

  it('adds media objects and resolves them through the media query', async () => {
    const created = await addMedia({ mediaUrl: '/media-mutation/photo1.jpg' })
    expect(created).toEqual(expect.objectContaining({
      mediaUrl: '/media-mutation/photo1.jpg',
      width: 800,
      height: 600,
      format: 'jpeg',
      size: 12345
    }))
    expect(created.entityTags).toEqual([])

    const mediaRes = await queryAPI({
      app,
      query: MEDIA_QUERY,
      operationName: 'MediaById',
      variables: { input: { id: created.id } }
    })
    expect(mediaRes.statusCode).toBe(200)
    expect(mediaRes.body.errors).toBeUndefined()
    expect(mediaRes.body.data.media).toEqual(expect.objectContaining({
      id: created.id,
      mediaUrl: '/media-mutation/photo1.jpg',
      width: 800,
      height: 600,
      format: 'jpeg',
      size: 12345,
      entityTags: []
    }))
    expect(typeof mediaRes.body.data.media.uploadTime).toBe('number')
  })

  it('rejects duplicate mediaUrl values', async () => {
    await addMedia({ mediaUrl: '/media-mutation/duplicate.jpg' })
    const res = await queryAPI({
      app,
      query: ADD_MEDIA,
      operationName: 'AddMediaObjects',
      variables: { input: [mediaInput({ mediaUrl: '/media-mutation/duplicate.jpg' })] },
      userUuid,
      roles: []
    })

    expect(res.statusCode).toBe(200)
    expect(res.body.errors).toBeDefined()
    expect(res.body.data.addMediaObjects).toBeNull()
  })

  it('adds and removes an entity tag on media', async () => {
    const created = await addMedia()
    const stateUuid = muuidToString(state.metadata.area_id)

    const addRes = await queryAPI({
      app,
      query: `
        mutation AddEntityTag($input: MediaEntityTagInput) {
          addEntityTag(input: $input) {
            id
            targetId
            areaName
            ancestors
            type
            lng
            lat
            topoData
          }
        }
      `,
      operationName: 'AddEntityTag',
      variables: {
        input: {
          mediaId: created.id,
          entityId: stateUuid,
          entityType: 1,
          topoData: { x: 10, y: 20 }
        }
      },
      userUuid,
      roles: []
    })

    expect(addRes.statusCode).toBe(200)
    expect(addRes.body.errors).toBeUndefined()
    const tag = addRes.body.data.addEntityTag
    expect(tag).toEqual(expect.objectContaining({
      targetId: stateUuid,
      areaName: 'Media Mutation State',
      type: 1,
      topoData: { x: 10, y: 20 }
    }))
    expect(tag.id).toBeTruthy()
    expect(tag.ancestors).toContain(muuidToString(state.metadata.area_id))

    const taggedMedia = await queryAPI({
      app,
      query: MEDIA_QUERY,
      operationName: 'MediaById',
      variables: { input: { id: created.id } }
    })
    expect(taggedMedia.body.data.media.entityTags).toEqual([
      expect.objectContaining({ id: tag.id, targetId: stateUuid, areaName: 'Media Mutation State' })
    ])

    const removeRes = await queryAPI({
      app,
      query: `
        mutation RemoveEntityTag($input: EntityTagDeleteInput!) {
          removeEntityTag(input: $input)
        }
      `,
      operationName: 'RemoveEntityTag',
      variables: {
        input: { mediaId: created.id, tagId: tag.id }
      },
      userUuid,
      roles: []
    })
    expect(removeRes.statusCode).toBe(200)
    expect(removeRes.body.errors).toBeUndefined()
    expect(removeRes.body.data.removeEntityTag).toBe(true)

    const untaggedMedia = await queryAPI({
      app,
      query: MEDIA_QUERY,
      operationName: 'MediaById',
      variables: { input: { id: created.id } }
    })
    expect(untaggedMedia.body.data.media.entityTags).toEqual([])
  })

  it('rejects entity tags for nonexistent areas', async () => {
    const created = await addMedia()
    const res = await queryAPI({
      app,
      query: `
        mutation AddEntityTag($input: MediaEntityTagInput) {
          addEntityTag(input: $input) { id }
        }
      `,
      operationName: 'AddEntityTag',
      variables: {
        input: {
          mediaId: created.id,
          entityId: muuidToString(muuid.v4()),
          entityType: 1
        }
      },
      userUuid,
      roles: []
    })

    expect(res.statusCode).toBe(200)
    expect(res.body.errors[0].message).toContain('not found')
  })

  it('deletes an untagged media object but refuses tagged media', async () => {
    const untagged = await addMedia()
    const deleteRes = await queryAPI({
      app,
      query: `
        mutation DeleteMediaObject($input: MediaDeleteInput!) {
          deleteMediaObject(input: $input)
        }
      `,
      operationName: 'DeleteMediaObject',
      variables: { input: { mediaId: untagged.id } },
      userUuid,
      roles: []
    })
    expect(deleteRes.statusCode).toBe(200)
    expect(deleteRes.body.errors).toBeUndefined()
    expect(deleteRes.body.data.deleteMediaObject).toBe(true)

    const missingRes = await queryAPI({
      app,
      query: MEDIA_QUERY,
      operationName: 'MediaById',
      variables: { input: { id: untagged.id } }
    })
    expect(missingRes.body.data.media).toBeNull()

    const tagged = await addMedia({
      entityTag: { entityType: 1, entityId: muuidToString(state.metadata.area_id) }
    })
    const refuseRes = await queryAPI({
      app,
      query: `
        mutation DeleteMediaObject($input: MediaDeleteInput!) {
          deleteMediaObject(input: $input)
        }
      `,
      operationName: 'DeleteMediaObject',
      variables: { input: { mediaId: tagged.id } },
      userUuid,
      roles: []
    })
    expect(refuseRes.statusCode).toBe(200)
    expect(refuseRes.body.errors[0].message).toBe('Cannot delete media object with non-empty tags. Delete tags first.')
  })
})
