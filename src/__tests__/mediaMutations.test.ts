import { ApolloServer } from '@apollo/server'
import express from 'express'
import { GraphQLError } from 'graphql'
import muuid from 'uuid-mongodb'

import { InMemoryDB } from '../utils/inMemoryDB.js'
import { muuidToString } from '../utils/helpers.js'
import { FAKE_MEDIA_METADATA, fakeMediaMetadataProbe, queryAPI, setUpServer } from '../utils/testUtils.js'
import MutableAreaDataSource from '../model/MutableAreaDataSource.js'
import MutableMediaDataSource from '../model/MutableMediaDataSource.js'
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
      description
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
      description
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

const UPDATE_MEDIA = `
  mutation UpdateMediaObject($input: MediaUpdateInput!) {
    updateMediaObject(input: $input) {
      id
      description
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
    mediaUrl: `/u/${userUuid}/${muuidToString(muuid.v4())}.jpg`,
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
    const created = await addMedia({ mediaUrl: `/u/${userUuid}/photo1.jpg` })
    expect(created).toEqual(expect.objectContaining({
      mediaUrl: `/u/${userUuid}/photo1.jpg`,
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
      mediaUrl: `/u/${userUuid}/photo1.jpg`,
      width: 800,
      height: 600,
      format: 'jpeg',
      size: 12345,
      entityTags: []
    }))
    expect(typeof mediaRes.body.data.media.uploadTime).toBe('number')
  })

  const updateMedia = async (input: Record<string, unknown>, roles: string[] = []): Promise<any> => await queryAPI({
    app,
    query: UPDATE_MEDIA,
    operationName: 'UpdateMediaObject',
    variables: { input },
    userUuid,
    roles
  })

  it('adds media with a sanitized description', async () => {
    const created = await addMedia({ description: ' <b>Crux</b> move<script>bad()</script> ' })
    expect(created.description).toBe('Crux move')
  })

  it.each([undefined, null, '  '])('adds media without a description when given %p', async (description) => {
    const created = await addMedia({ description })
    expect(created.description).toBeNull()
  })

  it('updates the description and returns it through the media query', async () => {
    const created = await addMedia({ description: 'Before' })
    const res = await updateMedia({ mediaId: created.id, description: ' <i>After</i> ' })

    expect(res.statusCode).toBe(200)
    expect(res.body.errors).toBeUndefined()
    expect(res.body.data.updateMediaObject).toEqual({ id: created.id, description: 'After' })

    const mediaRes = await queryAPI({
      app,
      query: MEDIA_QUERY,
      operationName: 'MediaById',
      variables: { input: { id: created.id } }
    })
    expect(mediaRes.body.data.media.description).toBe('After')
  })

  it.each([null, '', '  '])('clears the description when given %p', async (description) => {
    const created = await addMedia({ description: 'Before' })
    const res = await updateMedia({ mediaId: created.id, description })

    expect(res.body.errors).toBeUndefined()
    expect(res.body.data.updateMediaObject.description).toBeNull()
  })

  it('keeps the description when it is omitted', async () => {
    const created = await addMedia({ description: 'Before' })
    const res = await updateMedia({ mediaId: created.id })

    expect(res.body.errors).toBeUndefined()
    expect(res.body.data.updateMediaObject.description).toBe('Before')
  })

  it('does not change updatedAt when the description is updated', async () => {
    const created = await addMedia()
    const { mediaObjectModel } = MutableMediaDataSource.getInstance()
    const before: any = await mediaObjectModel.findById(created.id).lean()
    await updateMedia({ mediaId: created.id, description: 'After' })
    const after: any = await mediaObjectModel.findById(created.id).lean()

    expect(after.description).toBe('After')
    expect(before.updatedAt).toBeInstanceOf(Date)
    expect(after.updatedAt).toEqual(before.updatedAt)
  })

  it('rejects updating nonexistent media', async () => {
    const res = await updateMedia({ mediaId: '64b7f0000000000000000000', description: 'After' }, ['user_admin'])

    expect(res.statusCode).toBe(200)
    expect(res.body.errors[0].extensions.code).toBe('BAD_USER_INPUT')
  })

  it('rejects duplicate mediaUrl values', async () => {
    await addMedia({ mediaUrl: `/u/${userUuid}/duplicate.jpg` })
    const res = await queryAPI({
      app,
      query: ADD_MEDIA,
      operationName: 'AddMediaObjects',
      variables: { input: [mediaInput({ mediaUrl: `/u/${userUuid}/duplicate.jpg` })] },
      userUuid,
      roles: []
    })

    expect(res.statusCode).toBe(200)
    expect(res.body.errors).toBeDefined()
    expect(res.body.data.addMediaObjects).toBeNull()
  })

  it('stores metadata read from the uploaded file instead of client values', async () => {
    const created = await addMedia({
      width: 0,
      height: 0,
      format: 'png',
      size: 0
    })

    expect(created).toEqual(expect.objectContaining(FAKE_MEDIA_METADATA))
  })

  it('adds media objects without client file metadata', async () => {
    const res = await queryAPI({
      app,
      query: ADD_MEDIA,
      operationName: 'AddMediaObjects',
      variables: { input: [{ userUuid, mediaUrl: `/u/${userUuid}/no-metadata.jpg` }] },
      userUuid,
      roles: []
    })

    expect(res.statusCode).toBe(200)
    expect(res.body.errors).toBeUndefined()
    expect(res.body.data.addMediaObjects[0]).toEqual(expect.objectContaining({
      mediaUrl: `/u/${userUuid}/no-metadata.jpg`,
      ...FAKE_MEDIA_METADATA
    }))
  })

  it('rejects media whose uploaded file cannot be read', async () => {
    const media = MutableMediaDataSource.getInstance()
    media.metadataProbe = {
      probe: async (mediaUrl) => { throw new GraphQLError(`Media file not found: ${mediaUrl}`) }
    }

    try {
      const res = await queryAPI({
        app,
        query: ADD_MEDIA,
        operationName: 'AddMediaObjects',
        variables: { input: [mediaInput({ mediaUrl: `/u/${userUuid}/missing.jpg` })] },
        userUuid,
        roles: []
      })

      expect(res.statusCode).toBe(200)
      expect(res.body.errors[0].message).toBe(`Media file not found: /u/${userUuid}/missing.jpg`)
      expect(res.body.data.addMediaObjects).toBeNull()
    } finally {
      media.metadataProbe = fakeMediaMetadataProbe
    }
  })

  it.each([
    '/u/other-user/photo.jpg',
    '/photo.jpg'
  ])('rejects mediaUrl %s outside the uploader\'s folder', async (mediaUrl) => {
    const res = await queryAPI({
      app,
      query: ADD_MEDIA,
      operationName: 'AddMediaObjects',
      variables: { input: [mediaInput({ mediaUrl })] },
      userUuid,
      roles: []
    })

    expect(res.statusCode).toBe(200)
    expect(res.body.errors[0].extensions.code).toBe('BAD_USER_INPUT')
    expect(res.body.data.addMediaObjects).toBeNull()
  })

  it('rejects adding more than 10 media objects at once', async () => {
    const res = await queryAPI({
      app,
      query: ADD_MEDIA,
      operationName: 'AddMediaObjects',
      variables: { input: Array.from({ length: 11 }, () => mediaInput()) },
      userUuid,
      roles: []
    })

    expect(res.statusCode).toBe(200)
    expect(res.body.errors[0].extensions.code).toBe('BAD_USER_INPUT')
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
