import { ApolloServer } from '@apollo/server'
import express from 'express'
import muuid from 'uuid-mongodb'

import { InMemoryDB } from '../utils/inMemoryDB.js'
import { muuidToString } from '../utils/helpers.js'
import { queryAPI, setUpServer } from '../utils/testUtils.js'
import MutableAreaDataSource from '../model/MutableAreaDataSource.js'
import MutableMediaDataSource from '../model/MutableMediaDataSource.js'
import { AreaType } from '../db/AreaTypes.js'

describe('media ownership authorization (issue #496)', () => {
  let server: ApolloServer
  let app: express.Application
  let inMemoryDB: InMemoryDB
  let owner: muuid.MUUID
  let ownerUuid: string
  let otherUserUuid: string
  let areas: MutableAreaDataSource
  let media: MutableMediaDataSource
  let state: AreaType
  let mediaId: string

  beforeAll(async () => {
    ({ server, app, inMemoryDB } = await setUpServer())
    owner = muuid.mode('relaxed').v4()
    ownerUuid = muuidToString(owner)
    otherUserUuid = muuidToString(muuid.v4())
  })

  beforeEach(async () => {
    await inMemoryDB.clear()
    areas = MutableAreaDataSource.getInstance()
    media = MutableMediaDataSource.getInstance()
    const usa = await areas.addCountry('usa')
    state = await areas.addArea(owner, 'Ownership State', usa.metadata.area_id)
    const [object] = await media.addMediaObjects([{
      userUuid: ownerUuid,
      width: 800,
      height: 600,
      format: 'jpeg',
      size: 1234,
      mediaUrl: `/ownership/${muuidToString(muuid.v4())}.jpg`
    }])
    mediaId = object._id.toString()
  })

  afterAll(async () => {
    await server?.stop()
    await inMemoryDB?.close()
  })

  const addEntityTag = async (callerUuid: string, roles: string[] = []): Promise<any> => {
    return await queryAPI({
      app,
      query: `
        mutation AddEntityTag($input: MediaEntityTagInput) {
          addEntityTag(input: $input) { id targetId areaName }
        }
      `,
      operationName: 'AddEntityTag',
      variables: {
        input: {
          mediaId,
          entityId: muuidToString(state.metadata.area_id),
          entityType: 1
        }
      },
      userUuid: callerUuid,
      roles
    })
  }

  it('rejects a non-owner tagging media', async () => {
    const res = await addEntityTag(otherUserUuid)
    expect(res.statusCode).toBe(401)
    expect(res.body.errors[0].message).toBe('Not Authorised!')
  })

  it('rejects a non-owner removing a tag or deleting media', async () => {
    const tagRes = await addEntityTag(ownerUuid)
    expect(tagRes.statusCode).toBe(200)
    const tagId = tagRes.body.data.addEntityTag.id

    const removeRes = await queryAPI({
      app,
      query: `
        mutation RemoveEntityTag($input: EntityTagDeleteInput!) {
          removeEntityTag(input: $input)
        }
      `,
      operationName: 'RemoveEntityTag',
      variables: { input: { mediaId, tagId } },
      userUuid: otherUserUuid,
      roles: []
    })
    expect(removeRes.statusCode).toBe(401)
    expect(removeRes.body.errors[0].message).toBe('Not Authorised!')

    const deleteRes = await queryAPI({
      app,
      query: `
        mutation DeleteMediaObject($input: MediaDeleteInput!) {
          deleteMediaObject(input: $input)
        }
      `,
      operationName: 'DeleteMediaObject',
      variables: { input: { mediaId } },
      userUuid: otherUserUuid,
      roles: []
    })
    expect(deleteRes.statusCode).toBe(401)
    expect(deleteRes.body.errors[0].message).toBe('Not Authorised!')
  })

  it.each([
    { caller: 'the owner', isOwner: true, roles: [], status: 200 },
    { caller: 'a user admin', isOwner: false, roles: ['user_admin'], status: 200 },
    { caller: 'another user', isOwner: false, roles: [], status: 401 },
    { caller: 'another editor', isOwner: false, roles: ['editor'], status: 401 }
  ])('returns $status when $caller updates the description', async ({ isOwner, roles, status }) => {
    const res = await queryAPI({
      app,
      query: `
        mutation UpdateMediaObject($input: MediaUpdateInput!) {
          updateMediaObject(input: $input) { description }
        }
      `,
      operationName: 'UpdateMediaObject',
      variables: { input: { mediaId, description: 'New description' } },
      userUuid: isOwner ? ownerUuid : otherUserUuid,
      roles
    })
    expect(res.statusCode).toBe(status)
    const stored = await media.mediaObjectModel.findById(mediaId).lean()
    expect(stored?.description).toBe(status === 200 ? 'New description' : undefined)
  })

  it('allows the owner to tag, untag and delete their media', async () => {
    const tagRes = await addEntityTag(ownerUuid)
    expect(tagRes.statusCode).toBe(200)
    expect(tagRes.body.errors).toBeUndefined()
    const tag = tagRes.body.data.addEntityTag
    expect(tag).toEqual(expect.objectContaining({
      targetId: muuidToString(state.metadata.area_id),
      areaName: 'Ownership State'
    }))

    const removeRes = await queryAPI({
      app,
      query: `
        mutation RemoveEntityTag($input: EntityTagDeleteInput!) {
          removeEntityTag(input: $input)
        }
      `,
      operationName: 'RemoveEntityTag',
      variables: { input: { mediaId, tagId: tag.id } },
      userUuid: ownerUuid,
      roles: []
    })
    expect(removeRes.statusCode).toBe(200)
    expect(removeRes.body.errors).toBeUndefined()
    expect(removeRes.body.data.removeEntityTag).toBe(true)

    const deleteRes = await queryAPI({
      app,
      query: `
        mutation DeleteMediaObject($input: MediaDeleteInput!) {
          deleteMediaObject(input: $input)
        }
      `,
      operationName: 'DeleteMediaObject',
      variables: { input: { mediaId } },
      userUuid: ownerUuid,
      roles: []
    })
    expect(deleteRes.statusCode).toBe(200)
    expect(deleteRes.body.errors).toBeUndefined()
    expect(deleteRes.body.data.deleteMediaObject).toBe(true)
  })
})
