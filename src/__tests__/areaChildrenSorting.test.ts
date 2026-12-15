import { ApolloServer } from '@apollo/server'
import express from 'express'
import muuid from 'uuid-mongodb'

import { InMemoryDB } from '../utils/inMemoryDB.js'
import { muuidToString } from '../utils/helpers.js'
import { queryAPI, setUpServer } from '../utils/testUtils.js'
import MutableAreaDataSource from '../model/MutableAreaDataSource.js'

describe('area children ordering (issue #294)', () => {
  let server: ApolloServer
  let app: express.Application
  let inMemoryDB: InMemoryDB
  let user: muuid.MUUID
  let areas: MutableAreaDataSource

  beforeAll(async () => {
    ({ server, app, inMemoryDB } = await setUpServer())
    user = muuid.mode('relaxed').v4()
  })

  beforeEach(async () => {
    await inMemoryDB.clear()
    areas = MutableAreaDataSource.getInstance()
  })

  afterAll(async () => {
    await server?.stop()
    await inMemoryDB?.close()
  })

  it('returns area children sorted by leftRightIndex by default', async () => {
    const usa = await areas.addCountry('usa')
    const first = await areas.addArea(user, 'Child Last', usa.metadata.area_id)
    const second = await areas.addArea(user, 'Child First', usa.metadata.area_id)
    const third = await areas.addArea(user, 'Child Middle', usa.metadata.area_id)

    await areas.updateSortingOrder(user, [
      { areaId: muuidToString(first.metadata.area_id), leftRightIndex: 10 },
      { areaId: muuidToString(second.metadata.area_id), leftRightIndex: 0 },
      { areaId: muuidToString(third.metadata.area_id), leftRightIndex: 5 }
    ])

    const res = await queryAPI({
      app,
      query: `
        query SortedChildren($uuid: ID) {
          area(uuid: $uuid) {
            children {
              uuid
              area_name
              metadata { leftRightIndex }
            }
          }
        }
      `,
      operationName: 'SortedChildren',
      variables: { uuid: muuidToString(usa.metadata.area_id) }
    })

    expect(res.statusCode).toBe(200)
    expect(res.body.errors).toBeUndefined()
    const children = res.body.data.area.children
    expect(children.map((child: any) => child.area_name)).toEqual([
      'Child First',
      'Child Middle',
      'Child Last'
    ])
    expect(children.map((child: any) => child.metadata.leftRightIndex)).toEqual([0, 5, 10])
  })

  it('keeps children query compatible when an area has no children', async () => {
    const usa = await areas.addCountry('usa')
    const state = await areas.addArea(user, 'Leaf Area', usa.metadata.area_id, undefined, undefined, true)

    const res = await queryAPI({
      app,
      query: `
        query Children($uuid: ID) {
          area(uuid: $uuid) { children { uuid } }
        }
      `,
      operationName: 'Children',
      variables: { uuid: muuidToString(state.metadata.area_id) }
    })

    expect(res.statusCode).toBe(200)
    expect(res.body.errors).toBeUndefined()
    expect(res.body.data.area.children).toEqual([])
  })
})
