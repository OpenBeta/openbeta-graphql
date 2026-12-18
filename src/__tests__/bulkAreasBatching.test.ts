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
import MutableOrganizationDataSource from '../model/MutableOrganizationDataSource.js'
import { AreaType } from '../db/AreaTypes.js'
import { MediaObjectGQLInput } from '../db/MediaObjectTypes.js'
import { OrgType } from '../db/OrganizationTypes.js'

describe('bulkAreas field batching (issue #458)', () => {
  let server: ApolloServer
  let app: express.Application
  let inMemoryDB: InMemoryDB
  let user: muuid.MUUID
  let userUuid: string
  let areas: MutableAreaDataSource
  let climbs: MutableClimbDataSource
  let media: MutableMediaDataSource
  let organizations: MutableOrganizationDataSource
  let usa: AreaType
  let state: AreaType
  let cragA: AreaType
  let cragB: AreaType
  let cragC: AreaType
  let climbIdsA: string[]
  let climbIdsB: string[]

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
    organizations = MutableOrganizationDataSource.getInstance()

    usa = await areas.addCountry('usa')
    state = await areas.addArea(user, 'Batching State', usa.metadata.area_id)
    cragA = await areas.addArea(user, 'Batching Crag A', state.metadata.area_id)
    cragB = await areas.addArea(user, 'Batching Crag B', state.metadata.area_id)
    cragC = await areas.addArea(user, 'Batching Crag C', state.metadata.area_id)

    climbIdsA = await climbs.addOrUpdateClimbs(user, cragA.metadata.area_id, [
      { name: 'Batching Climb A1', disciplines: { sport: true }, grade: '5.9' },
      { name: 'Batching Climb A2', disciplines: { sport: true }, grade: '5.10a' }
    ])
    climbIdsB = await climbs.addOrUpdateClimbs(user, cragB.metadata.area_id, [
      { name: 'Batching Climb B1', disciplines: { sport: true }, grade: '5.7' }
    ])

    const mediaInputs: MediaObjectGQLInput[] = [
      {
        userUuid,
        width: 800,
        height: 600,
        format: 'jpeg',
        size: 1000,
        mediaUrl: '/batching/state.jpg',
        entityTag: { entityType: 1, entityId: muuidToString(state.metadata.area_id) }
      },
      {
        userUuid,
        width: 800,
        height: 600,
        format: 'jpeg',
        size: 1000,
        mediaUrl: '/batching/crag-a.jpg',
        entityTag: { entityType: 1, entityId: muuidToString(cragA.metadata.area_id) }
      }
    ]
    const addedMedia = await media.addMediaObjects(mediaInputs)
    await media.upsertEntityTag({
      mediaId: addedMedia[0]._id,
      entityUuid: cragA.metadata.area_id,
      entityType: 1
    })

    await organizations.addOrganization(user, OrgType.localClimbingOrganization, {
      displayName: 'Batching Org',
      associatedAreaIds: [state.metadata.area_id],
      excludedAreaIds: [cragB.metadata.area_id]
    })
    await organizations.addOrganization(user, OrgType.localClimbingOrganization, {
      displayName: 'Child Crag Org',
      associatedAreaIds: [cragA.metadata.area_id]
    })
  })

  afterEach(() => {
    jest.restoreAllMocks()
  })

  afterAll(async () => {
    await server?.stop()
    await inMemoryDB?.close()
  })

  it('batches climbs, media and organizations lookups instead of querying per area', async () => {
    const ancestors = [muuidToString(usa.metadata.area_id), muuidToString(state.metadata.area_id)]
    const climbsSpy = jest.spyOn(areas, 'findManyClimbsByUuids')
    const mediaBatchSpy = jest.spyOn(media, 'findMediaByAreaIds')
    const mediaSingleSpy = jest.spyOn(media, 'findMediaByAreaId')
    const organizationsSpy = jest.spyOn(organizations, 'findOrganizationsByFilter')

    const res = await queryAPI({
      app,
      query: `
        query BulkAreasBatch($ancestors: [String!]!) {
          bulkAreas(ancestors: $ancestors, limit: 100) {
            uuid
            area_name
            climbs { id name ancestors pathTokens }
            media { id mediaUrl }
            organizations { orgId displayName }
          }
        }
      `,
      operationName: 'BulkAreasBatch',
      variables: { ancestors }
    })

    expect(res.statusCode).toBe(200)
    expect(res.body.errors).toBeUndefined()
    const returned: any[] = res.body.data.bulkAreas
    expect(returned).toHaveLength(4)

    const byName = (name: string): any => returned.find((area: any) => area.area_name === name)

    const stateArea = byName('Batching State')
    const cragAArea = byName('Batching Crag A')
    const cragBArea = byName('Batching Crag B')
    const cragCArea = byName('Batching Crag C')

    // Climbs are only on crags that have them; related data is grouped per area.
    expect(stateArea.climbs).toEqual([])
    expect(cragCArea.climbs).toEqual([])
    expect(cragAArea.climbs.map((c: any) => c.id).sort()).toEqual([...climbIdsA].sort())
    expect(cragBArea.climbs.map((c: any) => c.id)).toEqual(climbIdsB)
    const climbA1 = cragAArea.climbs.find((c: any) => c.name === 'Batching Climb A1')
    expect(climbA1.pathTokens).toEqual([
      'United States of America', 'Batching State', 'Batching Crag A'
    ])

    // Media tagged to state is inherited by state; media on crag A belongs only to crag A.
    // The state photo is also tagged to crag A, so both areas get two unique photos
    // (one photo with multiple matching entity tags must not be duplicated per area).
    expect(stateArea.media.map((m: any) => m.mediaUrl).sort()).toEqual([
      '/batching/crag-a.jpg', '/batching/state.jpg'
    ])
    expect(cragAArea.media.map((m: any) => m.mediaUrl).sort()).toEqual([
      '/batching/crag-a.jpg', '/batching/state.jpg'
    ])
    expect(cragBArea.media).toEqual([])
    expect(cragCArea.media).toEqual([])

    // Organization associated with state is inherited by descendants, except excluded crag B.
    // Organization associated with crag A only appears on crag A (not parent/siblings).
    expect(stateArea.organizations.map((o: any) => o.displayName)).toEqual(['Batching Org'])
    expect(cragAArea.organizations.map((o: any) => o.displayName).sort()).toEqual([
      'Batching Org', 'Child Crag Org'
    ])
    expect(cragBArea.organizations).toEqual([])
    expect(cragCArea.organizations.map((o: any) => o.displayName)).toEqual(['Batching Org'])

    // Each nested field should issue one batched query for all areas in the request.
    expect(climbsSpy).toHaveBeenCalledTimes(1)
    expect(climbsSpy.mock.calls[0][0]).toHaveLength(3)
    expect(mediaBatchSpy).toHaveBeenCalledTimes(1)
    expect(mediaBatchSpy.mock.calls[0][0]).toHaveLength(4)
    expect(mediaSingleSpy).not.toHaveBeenCalled()
    expect(organizationsSpy).toHaveBeenCalledTimes(1)
  })

  it('returns the same nested data for a single area query', async () => {
    const res = await queryAPI({
      app,
      query: `
        query AreaBatching($uuid: ID) {
          area(uuid: $uuid) {
            uuid
            area_name
            climbs { id name }
            media { id mediaUrl }
            organizations { orgId displayName }
          }
        }
      `,
      operationName: 'AreaBatching',
      variables: { uuid: muuidToString(cragA.metadata.area_id) }
    })

    expect(res.statusCode).toBe(200)
    expect(res.body.errors).toBeUndefined()
    const area = res.body.data.area
    expect(area.climbs.map((c: any) => c.id).sort()).toEqual([...climbIdsA].sort())
    expect(area.media.map((m: any) => m.mediaUrl).sort()).toEqual([
      '/batching/crag-a.jpg', '/batching/state.jpg'
    ])
    expect(area.organizations.map((o: any) => o.displayName).sort()).toEqual([
      'Batching Org', 'Child Crag Org'
    ])
  })

  it('keeps lookup counts constant across many areas', async () => {
    for (let i = 0; i < 20; i++) {
      await areas.addArea(user, `Extra Crag ${i}`, state.metadata.area_id)
    }

    const ancestors = [muuidToString(usa.metadata.area_id), muuidToString(state.metadata.area_id)]
    const areasSpy = jest.spyOn(areas, 'findAreasByIds')
    const climbsSpy = jest.spyOn(areas, 'findManyClimbsByUuids')
    const mediaBatchSpy = jest.spyOn(media, 'findMediaByAreaIds')
    const organizationsSpy = jest.spyOn(organizations, 'findOrganizationsByFilter')

    const res = await queryAPI({
      app,
      query: `
        query BulkAreasBatch($ancestors: [String!]!) {
          bulkAreas(ancestors: $ancestors, limit: 100) {
            uuid
            children { uuid }
            climbs { id }
            media { id }
            organizations { orgId }
          }
        }
      `,
      operationName: 'BulkAreasBatch',
      variables: { ancestors }
    })

    expect(res.statusCode).toBe(200)
    expect(res.body.errors).toBeUndefined()
    expect(res.body.data.bulkAreas).toHaveLength(24)
    expect(areasSpy).toHaveBeenCalledTimes(1)
    expect(areasSpy.mock.calls[0][0]).toHaveLength(23)
    expect(climbsSpy).toHaveBeenCalledTimes(1)
    expect(mediaBatchSpy).toHaveBeenCalledTimes(1)
    expect(mediaBatchSpy.mock.calls[0][0]).toHaveLength(24)
    expect(organizationsSpy).toHaveBeenCalledTimes(1)
  })

  it('computes imageByteSum for all areas in one batch', async () => {
    await media.addMediaObjects([{
      userUuid,
      width: 800,
      height: 600,
      format: 'jpeg',
      size: 500,
      mediaUrl: '/batching/climb-b1.jpg',
      entityTag: { entityType: 0, entityId: climbIdsB[0] }
    }])
    const ancestors = [muuidToString(usa.metadata.area_id), muuidToString(state.metadata.area_id)]
    const batchSpy = jest.spyOn(areas, 'computeImageByteSums')

    const res = await queryAPI({
      app,
      query: `
        query BulkAreasBatch($ancestors: [String!]!) {
          bulkAreas(ancestors: $ancestors, limit: 100) {
            area_name
            imageByteSum
          }
        }
      `,
      operationName: 'BulkAreasBatch',
      variables: { ancestors }
    })

    expect(res.statusCode).toBe(200)
    expect(res.body.errors).toBeUndefined()
    const sums = Object.fromEntries(res.body.data.bulkAreas.map((area: any) => [area.area_name, area.imageByteSum]))
    expect(sums).toEqual({
      'Batching State': 2500,
      'Batching Crag A': 2000,
      'Batching Crag B': 500,
      'Batching Crag C': 0
    })
    expect(batchSpy).toHaveBeenCalledTimes(1)
    expect(batchSpy.mock.calls[0][0]).toHaveLength(4)
  })
})
