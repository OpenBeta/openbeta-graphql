import { ApolloServer } from '@apollo/server'
import express from 'express'
import muuid from 'uuid-mongodb'

import { InMemoryDB } from '../utils/inMemoryDB.js'
import { muuidToString } from '../utils/helpers.js'
import { queryAPI, setUpServer } from '../utils/testUtils.js'
import MutableAreaDataSource from '../model/MutableAreaDataSource.js'
import MutableClimbDataSource from '../model/MutableClimbDataSource.js'
import { AreaType } from '../db/AreaTypes.js'

describe('Area hierarchy, ancestry and rollups', () => {
  let server: ApolloServer
  let app: express.Application
  let inMemoryDB: InMemoryDB
  let user: muuid.MUUID
  let userUuid: string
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
    userUuid = muuidToString(user)
  })

  beforeEach(async () => {
    await inMemoryDB.clear()
    areas = MutableAreaDataSource.getInstance()
    climbs = MutableClimbDataSource.getInstance()

    usa = await areas.addCountry('usa')
    state = await areas.addArea(user, 'Hierarchy State', usa.metadata.area_id)
    crag = await areas.addArea(user, 'Hierarchy Crag', state.metadata.area_id)
    emptyLeaf = await areas.addArea(user, 'Hierarchy Empty Crag', state.metadata.area_id)

    climbIds = await climbs.addOrUpdateClimbs(user, crag.metadata.area_id, [
      { name: 'Hierarchy Climb 1', disciplines: { sport: true }, grade: '5.10a' },
      { name: 'Hierarchy Climb 2', disciplines: { sport: true }, grade: '5.10b' }
    ])
  })

  afterAll(async () => {
    await server?.stop()
    await inMemoryDB?.close()
  })

  it('resolves area ancestors as UUIDs matching area metadata/uuid values (issue #352 context)', async () => {
    const query = `
      query AreaAncestry($uuid: ID) {
        area(uuid: $uuid) {
          uuid
          ancestors
          pathTokens
        }
      }
    `
    const res = await queryAPI({ app, query, variables: { uuid: muuidToString(crag.metadata.area_id) } })

    expect(res.statusCode).toBe(200)
    expect(res.body.errors).toBeUndefined()
    const area = res.body.data.area
    expect(area.ancestors).toEqual([
      muuidToString(usa.metadata.area_id),
      muuidToString(state.metadata.area_id),
      muuidToString(crag.metadata.area_id)
    ])
    expect(area.pathTokens).toEqual(['United States of America', 'Hierarchy State', 'Hierarchy Crag'])

    for (const ancestorUuid of area.ancestors) {
      const lookup = await queryAPI({
        app,
        query: `
          query AreaByUuid($uuid: ID) {
            area(uuid: $uuid) { uuid area_name }
          }
        `,
        variables: { uuid: ancestorUuid }
      })
      expect(lookup.statusCode).toBe(200)
      expect(lookup.body.data.area.uuid).toBe(ancestorUuid)
      expect(lookup.body.data.area.area_name).toBeTruthy()
    }
  })

  it('rolls totalClimbs up from leaves to ancestors (issue #489 context)', async () => {
    const query = `
      query AreaTotalClimbs($uuid: ID) {
        area(uuid: $uuid) {
          area_name
          totalClimbs
        }
      }
    `
    const cragRes = await queryAPI({ app, query, variables: { uuid: muuidToString(crag.metadata.area_id) } })
    const stateRes = await queryAPI({ app, query, variables: { uuid: muuidToString(state.metadata.area_id) } })
    const usaRes = await queryAPI({ app, query, variables: { uuid: muuidToString(usa.metadata.area_id) } })

    expect(cragRes.body.data.area.totalClimbs).toBe(2)
    expect(stateRes.body.data.area.totalClimbs).toBe(2)
    expect(usaRes.body.data.area.totalClimbs).toBe(2)

    await climbs.addOrUpdateClimbs(user, crag.metadata.area_id, [
      { name: 'Hierarchy Climb 3', disciplines: { sport: true }, grade: '5.10c' }
    ])
    const updatedStateRes = await queryAPI({ app, query, variables: { uuid: muuidToString(state.metadata.area_id) } })
    expect(updatedStateRes.body.data.area.totalClimbs).toBe(3)
  })

  it('returns empty climbs arrays for empty leaf and non-leaf areas in bulkAreas (guards against PR #469 fake-climb regression)', async () => {
    const query = `
      query BulkAreaClimbs($ancestors: [String!]!) {
        bulkAreas(ancestors: $ancestors) {
          uuid
          area_name
          climbs { id name }
        }
      }
    `
    const ancestors = [muuidToString(usa.metadata.area_id), muuidToString(state.metadata.area_id)]
    const res = await queryAPI({ app, query, variables: { ancestors } })

    expect(res.statusCode).toBe(200)
    expect(res.body.errors).toBeUndefined()
    const returned = res.body.data.bulkAreas
    const stateArea = returned.find((a: any) => a.uuid === muuidToString(state.metadata.area_id))
    const cragArea = returned.find((a: any) => a.uuid === muuidToString(crag.metadata.area_id))
    const emptyArea = returned.find((a: any) => a.uuid === muuidToString(emptyLeaf.metadata.area_id))

    expect(stateArea.climbs).toEqual([])
    expect(emptyArea.climbs).toEqual([])
    expect(cragArea.climbs).toHaveLength(2)
    expect(cragArea.climbs.map((c: any) => c.name).sort()).toEqual(['Hierarchy Climb 1', 'Hierarchy Climb 2'])
  })

  it.skip('returns climb ancestors/pathTokens in bulkAreas like the single climb query — SKIPPED: issue #464 (bulkAreas climbs currently return empty ancestors/pathTokens; PR #469 needs rework)', async () => {
    const query = `
      query BulkAreaClimbAncestry($ancestors: [String!]!) {
        bulkAreas(ancestors: $ancestors) {
          uuid
          climbs { id name ancestors pathTokens }
        }
      }
    `
    const ancestors = [muuidToString(usa.metadata.area_id), muuidToString(state.metadata.area_id)]
    const res = await queryAPI({ app, query, variables: { ancestors } })
    const cragArea = res.body.data.bulkAreas.find((a: any) => a.uuid === muuidToString(crag.metadata.area_id))
    const climb = cragArea.climbs.find((c: any) => c.id === climbIds[0])

    expect(climb.ancestors).toEqual([
      muuidToString(usa.metadata.area_id),
      muuidToString(state.metadata.area_id),
      muuidToString(crag.metadata.area_id)
    ])
    expect(climb.pathTokens).toEqual(['United States of America', 'Hierarchy State', 'Hierarchy Crag'])
  })

  it.skip('enforces unique shortCode within a country — SKIPPED: issue #180 (no shortCode uniqueness enforcement yet)', async () => {
    const first = await areas.addArea(user, 'Short Code Child A', state.metadata.area_id)
    const second = await areas.addArea(user, 'Short Code Child B', state.metadata.area_id)

    await areas.updateArea(user, first.metadata.area_id, { shortCode: 'DUP' })
    await expect(areas.updateArea(user, second.metadata.area_id, { shortCode: 'DUP' })).rejects.toThrow()
  })

  it.skip('sorts area children by leftRightIndex — SKIPPED: issue #294 (children currently return in stored order, not leftRightIndex order)', async () => {
    const first = await areas.addArea(user, 'Sort Child A', state.metadata.area_id)
    const second = await areas.addArea(user, 'Sort Child B', state.metadata.area_id)
    await areas.updateSortingOrder(user, [
      { areaId: muuidToString(first.metadata.area_id), leftRightIndex: 5 },
      { areaId: muuidToString(second.metadata.area_id), leftRightIndex: 1 }
    ])

    const query = `
      query SortedChildren($uuid: ID) {
        area(uuid: $uuid) {
          children { area_name metadata { leftRightIndex } }
        }
      }
    `
    const res = await queryAPI({ app, query, variables: { uuid: muuidToString(state.metadata.area_id) } })
    const children = res.body.data.area.children
    const indexes = children.map((c: any) => c.metadata.leftRightIndex)
    expect(indexes).toEqual([...indexes].sort((a: number, b: number) => a - b))
  })
})
