import { ApolloServer } from '@apollo/server'
import express from 'express'
import muuid from 'uuid-mongodb'

import { InMemoryDB } from '../utils/inMemoryDB.js'
import { muuidToString } from '../utils/helpers.js'
import { queryAPI, setUpServer } from '../utils/testUtils.js'
import MutableAreaDataSource from '../model/MutableAreaDataSource.js'
import MutableClimbDataSource from '../model/MutableClimbDataSource.js'
import { AreaType } from '../db/AreaTypes.js'

describe('area GraphQL queries', () => {
  let server: ApolloServer
  let app: express.Application
  let inMemoryDB: InMemoryDB
  let user: muuid.MUUID
  let areas: MutableAreaDataSource
  let usa: AreaType
  let alpha: AreaType
  let beta: AreaType

  beforeAll(async () => {
    ({ server, app, inMemoryDB } = await setUpServer())
    user = muuid.mode('relaxed').v4()
  })

  beforeEach(async () => {
    await inMemoryDB.clear()
    areas = MutableAreaDataSource.getInstance()
    usa = await areas.addCountry('usa')
    alpha = await areas.addArea(user, 'Alpha Crag', usa.metadata.area_id, undefined, undefined, true)
    beta = await areas.addArea(user, 'Beta Crag', usa.metadata.area_id, undefined, undefined, true)
    await MutableClimbDataSource.getInstance().addOrUpdateClimbs(user, alpha.metadata.area_id, [
      { name: 'Alpha Route', disciplines: { sport: true }, grade: '5.9' }
    ])
  })

  afterAll(async () => {
    await server?.stop()
    await inMemoryDB?.close()
  })

  it('returns countries', async () => {
    const res = await queryAPI({
      app,
      query: `
        query Countries {
          countries { uuid area_name shortCode metadata { leaf } }
        }
      `,
      operationName: 'Countries'
    })

    expect(res.statusCode).toBe(200)
    expect(res.body.errors).toBeUndefined()
    expect(res.body.data.countries).toEqual([
      expect.objectContaining({
        uuid: muuidToString(usa.metadata.area_id),
        area_name: 'United States of America',
        shortCode: 'USA'
      })
    ])
  })

  it('returns global stats', async () => {
    const res = await queryAPI({
      app,
      query: `query Stats { stats { totalClimbs totalCrags } }`,
      operationName: 'Stats'
    })

    expect(res.statusCode).toBe(200)
    expect(res.body.errors).toBeUndefined()
    expect(res.body.data.stats).toEqual({ totalClimbs: 1, totalCrags: 2 })
  })

  it('filters areas by exact name, leaf status and sorts results', async () => {
    const exactRes = await queryAPI({
      app,
      query: `
        query Areas($filter: Filter) {
          areas(filter: $filter) { area_name }
        }
      `,
      operationName: 'Areas',
      variables: { filter: { area_name: { match: 'Alpha Crag', exactMatch: true } } }
    })
    expect(exactRes.body.data.areas.map((a: any) => a.area_name)).toEqual(['Alpha Crag'])

    const leafRes = await queryAPI({
      app,
      query: `
        query SortedLeafAreas($filter: Filter) {
          areas(filter: $filter, sort: { area_name: 1 }) { area_name metadata { leaf } }
        }
      `,
      operationName: 'SortedLeafAreas',
      variables: { filter: { leaf_status: { isLeaf: true } } }
    })
    expect(leafRes.body.data.areas.map((a: any) => a.area_name)).toEqual(['Alpha Crag', 'Beta Crag'])
    expect(leafRes.body.data.areas.every((a: any) => a.metadata.leaf)).toBe(true)

    const matchRes = await queryAPI({
      app,
      query: `
        query Areas($filter: Filter) {
          areas(filter: $filter) { area_name }
        }
      `,
      operationName: 'Areas',
      variables: { filter: { area_name: { match: 'crag' } } }
    })
    expect(matchRes.body.data.areas.map((a: any) => a.area_name).sort()).toEqual(['Alpha Crag', 'Beta Crag'])
  })

  it('rejects bulkAreas with fewer than two ancestors', async () => {
    const res = await queryAPI({
      app,
      query: `
        query BulkAreas($ancestors: [String!]!) {
          bulkAreas(ancestors: $ancestors) { area_name }
        }
      `,
      operationName: 'BulkAreas',
      variables: { ancestors: [muuidToString(usa.metadata.area_id)] }
    })

    expect(res.statusCode).toBe(200)
    expect(res.body.errors[0].message).toBe('Must provide at least 2 ancestors.')
    expect(res.body.errors[0].extensions.code).toBe('BAD_USER_INPUT')
  })

  it('returns an error for a missing area', async () => {
    const missingUuid = muuidToString(muuid.v4())
    const res = await queryAPI({
      app,
      query: `
        query Area($uuid: ID) {
          area(uuid: $uuid) { area_name }
        }
      `,
      operationName: 'Area',
      variables: { uuid: missingUuid }
    })

    expect(res.statusCode).toBe(200)
    expect(res.body.errors[0].message).toContain('not found')
  })
})
