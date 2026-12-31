import { ApolloServer } from '@apollo/server'
import express from 'express'
import muuid from 'uuid-mongodb'

import { InMemoryDB } from '../utils/inMemoryDB.js'
import { muuidToString } from '../utils/helpers.js'
import { queryAPI, setUpServer } from '../utils/testUtils.js'
import MutableAreaDataSource from '../model/MutableAreaDataSource.js'
import { AreaType } from '../db/AreaTypes.js'

const AREA_FIELDS = `
  uuid
  area_name
  ancestors
  pathTokens
  gradeContext
  totalClimbs
  metadata {
    leaf
    isDestination
    isBoulder
    leftRightIndex
    lat
    lng
  }
  content {
    description
  }
`

describe('area GraphQL mutations', () => {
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
    state = await areas.addArea(user, 'Area Mutation State', usa.metadata.area_id)
  })

  afterAll(async () => {
    await server?.stop()
    await inMemoryDB?.close()
  })

  const updateArea = async (input: object): Promise<any> => {
    return await queryAPI({
      app,
      query: `
        mutation UpdateArea($input: AreEditableFieldsInput) {
          updateArea(input: $input) { ${AREA_FIELDS} }
        }
      `,
      operationName: 'UpdateArea',
      variables: { input },
      userUuid,
      roles: ['editor']
    })
  }

  it('creates an area with addArea and exposes it via the parent children query', async () => {
    const res = await queryAPI({
      app,
      query: `
        mutation AddArea($input: AreaInput) {
          addArea(input: $input) { ${AREA_FIELDS} }
        }
      `,
      operationName: 'AddArea',
      variables: {
        input: { name: 'Added Via GraphQL', parentUuid: muuidToString(state.metadata.area_id), isLeaf: true }
      },
      userUuid,
      roles: ['editor']
    })

    expect(res.statusCode).toBe(200)
    expect(res.body.errors).toBeUndefined()
    const area = res.body.data.addArea
    expect(area.area_name).toBe('Added Via GraphQL')
    expect(area.metadata.leaf).toBe(true)
    expect(area.pathTokens).toEqual(['United States of America', 'Area Mutation State', 'Added Via GraphQL'])
    expect(area.ancestors).toEqual([
      muuidToString(usa.metadata.area_id),
      muuidToString(state.metadata.area_id),
      area.uuid
    ])

    const parentRes = await queryAPI({
      app,
      query: `
        query ParentChildren($uuid: ID) {
          area(uuid: $uuid) { children { uuid area_name } }
        }
      `,
      variables: { uuid: muuidToString(state.metadata.area_id) }
    })
    expect(parentRes.body.data.area.children).toEqual([
      expect.objectContaining({ uuid: area.uuid, area_name: 'Added Via GraphQL' })
    ])
  })

  describe('addArea coordinates', () => {
    const addArea = async (input: object): Promise<any> => {
      const res = await queryAPI({
        app,
        query: `
          mutation AddArea($input: AreaInput) {
            addArea(input: $input) { uuid metadata { lat lng bbox } }
          }
        `,
        operationName: 'AddArea',
        variables: {
          input: { name: 'Located Area', parentUuid: muuidToString(state.metadata.area_id), ...input }
        },
        userUuid,
        roles: ['editor']
      })

      expect(res.statusCode).toBe(200)
      return res.body
    }

    it('defaults to the coordinates of the parent', async () => {
      await areas.updateArea(user, state.metadata.area_id, { lat: 44.3, lng: -121.1 })

      const { data } = await addArea({})

      expect(data.addArea.metadata).toMatchObject({ lat: 44.3, lng: -121.1 })
    })

    it.each([
      { lat: 44.36, lng: -121.14 },
      { lat: 0, lng: 0 }
    ])('saves coordinates: %j', async (input) => {
      const { data } = await addArea(input)

      expect(data.addArea.metadata).toMatchObject(input)
    })

    it.each([{ isLeaf: true }, { isBoulder: true }])('includes a new crag in the bounds of its parent: %j', async (input) => {
      const { data } = await addArea({ lat: 44.36, lng: -121.14, ...input })

      const { bbox } = data.addArea.metadata
      expect(bbox).toHaveLength(4)
      const parent = await areas.findOneAreaByUUID(state.metadata.area_id)
      expect(Array.from(parent.metadata.bbox ?? [])).toEqual(bbox)
      expect(parent.children).toHaveLength(1)
    })

    it.each([
      { lat: 44.36 },
      { lng: -121.14 },
      { lat: 90.1, lng: -121.14 },
      { lat: 44.36, lng: -180.1 }
    ])('rejects incomplete or out of range coordinates: %j', async (input) => {
      const { errors } = await addArea(input)

      expect(errors[0].extensions.code).toBe('BAD_USER_INPUT')
    })
  })

  it('updates an area with updateArea including coordinates', async () => {
    const res = await queryAPI({
      app,
      query: `
        mutation UpdateArea($input: AreEditableFieldsInput) {
          updateArea(input: $input) { ${AREA_FIELDS} }
        }
      `,
      operationName: 'UpdateArea',
      variables: {
        input: {
          uuid: muuidToString(state.metadata.area_id),
          areaName: 'Renamed State',
          description: 'Updated description',
          lat: 44.5,
          lng: -121.5
        }
      },
      userUuid,
      roles: ['editor']
    })

    expect(res.statusCode).toBe(200)
    expect(res.body.errors).toBeUndefined()
    const area = res.body.data.updateArea
    expect(area.area_name).toBe('Renamed State')
    expect(area.content.description).toBe('Updated description')
    expect(area.metadata.lat).toBeCloseTo(44.5)
    expect(area.metadata.lng).toBeCloseTo(-121.5)
    expect(area.pathTokens).toEqual(['United States of America', 'Renamed State'])
    expect(area.gradeContext).toBe('US')
  })

  describe('updateArea gradeContext', () => {
    const stateUuid = (): string => muuidToString(state.metadata.area_id)

    it('exposes gradeContext as a nullable input and a non-null Area field', async () => {
      const res = await queryAPI({
        app,
        query: `
          query GradeContextSchema {
            input: __type(name: "AreEditableFieldsInput") {
              inputFields { name type { kind name ofType { kind name } } }
            }
            output: __type(name: "Area") {
              fields { name type { kind name ofType { kind name } } }
            }
          }
        `,
        operationName: 'GradeContextSchema'
      })

      expect(res.statusCode).toBe(200)
      expect(res.body.errors).toBeUndefined()
      expect(res.body.data.input.inputFields).toContainEqual({
        name: 'gradeContext',
        type: { kind: 'SCALAR', name: 'String', ofType: null }
      })
      expect(res.body.data.output.fields).toContainEqual({
        name: 'gradeContext',
        type: { kind: 'NON_NULL', name: null, ofType: { kind: 'SCALAR', name: 'String' } }
      })
    })

    it('sets and then updates the grade context', async () => {
      const setRes = await updateArea({ uuid: stateUuid(), gradeContext: 'FR' })

      expect(setRes.statusCode).toBe(200)
      expect(setRes.body.errors).toBeUndefined()
      expect(setRes.body.data.updateArea.gradeContext).toBe('FR')
      expect((await areas.findOneAreaByUUID(state.metadata.area_id))?.gradeContext).toBe('FR')

      const updateRes = await updateArea({ uuid: stateUuid(), gradeContext: 'AU' })

      expect(updateRes.statusCode).toBe(200)
      expect(updateRes.body.errors).toBeUndefined()
      expect(updateRes.body.data.updateArea.gradeContext).toBe('AU')
      expect((await areas.findOneAreaByUUID(state.metadata.area_id))?.gradeContext).toBe('AU')
    })

    it('keeps the existing grade context when gradeContext is omitted or null', async () => {
      await updateArea({ uuid: stateUuid(), gradeContext: 'FR' })

      const omittedRes = await updateArea({ uuid: stateUuid(), areaName: 'Renamed Without Grade Context' })

      expect(omittedRes.statusCode).toBe(200)
      expect(omittedRes.body.errors).toBeUndefined()
      expect(omittedRes.body.data.updateArea.gradeContext).toBe('FR')
      expect((await areas.findOneAreaByUUID(state.metadata.area_id))?.gradeContext).toBe('FR')

      const nullRes = await updateArea({ uuid: stateUuid(), gradeContext: null })

      expect(nullRes.statusCode).toBe(200)
      expect(nullRes.body.errors).toBeUndefined()
      expect(nullRes.body.data.updateArea.gradeContext).toBe('FR')
      expect((await areas.findOneAreaByUUID(state.metadata.area_id))?.gradeContext).toBe('FR')
    })

    it.each(['', 'INVALID', 'us'])(
      'rejects an invalid grade context %j without changing the area',
      async (gradeContext) => {
        const res = await updateArea({ uuid: stateUuid(), gradeContext })

        expect(res.statusCode).toBe(200)
        expect(res.body.errors[0].extensions.code).toBe('BAD_USER_INPUT')
        expect(res.body.errors[0].message).toContain('Invalid grade context')
        expect((await areas.findOneAreaByUUID(state.metadata.area_id))?.gradeContext).toBe('US')
      }
    )
  })

  it('rejects updateArea when latitude is supplied without longitude', async () => {
    const res = await queryAPI({
      app,
      query: `
        mutation UpdateArea($input: AreEditableFieldsInput) {
          updateArea(input: $input) { uuid }
        }
      `,
      operationName: 'UpdateArea',
      variables: {
        input: { uuid: muuidToString(state.metadata.area_id), lat: 44.5 }
      },
      userUuid,
      roles: ['editor']
    })

    expect(res.statusCode).toBe(200)
    expect(res.body.errors[0].message).toBe('Must provide both latitude and longitude')
  })

  it('updates area sorting order with updateAreasSortingOrder', async () => {
    const a1 = await areas.addArea(user, 'Sort GraphQL A', state.metadata.area_id)
    const a2 = await areas.addArea(user, 'Sort GraphQL B', state.metadata.area_id)
    const a1Uuid = muuidToString(a1.metadata.area_id)
    const a2Uuid = muuidToString(a2.metadata.area_id)

    const res = await queryAPI({
      app,
      query: `
        mutation UpdateAreasSortingOrder($input: [AreaSortingInput]) {
          updateAreasSortingOrder(input: $input)
        }
      `,
      operationName: 'UpdateAreasSortingOrder',
      variables: {
        input: [
          { areaId: a1Uuid, leftRightIndex: 10 },
          { areaId: a2Uuid, leftRightIndex: 2 }
        ]
      },
      userUuid,
      roles: ['editor']
    })

    expect(res.statusCode).toBe(200)
    expect(res.body.errors).toBeUndefined()
    expect(res.body.data.updateAreasSortingOrder).toEqual([a1Uuid, a2Uuid])

    const queryRes = await queryAPI({
      app,
      query: `
        query SortIndexes($uuid: ID) {
          area(uuid: $uuid) {
            children { area_name metadata { leftRightIndex } }
          }
        }
      `,
      variables: { uuid: muuidToString(state.metadata.area_id) }
    })
    const children = queryRes.body.data.area.children
    expect(children.find((c: any) => c.area_name === 'Sort GraphQL A').metadata.leftRightIndex).toBe(10)
    expect(children.find((c: any) => c.area_name === 'Sort GraphQL B').metadata.leftRightIndex).toBe(2)
  })

  it('removes an empty leaf area with removeArea', async () => {
    const leaf = await areas.addArea(user, 'Remove GraphQL Leaf', state.metadata.area_id, undefined, undefined, true)

    const res = await queryAPI({
      app,
      query: `
        mutation RemoveArea($input: RemoveAreaInput) {
          removeArea(input: $input) { ${AREA_FIELDS} }
        }
      `,
      operationName: 'RemoveArea',
      variables: { input: { uuid: muuidToString(leaf.metadata.area_id) } },
      userUuid,
      roles: ['editor']
    })

    expect(res.statusCode).toBe(200)
    expect(res.body.errors).toBeUndefined()
    expect(res.body.data.removeArea.area_name).toBe('Remove GraphQL Leaf')

    const listRes = await queryAPI({
      app,
      query: `
        query AreasByName($filter: Filter) {
          areas(filter: $filter) { uuid area_name }
        }
      `,
      variables: { filter: { area_name: { match: 'Remove GraphQL Leaf', exactMatch: true } } }
    })
    expect(listRes.body.data.areas).toEqual([])
  })

  it('rejects duplicate area names within the same parent', async () => {
    await areas.addArea(user, 'Duplicate Name Area', state.metadata.area_id)
    const res = await queryAPI({
      app,
      query: `
        mutation AddArea($input: AreaInput) {
          addArea(input: $input) { uuid }
        }
      `,
      operationName: 'AddArea',
      variables: {
        input: { name: 'Duplicate Name Area', parentUuid: muuidToString(state.metadata.area_id) }
      },
      userUuid,
      roles: ['editor']
    })

    expect(res.statusCode).toBe(200)
    expect(res.body.errors[0].message).toContain('Duplicate Name Area')
  })
})
