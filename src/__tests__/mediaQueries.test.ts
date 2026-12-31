import { ApolloServer } from '@apollo/server'
import express from 'express'
import { jest } from '@jest/globals'
import muuid from 'uuid-mongodb'

import { InMemoryDB } from '../utils/inMemoryDB.js'
import { muuidToString } from '../utils/helpers.js'
import { queryAPI, setUpServer } from '../utils/testUtils.js'
import MutableAreaDataSource from '../model/MutableAreaDataSource.js'
import MutableClimbDataSource from '../model/MutableClimbDataSource.js'
import MutableMediaDataSource from '../model/MutableMediaDataSource.js'
import UserDataSource from '../model/UserDataSource.js'
import { MediaObject, MediaObjectGQLInput } from '../db/MediaObjectTypes.js'
import { AreaType } from '../db/AreaTypes.js'
import { getClimbModel } from '../db/ClimbSchema.js'

describe('media GraphQL queries', () => {
  let server: ApolloServer
  let app: express.Application
  let inMemoryDB: InMemoryDB
  let user: muuid.MUUID
  let userUuid: string
  let areas: MutableAreaDataSource
  let climbs: MutableClimbDataSource
  let media: MutableMediaDataSource
  let state: AreaType
  let climbId: string
  let mediaObjects: MediaObject[]

  beforeAll(async () => {
    ({ server, app, inMemoryDB } = await setUpServer())
    user = muuid.mode('relaxed').v4()
    userUuid = muuidToString(user)
  })

  beforeEach(async () => {
    await inMemoryDB.clear()
    areas = MutableAreaDataSource.getInstance()
    climbs = MutableClimbDataSource.getInstance()
    media = MutableMediaDataSource.getInstance()
    await UserDataSource.getInstance().createOrUpdateUserProfile(user, {
      userUuid,
      username: 'mediaqueryuser',
      email: 'mediaqueryuser@example.com',
      displayName: 'Media Query User'
    })

    const usa = await areas.addCountry('usa')
    state = await areas.addArea(user, 'Media Query State', usa.metadata.area_id)
    const crag = await areas.addArea(user, 'Media Query Crag', state.metadata.area_id)
    ;[climbId] = await climbs.addOrUpdateClimbs(user, crag.metadata.area_id, [
      { name: 'Media Query Climb', disciplines: { sport: true }, grade: '5.9' }
    ])

    const stateUuid = muuidToString(state.metadata.area_id)
    const inputs: MediaObjectGQLInput[] = [
      {
        userUuid,
        width: 800,
        height: 600,
        format: 'jpeg',
        size: 1000,
        mediaUrl: '/media-query/one.jpg',
        entityTag: { entityType: 1, entityId: stateUuid }
      },
      {
        userUuid,
        width: 800,
        height: 600,
        format: 'jpeg',
        size: 1000,
        mediaUrl: '/media-query/two.jpg',
        entityTag: { entityType: 1, entityId: stateUuid }
      },
      {
        userUuid,
        width: 800,
        height: 600,
        format: 'jpeg',
        size: 1000,
        mediaUrl: '/media-query/three.jpg',
        entityTag: { entityType: 1, entityId: stateUuid }
      },
      {
        userUuid,
        width: 800,
        height: 600,
        format: 'jpeg',
        size: 1000,
        mediaUrl: '/media-query/four.jpg',
        entityTag: { entityType: 0, entityId: climbId }
      },
      {
        userUuid,
        width: 800,
        height: 600,
        format: 'jpeg',
        size: 1000,
        mediaUrl: '/media-query/untagged.jpg'
      }
    ]
    mediaObjects = await media.addMediaObjects(inputs)
  })

  afterAll(async () => {
    await server?.stop()
    await inMemoryDB?.close()
  })

  it('getUserMedia returns all media for a user including untagged items', async () => {
    const res = await queryAPI({
      app,
      query: `
        query UserMedia($input: UserMediaInput) {
          getUserMedia(input: $input) {
            id
            mediaUrl
            width
            height
          }
        }
      `,
      operationName: 'UserMedia',
      variables: { input: { userUuid, maxFiles: 100 } }
    })

    expect(res.statusCode).toBe(200)
    expect(res.body.errors).toBeUndefined()
    expect(res.body.data.getUserMedia).toHaveLength(5)
    expect(res.body.data.getUserMedia.map((m: any) => m.mediaUrl).sort()).toEqual([
      '/media-query/four.jpg',
      '/media-query/one.jpg',
      '/media-query/three.jpg',
      '/media-query/two.jpg',
      '/media-query/untagged.jpg'
    ])
  })

  it('getUserMediaPagination paginates user media with cursors', async () => {
    const query = `
      query UserMediaPage($input: UserMediaInput) {
        getUserMediaPagination(input: $input) {
          userUuid
          mediaConnection {
            edges { cursor node { id mediaUrl } }
            pageInfo { hasNextPage totalItems endCursor }
          }
        }
      }
    `
    const firstPage = await queryAPI({
      app,
      query,
      operationName: 'UserMediaPage',
      variables: { input: { userUuid, first: 2 } }
    })

    expect(firstPage.statusCode).toBe(200)
    expect(firstPage.body.errors).toBeUndefined()
    const page1 = firstPage.body.data.getUserMediaPagination
    expect(page1.userUuid).toBe(userUuid)
    expect(page1.mediaConnection.edges).toHaveLength(2)
    expect(page1.mediaConnection.pageInfo.totalItems).toBe(5)
    expect(page1.mediaConnection.pageInfo.hasNextPage).toBe(true)

    const after = page1.mediaConnection.edges[1].cursor
    const secondPage = await queryAPI({
      app,
      query,
      operationName: 'UserMediaPage',
      variables: { input: { userUuid, first: 2, after } }
    })
    const page2 = secondPage.body.data.getUserMediaPagination
    expect(page2.mediaConnection.edges).toHaveLength(2)
    expect(page2.mediaConnection.pageInfo.hasNextPage).toBe(true)
    expect(page2.mediaConnection.edges[0].node.id).not.toBe(page1.mediaConnection.edges[0].node.id)
  })

  it('climbMediaPagination returns media tagged on a climb', async () => {
    const res = await queryAPI({
      app,
      query: `
        query ClimbMedia($input: ClimbMediaInput) {
          climbMediaPagination(input: $input) {
            climbUuid
            mediaConnection {
              edges { cursor node { id mediaUrl } }
              pageInfo { hasNextPage totalItems }
            }
          }
        }
      `,
      operationName: 'ClimbMedia',
      variables: { input: { climbUuid: climbId, first: 5 } }
    })

    expect(res.statusCode).toBe(200)
    expect(res.body.errors).toBeUndefined()
    const result = res.body.data.climbMediaPagination
    expect(result.climbUuid).toBe(climbId)
    expect(result.mediaConnection.edges).toHaveLength(1)
    expect(result.mediaConnection.edges[0].node.mediaUrl).toBe('/media-query/four.jpg')
    expect(result.mediaConnection.pageInfo.totalItems).toBe(1)
    expect(result.mediaConnection.pageInfo.hasNextPage).toBe(false)
  })

  it('getMediaForFeed groups tagged media by user', async () => {
    const res = await queryAPI({
      app,
      query: `
        query MediaFeed($input: MediaForFeedInput) {
          getMediaForFeed(input: $input) {
            userUuid
            username
            mediaWithTags { id mediaUrl }
          }
        }
      `,
      operationName: 'MediaFeed',
      variables: { input: { maxUsers: 10, maxFiles: 10 } }
    })

    expect(res.statusCode).toBe(200)
    expect(res.body.errors).toBeUndefined()
    const feed = res.body.data.getMediaForFeed
    expect(feed).toHaveLength(1)
    expect(feed[0].userUuid).toBe(userUuid)
    expect(feed[0].username).toBe('mediaqueryuser')
    expect(feed[0].mediaWithTags).toHaveLength(4)
    expect(feed[0].mediaWithTags.map((m: any) => m.mediaUrl)).not.toContain('/media-query/untagged.jpg')
  })

  it('getTagsLeaderboard aggregates tagged media per user', async () => {
    const res = await queryAPI({
      app,
      query: `
        query TagsLeaderboard($limit: Int) {
          getTagsLeaderboard(limit: $limit) {
            allTime {
              totalMediaWithTags
              byUsers { userUuid username total }
            }
          }
        }
      `,
      operationName: 'TagsLeaderboard',
      variables: { limit: 5 }
    })

    expect(res.statusCode).toBe(200)
    expect(res.body.errors).toBeUndefined()
    const allTime = res.body.data.getTagsLeaderboard.allTime
    expect(allTime.totalMediaWithTags).toBe(4)
    expect(allTime.byUsers).toEqual([
      expect.objectContaining({ userUuid, username: 'mediaqueryuser', total: 4 })
    ])
  })

  describe('entity tag targets', () => {
    const query = `
      query TagTargets($input: UserMediaInput) {
        getUserMedia(input: $input) {
          mediaUrl
          entityTags {
            areaName
            area { uuid areaName pathTokens ancestors }
            climb { uuid name pathTokens ancestors parent { areaName } }
          }
        }
      }
    `

    const getTags = async (): Promise<Record<string, any[]>> => {
      const res = await queryAPI({
        app,
        query,
        operationName: 'TagTargets',
        variables: { input: { userUuid, maxFiles: 100 } }
      })
      expect(res.statusCode).toBe(200)
      expect(res.body.errors).toBeUndefined()
      return Object.fromEntries(res.body.data.getUserMedia.map((m: any) => [m.mediaUrl, m.entityTags]))
    }

    it('resolves the tagged area or climb with its path', async () => {
      const tags = await getTags()

      const [areaTag] = tags['/media-query/one.jpg']
      expect(areaTag.climb).toBeNull()
      expect(areaTag.area).toEqual({
        uuid: muuidToString(state.metadata.area_id),
        areaName: 'Media Query State',
        pathTokens: state.pathTokens,
        ancestors: state.ancestors.split(',')
      })

      const [climbTag] = tags['/media-query/four.jpg']
      expect(climbTag.area).toBeNull()
      expect(climbTag.climb).toMatchObject({
        uuid: climbId,
        name: 'Media Query Climb',
        pathTokens: [...state.pathTokens, 'Media Query Crag'],
        parent: { areaName: 'Media Query Crag' }
      })
      expect(climbTag.climb.ancestors).toHaveLength(3)
    })

    it('looks up all tagged areas and climbs in one batch each', async () => {
      const areasSpy = jest.spyOn(areas, 'findAreasByUuids')
      const climbsSpy = jest.spyOn(areas, 'findClimbsWithParentByUuids')

      await getTags()

      expect(areasSpy).toHaveBeenCalledTimes(1)
      expect(climbsSpy).toHaveBeenCalledTimes(1)
      areasSpy.mockRestore()
      climbsSpy.mockRestore()
    })

    it('returns the current name after the area is renamed', async () => {
      await areas.updateArea(user, state.metadata.area_id, { areaName: 'Renamed State' })

      const [areaTag] = (await getTags())['/media-query/one.jpg']

      expect(areaTag.area.areaName).toBe('Renamed State')
      expect(areaTag.area.pathTokens.at(-1)).toBe('Renamed State')
    })

    it('returns null when the climb no longer exists', async () => {
      await getClimbModel().deleteOne({ _id: muuid.from(climbId) })

      const [climbTag] = (await getTags())['/media-query/four.jpg']

      expect(climbTag.climb).toBeNull()
    })
  })
})
