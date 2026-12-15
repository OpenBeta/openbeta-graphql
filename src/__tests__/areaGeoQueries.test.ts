import { ApolloServer } from '@apollo/server'
import express from 'express'
import muuid from 'uuid-mongodb'

import { InMemoryDB } from '../utils/inMemoryDB.js'
import { muuidToString } from '../utils/helpers.js'
import { queryAPI, setUpServer } from '../utils/testUtils.js'
import MutableAreaDataSource from '../model/MutableAreaDataSource.js'
import MutableClimbDataSource from '../model/MutableClimbDataSource.js'
import { AreaType } from '../db/AreaTypes.js'

describe('area geo and filter GraphQL queries', () => {
  let server: ApolloServer
  let app: express.Application
  let inMemoryDB: InMemoryDB
  let user: muuid.MUUID
  let areas: MutableAreaDataSource
  let usa: AreaType
  let state: AreaType
  let cragA: AreaType
  let cragB: AreaType

  beforeAll(async () => {
    ({ server, app, inMemoryDB } = await setUpServer())
    user = muuid.mode('relaxed').v4()
  })

  beforeEach(async () => {
    await inMemoryDB.clear()
    areas = MutableAreaDataSource.getInstance()
    usa = await areas.addCountry('usa')
    state = await areas.addArea(user, 'Geo State', usa.metadata.area_id)
    cragA = await areas.addArea(user, 'Geo Crag A', state.metadata.area_id, undefined, undefined, true)
    cragB = await areas.addArea(user, 'Geo Crag B', state.metadata.area_id, undefined, undefined, true)
    await areas.updateArea(user, cragA.metadata.area_id, { lat: 44.3, lng: -121.1 })
    await areas.updateArea(user, cragB.metadata.area_id, { lat: 45.5, lng: -122.6 })
    await MutableClimbDataSource.getInstance().addOrUpdateClimbs(user, cragA.metadata.area_id, [
      { name: 'Geo Climb', disciplines: { sport: true }, grade: '5.10a' }
    ])
  })

  afterAll(async () => {
    await server?.stop()
    await inMemoryDB?.close()
  })

  it('cragsNear returns nearby leaf crags grouped by distance', async () => {
    const res = await queryAPI({
      app,
      query: `
        query CragsNear {
          cragsNear(
            placeId: "geo-test"
            lnglat: { lat: 44.3, lng: -121.1 }
            minDistance: 0
            maxDistance: 48000
            includeCrags: true
          ) {
            _id
            placeId
            count
            crags { area_name totalClimbs }
          }
        }
      `,
      operationName: 'CragsNear'
    })

    expect(res.statusCode).toBe(200)
    expect(res.body.errors).toBeUndefined()
    const buckets = res.body.data.cragsNear
    expect(buckets).toHaveLength(1)
    expect(buckets[0].placeId).toBe('geo-test')
    expect(buckets[0].count).toBe(1)
    expect(buckets[0].crags).toHaveLength(1)
    expect(buckets[0].crags[0]).toEqual(expect.objectContaining({
      area_name: 'Geo Crag A',
      totalClimbs: 1
    }))
  })

  it('cragsWithin returns leaf areas inside the bbox at zoom >= 11', async () => {
    const res = await queryAPI({
      app,
      query: `
        query CragsWithin($filter: SearchWithinFilter) {
          cragsWithin(filter: $filter) {
            area_name
            metadata { leaf }
          }
        }
      `,
      operationName: 'CragsWithin',
      variables: { filter: { bbox: [-121.5, 44.0, -120.8, 44.6], zoom: 12 } }
    })

    expect(res.statusCode).toBe(200)
    expect(res.body.errors).toBeUndefined()
    expect(res.body.data.cragsWithin.map((a: any) => a.area_name)).toEqual(['Geo Crag A'])
  })

  it('filters areas by path_tokens and field_compare', async () => {
    const pathRes = await queryAPI({
      app,
      query: `
        query AreasByPath($filter: Filter) {
          areas(filter: $filter) { area_name }
        }
      `,
      operationName: 'AreasByPath',
      variables: {
        filter: {
          path_tokens: {
            tokens: ['United States of America', 'Geo State'],
            exactMatch: true
          }
        }
      }
    })
    expect(pathRes.statusCode).toBe(200)
    expect(pathRes.body.errors).toBeUndefined()
    expect(pathRes.body.data.areas.map((a: any) => a.area_name)).toEqual(['Geo State'])

    const compareRes = await queryAPI({
      app,
      query: `
        query AreasByCompare($filter: Filter) {
          areas(filter: $filter) { area_name totalClimbs }
        }
      `,
      operationName: 'AreasByCompare',
      variables: {
        filter: {
          field_compare: [
            { field: 'totalClimbs', comparison: 'lt', num: 1 }
          ]
        }
      }
    })
    expect(compareRes.statusCode).toBe(200)
    expect(compareRes.body.errors).toBeUndefined()
    expect(compareRes.body.data.areas.map((a: any) => a.area_name)).toEqual(['Geo Crag B'])
  })
})
