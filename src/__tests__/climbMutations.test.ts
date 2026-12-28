import { ApolloServer } from '@apollo/server'
import express from 'express'
import muuid from 'uuid-mongodb'

import { InMemoryDB } from '../utils/inMemoryDB.js'
import { muuidToString } from '../utils/helpers.js'
import { queryAPI, setUpServer } from '../utils/testUtils.js'
import { getAreaModel } from '../db/index.js'
import MutableAreaDataSource from '../model/MutableAreaDataSource.js'
import MutableClimbDataSource from '../model/MutableClimbDataSource.js'
import { AreaType } from '../db/AreaTypes.js'

const UPDATE_CLIMBS = `
  mutation UpdateClimbs($input: UpdateClimbsInput) {
    updateClimbs(input: $input) {
      id
      uuid
      name
      grades { yds vscale }
      type { sport bouldering }
      content { description }
    }
  }
`

const UPDATE_CLIMB = `
  mutation UpdateClimb($input: SingleClimbInput!) {
    updateClimb(input: $input) {
      id
      uuid
      name
      grades { yds }
      type { sport }
      content { description }
    }
  }
`

const UPDATE_PITCHES = `
  mutation UpdatePitches($input: SingleClimbInput!) {
    updateClimb(input: $input) {
      content { description }
      pitches {
        id
        parentId
        pitchNumber
        grades { yds french }
        type { sport trad }
        length
        boltsCount
        description
        safety
      }
    }
  }
`

const UPDATE_COORDINATES = `
  mutation UpdateCoordinates($input: SingleClimbInput!) {
    updateClimb(input: $input) {
      metadata { lat lng }
    }
  }
`

const DELETE_CLIMBS = `
  mutation DeleteClimbs($input: DeleteManyClimbsInput) {
    deleteClimbs(input: $input)
  }
`

const CLIMB_QUERY = `
  query ClimbDetails($uuid: ID) {
    climb(uuid: $uuid) {
      id
      uuid
      name
      grades { yds vscale }
      type { sport bouldering }
      content { description }
    }
  }
`

const CLIMB_GRADES_QUERY = `
  query ClimbGrades($uuid: ID) {
    climb(uuid: $uuid) {
      grades {
        yds
        vscale
        french
        font
        uiaa
        ewbank
        brazilianCrux
        saxon
        norwegian
        aid
        ai
        wi
      }
    }
  }
`

describe('climb GraphQL mutations', () => {
  let server: ApolloServer
  let app: express.Application
  let inMemoryDB: InMemoryDB
  let user: muuid.MUUID
  let userUuid: string
  let areas: MutableAreaDataSource
  let climbs: MutableClimbDataSource
  let usa: AreaType
  let crag: AreaType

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
    const state = await areas.addArea(user, 'Climb Mutation State', usa.metadata.area_id)
    crag = await areas.addArea(user, 'Climb Mutation Crag', state.metadata.area_id)
  })

  afterAll(async () => {
    await server?.stop()
    await inMemoryDB?.close()
  })

  const queryClimb = async (climbUuid: string): Promise<any> => {
    const res = await queryAPI({
      app,
      query: CLIMB_QUERY,
      operationName: 'ClimbDetails',
      variables: { uuid: climbUuid }
    })
    expect(res.statusCode).toBe(200)
    expect(res.body.errors).toBeUndefined()
    return res.body.data.climb
  }

  const queryClimbGrades = async (climbUuid: string): Promise<any> => {
    const res = await queryAPI({
      app,
      query: CLIMB_GRADES_QUERY,
      operationName: 'ClimbGrades',
      variables: { uuid: climbUuid }
    })
    expect(res.statusCode).toBe(200)
    expect(res.body.errors).toBeUndefined()
    return res.body.data.climb
  }

  it('creates climbs through updateClimbs and returns the climbs in input order', async () => {
    const res = await queryAPI({
      app,
      query: UPDATE_CLIMBS,
      operationName: 'UpdateClimbs',
      variables: {
        input: {
          parentId: muuidToString(crag.metadata.area_id),
          changes: [
            {
              name: 'Mutation Sport Route',
              disciplines: { sport: true },
              grade: '5.10a',
              description: 'GraphQL beta'
            },
            {
              name: 'Mutation Boulder',
              disciplines: { bouldering: true },
              grade: 'V4'
            }
          ]
        }
      },
      userUuid,
      roles: ['editor']
    })

    expect(res.statusCode).toBe(200)
    expect(res.body.errors).toBeUndefined()
    const createdClimbs = res.body.data.updateClimbs
    expect(createdClimbs).toHaveLength(2)

    const [sportClimb, boulder] = createdClimbs
    expect(sportClimb).toEqual(expect.objectContaining({
      id: sportClimb.uuid,
      name: 'Mutation Sport Route',
      grades: expect.objectContaining({ yds: '5.10a' }),
      type: expect.objectContaining({ sport: true }),
      content: expect.objectContaining({ description: 'GraphQL beta' })
    }))
    expect(boulder).toEqual(expect.objectContaining({
      id: boulder.uuid,
      name: 'Mutation Boulder',
      grades: expect.objectContaining({ vscale: 'V4' }),
      type: expect.objectContaining({ bouldering: true })
    }))

    const queriedSportClimb = await queryClimb(sportClimb.id)
    expect(queriedSportClimb.name).toBe('Mutation Sport Route')
    expect(queriedSportClimb.grades.yds).toBe('5.10a')
    expect(queriedSportClimb.type.sport).toBe(true)
    expect(queriedSportClimb.content.description).toBe('GraphQL beta')

    const queriedBoulder = await queryClimb(boulder.id)
    expect(queriedBoulder.name).toBe('Mutation Boulder')
    expect(queriedBoulder.grades.vscale).toBe('V4')
    expect(queriedBoulder.type.bouldering).toBe(true)
  })

  it('updates existing climbs through updateClimbs and returns them in input order', async () => {
    const [firstId, secondId] = await climbs.addOrUpdateClimbs(user, crag.metadata.area_id, [
      { name: 'First Climb', disciplines: { sport: true }, grade: '5.8' },
      { name: 'Second Climb', disciplines: { sport: true }, grade: '5.9' }
    ])

    const res = await queryAPI({
      app,
      query: UPDATE_CLIMBS,
      operationName: 'UpdateClimbs',
      variables: {
        input: {
          parentId: muuidToString(crag.metadata.area_id),
          changes: [
            {
              id: secondId,
              name: 'Second Renamed',
              disciplines: { sport: true },
              grade: '5.10b',
              description: 'Updated second beta'
            },
            {
              id: firstId,
              description: 'First beta'
            }
          ]
        }
      },
      userUuid,
      roles: ['editor']
    })

    expect(res.statusCode).toBe(200)
    expect(res.body.errors).toBeUndefined()
    expect(res.body.data.updateClimbs).toEqual([
      expect.objectContaining({
        id: secondId,
        uuid: secondId,
        name: 'Second Renamed',
        grades: expect.objectContaining({ yds: '5.10b' }),
        content: expect.objectContaining({ description: 'Updated second beta' })
      }),
      expect.objectContaining({
        id: firstId,
        uuid: firstId,
        name: 'First Climb',
        content: expect.objectContaining({ description: 'First beta' })
      })
    ])
  })

  it('returns Norwegian, Brazilian, Saxon and aid grades through GraphQL', async () => {
    const nor = await areas.addCountry('nor')
    const norCrag = await areas.addArea(user, 'Norway Crag', nor.metadata.area_id)
    const [norSportId, norBoulderId] = await climbs.addOrUpdateClimbs(user, norCrag.metadata.area_id, [
      { name: 'Norway Sport', disciplines: { sport: true }, grade: '7-' },
      { name: 'Norway Boulder', disciplines: { bouldering: true }, grade: '6a' }
    ])
    expect((await queryClimbGrades(norSportId)).grades.norwegian).toBe('7-')
    expect((await queryClimbGrades(norBoulderId)).grades.font).toBe('6a')

    const bra = await areas.addCountry('bra')
    const braCrag = await areas.addArea(user, 'Brazil Crag', bra.metadata.area_id)
    const [braSportId] = await climbs.addOrUpdateClimbs(user, braCrag.metadata.area_id, [
      { name: 'Brazil Sport', disciplines: { sport: true }, grade: 'V' }
    ])
    expect((await queryClimbGrades(braSportId)).grades.brazilianCrux).toBe('V')

    await getAreaModel().updateOne(
      { 'metadata.area_id': crag.metadata.area_id },
      { $set: { gradeContext: 'SX' } }
    )
    const [sxSportId, sxAidId] = await climbs.addOrUpdateClimbs(user, crag.metadata.area_id, [
      { name: 'Saxon Sport', disciplines: { sport: true }, grade: '7a' },
      { name: 'Saxon Aid', disciplines: { aid: true }, grade: 'A1' }
    ])
    expect((await queryClimbGrades(sxSportId)).grades.saxon).toBe('7a')
    expect((await queryClimbGrades(sxAidId)).grades.aid).toBe('A1')
  })

  it('updates a single climb by id without needing the parent area id', async () => {
    const [climbId] = await climbs.addOrUpdateClimbs(user, crag.metadata.area_id, [
      { name: 'Original Climb', disciplines: { sport: true }, grade: '5.9' }
    ])

    const res = await queryAPI({
      app,
      query: UPDATE_CLIMB,
      operationName: 'UpdateClimb',
      variables: {
        input: {
          id: climbId,
          name: 'Renamed Climb',
          disciplines: { sport: true },
          grade: '5.11a',
          description: 'Updated beta'
        }
      },
      userUuid,
      roles: ['editor']
    })

    expect(res.statusCode).toBe(200)
    expect(res.body.errors).toBeUndefined()
    expect(res.body.data.updateClimb).toEqual(expect.objectContaining({
      id: climbId,
      uuid: climbId,
      name: 'Renamed Climb',
      grades: expect.objectContaining({ yds: '5.11a' }),
      content: expect.objectContaining({ description: 'Updated beta' })
    }))

    const queried = await queryClimb(climbId)
    expect(queried.name).toBe('Renamed Climb')
    expect(queried.grades.yds).toBe('5.11a')
  })

  describe('pitches', () => {
    let climbId: string

    const updatePitches = async (input: object): Promise<any> => {
      const res = await queryAPI({
        app,
        query: UPDATE_PITCHES,
        operationName: 'UpdatePitches',
        variables: { input: { id: climbId, ...input } },
        userUuid,
        roles: ['editor']
      })

      expect(res.statusCode).toBe(200)
      expect(res.body.errors).toBeUndefined()
      return res.body.data.updateClimb
    }

    beforeEach(async () => {
      [climbId] = await climbs.addOrUpdateClimbs(user, crag.metadata.area_id, [
        { name: 'Multi-pitch', disciplines: { sport: true }, grade: '5.9', description: 'Original beta' }
      ])
    })

    it('saves every field of a pitch and generates its id', async () => {
      const { content, pitches } = await updatePitches({
        description: 'Updated beta',
        pitches: [{
          pitchNumber: 1,
          grades: { yds: '5.9', french: '5c' },
          disciplines: { sport: true, trad: false },
          length: 30,
          boltsCount: 4,
          description: 'Climb the corner',
          safety: 'PG13'
        }]
      })

      expect(content.description).toBe('Updated beta')
      expect(pitches).toEqual([{
        id: expect.any(String),
        parentId: climbId,
        pitchNumber: 1,
        grades: { yds: '5.9', french: '5c' },
        type: { sport: true, trad: false },
        length: 30,
        boltsCount: 4,
        description: 'Climb the corner',
        safety: 'PG13'
      }])
    })

    it('replaces the list of pitches and keeps the ids that are sent', async () => {
      const { pitches: [first, second] } = await updatePitches({
        pitches: [
          { pitchNumber: 1, description: 'First' },
          { pitchNumber: 2, description: 'Second' }
        ]
      })

      const { pitches: reordered } = await updatePitches({
        pitches: [
          { id: second.id, pitchNumber: 1, description: 'Second' },
          { id: first.id, pitchNumber: 2, description: 'First' }
        ]
      })
      expect(reordered.map(({ id, pitchNumber }) => ({ id, pitchNumber }))).toEqual([
        { id: second.id, pitchNumber: 1 },
        { id: first.id, pitchNumber: 2 }
      ])

      const { pitches: remaining } = await updatePitches({
        pitches: [{ id: second.id, pitchNumber: 1, description: 'Second' }]
      })
      expect(remaining.map(({ id }) => id)).toEqual([second.id])

      const { pitches: cleared } = await updatePitches({ pitches: [] })
      expect(cleared).toEqual([])
    })

    it('keeps the fields of an existing pitch that are left out and clears the ones that are null', async () => {
      const { pitches: [pitch] } = await updatePitches({
        pitches: [{
          pitchNumber: 1,
          grades: { yds: '5.9', french: '5c' },
          disciplines: { sport: true, trad: false },
          length: 30,
          boltsCount: 4,
          description: 'Climb the corner',
          safety: 'PG13'
        }]
      })

      const { pitches } = await updatePitches({
        pitches: [{ id: pitch.id, pitchNumber: 1, length: null, description: null, safety: null }]
      })

      expect(pitches).toEqual([{ ...pitch, length: null, description: '', safety: null }])
    })

    it('keeps the safety of an existing pitch when it is left out', async () => {
      const { pitches: [pitch] } = await updatePitches({
        pitches: [{ pitchNumber: 1, description: 'First', safety: 'PG13' }]
      })

      const { pitches } = await updatePitches({
        pitches: [{ id: pitch.id, pitchNumber: 1, description: 'Updated' }]
      })

      expect(pitches).toEqual([{ ...pitch, description: 'Updated', safety: 'PG13' }])
    })

    it('keeps the pitches when they are not part of the update', async () => {
      const { pitches } = await updatePitches({ pitches: [{ pitchNumber: 1, description: 'First' }] })

      const updated = await updatePitches({ description: 'Updated beta' })

      expect(updated.pitches).toEqual(pitches)
    })

    it('sanitizes pitch descriptions', async () => {
      const { pitches } = await updatePitches({
        pitches: [{ pitchNumber: 1, description: '<script>alert(1)</script><b>Slab</b>' }]
      })

      expect(pitches[0].description).toBe('<b>Slab</b>')
    })
  })

  describe('coordinates', () => {
    let climbId: string

    const updateCoordinates = async (input: object): Promise<any> => {
      const res = await queryAPI({
        app,
        query: UPDATE_COORDINATES,
        operationName: 'UpdateCoordinates',
        variables: { input: { id: climbId, ...input } },
        userUuid,
        roles: ['editor']
      })

      expect(res.statusCode).toBe(200)
      return res.body
    }

    beforeEach(async () => {
      await areas.updateArea(user, crag.metadata.area_id, { lat: 44.3, lng: -121.1 })
      const [id] = await climbs.addOrUpdateClimbs(user, crag.metadata.area_id, [
        { name: 'Located Climb', disciplines: { sport: true }, grade: '5.9' }
      ])
      climbId = id
    })

    it('defaults to the coordinates of the area', async () => {
      const { data } = await updateCoordinates({ name: 'Renamed Climb' })

      expect(data.updateClimb.metadata).toEqual({ lat: 44.3, lng: -121.1 })
    })

    it('saves coordinates and keeps them when they are not part of a later update', async () => {
      const { data } = await updateCoordinates({ lat: 44.36, lng: -121.14 })
      expect(data.updateClimb.metadata).toEqual({ lat: 44.36, lng: -121.14 })

      const { data: later } = await updateCoordinates({ description: 'Updated beta' })
      expect(later.updateClimb.metadata).toEqual({ lat: 44.36, lng: -121.14 })
    })

    it('saves coordinates of zero', async () => {
      const { data } = await updateCoordinates({ lat: 0, lng: 0 })

      expect(data.updateClimb.metadata).toEqual({ lat: 0, lng: 0 })
    })

    it.each([
      { lat: 44.36 },
      { lng: -121.14 },
      { lat: 90.1, lng: -121.14 },
      { lat: 44.36, lng: -180.1 }
    ])('rejects incomplete or out of range coordinates: %j', async (input) => {
      const { errors } = await updateCoordinates(input)

      expect(errors[0].extensions.code).toBe('BAD_USER_INPUT')
    })
  })

  it('returns a BAD_USER_INPUT error when updateClimb cannot find the climb', async () => {
    const missingId = muuidToString(muuid.v4())
    const res = await queryAPI({
      app,
      query: UPDATE_CLIMB,
      operationName: 'UpdateClimb',
      variables: { input: { id: missingId, name: 'Missing' } },
      userUuid,
      roles: ['editor']
    })

    expect(res.statusCode).toBe(200)
    expect(res.body.errors[0].message).toContain('not found')
    expect(res.body.errors[0].extensions.code).toBe('BAD_USER_INPUT')
  })

  it('soft-deletes climbs with deleteClimbs and removes them from the parent area', async () => {
    const [firstId, secondId] = await climbs.addOrUpdateClimbs(user, crag.metadata.area_id, [
      { name: 'Delete Me', disciplines: { sport: true }, grade: '5.8' },
      { name: 'Keep Me', disciplines: { sport: true }, grade: '5.9' }
    ])

    const res = await queryAPI({
      app,
      query: DELETE_CLIMBS,
      operationName: 'DeleteClimbs',
      variables: {
        input: {
          parentId: muuidToString(crag.metadata.area_id),
          idList: [firstId]
        }
      },
      userUuid,
      roles: ['editor']
    })

    expect(res.statusCode).toBe(200)
    expect(res.body.errors).toBeUndefined()
    expect(res.body.data.deleteClimbs).toBe(1)

    const areaRes = await queryAPI({
      app,
      query: `
        query AreaClimbs($uuid: ID) {
          area(uuid: $uuid) {
            totalClimbs
            climbs { id name }
          }
        }
      `,
      variables: { uuid: muuidToString(crag.metadata.area_id) }
    })
    expect(areaRes.statusCode).toBe(200)
    expect(areaRes.body.data.area.totalClimbs).toBe(1)
    expect(areaRes.body.data.area.climbs).toEqual([
      expect.objectContaining({ id: secondId, name: 'Keep Me' })
    ])
  })
})
