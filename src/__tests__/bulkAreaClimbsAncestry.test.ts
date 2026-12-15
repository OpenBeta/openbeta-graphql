import { ApolloServer } from '@apollo/server'
import express from 'express'
import muuid from 'uuid-mongodb'

import { InMemoryDB } from '../utils/inMemoryDB.js'
import { muuidToString } from '../utils/helpers.js'
import { queryAPI, setUpServer } from '../utils/testUtils.js'
import MutableAreaDataSource from '../model/MutableAreaDataSource.js'
import MutableClimbDataSource from '../model/MutableClimbDataSource.js'
import { AreaType } from '../db/AreaTypes.js'

describe('bulkAreas climb ancestry (issue #464)', () => {
  let server: ApolloServer
  let app: express.Application
  let inMemoryDB: InMemoryDB
  let user: muuid.MUUID
  let areas: MutableAreaDataSource
  let climbs: MutableClimbDataSource
  let usa: AreaType
  let state: AreaType
  let crag: AreaType
  let emptyLeaf: AreaType
  let climbIds: string[]

  beforeAll(async () => {
    ({ server, app, inMemoryDB } = await setUpServer())
    user = muuid.mode('relaxed').v4()
  })

  beforeEach(async () => {
    await inMemoryDB.clear()
    areas = MutableAreaDataSource.getInstance()
    climbs = MutableClimbDataSource.getInstance()
    usa = await areas.addCountry('usa')
    state = await areas.addArea(user, 'Bulk Ancestry State', usa.metadata.area_id)
    crag = await areas.addArea(user, 'Bulk Ancestry Crag', state.metadata.area_id)
    emptyLeaf = await areas.addArea(user, 'Bulk Empty Crag', state.metadata.area_id, undefined, undefined, true)
    climbIds = await climbs.addOrUpdateClimbs(user, crag.metadata.area_id, [
      { name: 'Bulk Climb One', disciplines: { sport: true }, grade: '5.10a' },
      { name: 'Bulk Climb Two', disciplines: { sport: true }, grade: '5.10b' }
    ])
  })

  afterAll(async () => {
    await server?.stop()
    await inMemoryDB?.close()
  })

  it('returns ancestors and pathTokens on climbs from bulkAreas matching the single climb query', async () => {
    const ancestors = [muuidToString(usa.metadata.area_id), muuidToString(state.metadata.area_id)]
    const res = await queryAPI({
      app,
      query: `
        query BulkAreaClimbs($ancestors: [String!]!) {
          bulkAreas(ancestors: $ancestors) {
            uuid
            area_name
            climbs {
              id
              name
              ancestors
              pathTokens
            }
          }
        }
      `,
      operationName: 'BulkAreaClimbs',
      variables: { ancestors }
    })

    expect(res.statusCode).toBe(200)
    expect(res.body.errors).toBeUndefined()
    const returned = res.body.data.bulkAreas
    const cragArea = returned.find((a: any) => a.uuid === muuidToString(crag.metadata.area_id))
    const stateArea = returned.find((a: any) => a.uuid === muuidToString(state.metadata.area_id))
    const emptyArea = returned.find((a: any) => a.uuid === muuidToString(emptyLeaf.metadata.area_id))

    // Empty leaf and non-leaf areas must not get fake climb entries (PR #469 regression guard).
    expect(stateArea.climbs).toEqual([])
    expect(emptyArea.climbs).toEqual([])
    expect(cragArea.climbs).toHaveLength(2)

    const bulkClimb = cragArea.climbs.find((c: any) => c.id === climbIds[0])
    expect(bulkClimb.ancestors).toEqual([
      muuidToString(usa.metadata.area_id),
      muuidToString(state.metadata.area_id),
      muuidToString(crag.metadata.area_id)
    ])
    expect(bulkClimb.pathTokens).toEqual([
      'United States of America',
      'Bulk Ancestry State',
      'Bulk Ancestry Crag'
    ])

    const singleRes = await queryAPI({
      app,
      query: `
        query SingleClimb($uuid: ID) {
          climb(uuid: $uuid) { id name ancestors pathTokens }
        }
      `,
      operationName: 'SingleClimb',
      variables: { uuid: climbIds[0] }
    })
    expect(singleRes.statusCode).toBe(200)
    expect(singleRes.body.errors).toBeUndefined()
    expect(singleRes.body.data.climb).toEqual(expect.objectContaining({
      id: bulkClimb.id,
      name: bulkClimb.name,
      ancestors: bulkClimb.ancestors,
      pathTokens: bulkClimb.pathTokens
    }))
  })

  it('also returns climb ancestry for area queries with populated climbs', async () => {
    const res = await queryAPI({
      app,
      query: `
        query AreaClimbs($uuid: ID) {
          area(uuid: $uuid) {
            climbs { id name ancestors pathTokens }
          }
        }
      `,
      operationName: 'AreaClimbs',
      variables: { uuid: muuidToString(crag.metadata.area_id) }
    })

    expect(res.statusCode).toBe(200)
    expect(res.body.errors).toBeUndefined()
    const climb = res.body.data.area.climbs.find((c: any) => c.id === climbIds[0])
    expect(climb.ancestors).toEqual([
      muuidToString(usa.metadata.area_id),
      muuidToString(state.metadata.area_id),
      muuidToString(crag.metadata.area_id)
    ])
    expect(climb.pathTokens).toEqual([
      'United States of America',
      'Bulk Ancestry State',
      'Bulk Ancestry Crag'
    ])
  })
})
