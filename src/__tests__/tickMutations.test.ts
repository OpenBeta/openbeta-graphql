import { ApolloServer } from '@apollo/server'
import express from 'express'
import muuid from 'uuid-mongodb'

import { InMemoryDB } from '../utils/inMemoryDB.js'
import { muuidToString } from '../utils/helpers.js'
import { queryAPI, setUpServer } from '../utils/testUtils.js'
import MutableAreaDataSource from '../model/MutableAreaDataSource.js'
import MutableClimbDataSource from '../model/MutableClimbDataSource.js'
import TickDataSource from '../model/TickDataSource.js'
import UserDataSource from '../model/UserDataSource.js'
import { TickInput } from '../db/TickTypes.js'

const ADD_TICK = `
  mutation AddTick($input: Tick) {
    addTick(input: $input) {
      _id
      name
      notes
      climbId
      userId
      style
      attemptType
      dateClimbed
      grade
      source
    }
  }
`

const TICKS_QUERY = `
  query UserTicks($userId: MUUID) {
    userTicks(userId: $userId) {
      _id
      name
      source
      dateClimbed
    }
  }
`

describe('tick GraphQL mutations', () => {
  let server: ApolloServer
  let app: express.Application
  let inMemoryDB: InMemoryDB
  let user: muuid.MUUID
  let userUuid: string
  let areas: MutableAreaDataSource
  let climbs: MutableClimbDataSource
  let ticks: TickDataSource
  let sportClimbId: string
  let boulderClimbId: string
  let baseTick: TickInput

  beforeAll(async () => {
    ({ server, app, inMemoryDB } = await setUpServer())
    user = muuid.mode('relaxed').v4()
    userUuid = muuidToString(user)
  })

  beforeEach(async () => {
    await inMemoryDB.clear()
    areas = MutableAreaDataSource.getInstance()
    climbs = MutableClimbDataSource.getInstance()
    ticks = TickDataSource.getInstance()
    await UserDataSource.getInstance().createOrUpdateUserProfile(user, {
      userUuid,
      username: 'ticktester',
      email: 'ticktester@example.com'
    })

    const usa = await areas.addCountry('usa')
    const state = await areas.addArea(user, 'Tick Mutation State', usa.metadata.area_id)
    const crag = await areas.addArea(user, 'Tick Mutation Crag', state.metadata.area_id)
    const [sportId, boulderId] = await climbs.addOrUpdateClimbs(user, crag.metadata.area_id, [
      { name: 'Tick Sport Climb', disciplines: { sport: true }, grade: '5.8' },
      { name: 'Tick Boulder', disciplines: { bouldering: true }, grade: 'V2' }
    ])
    sportClimbId = sportId
    boulderClimbId = boulderId

    baseTick = {
      name: 'GraphQL Tick',
      notes: 'Initial notes',
      climbId: sportClimbId,
      userId: userUuid,
      style: 'Lead',
      attemptType: 'Onsight',
      dateClimbed: new Date('2022-05-10T08:00:00Z'),
      grade: '5.8',
      source: 'OB'
    }
  })

  afterAll(async () => {
    await server?.stop()
    await inMemoryDB?.close()
  })

  const addTick = async (overrides: Partial<TickInput> = {}): Promise<any> => {
    const baseDate = baseTick.dateClimbed
    const dateClimbed = overrides.dateClimbed === undefined
      ? baseDate instanceof Date ? baseDate.getTime() : null
      : overrides.dateClimbed instanceof Date ? overrides.dateClimbed.getTime() : null

    const res = await queryAPI({
      app,
      query: ADD_TICK,
      operationName: 'AddTick',
      variables: {
        input: { ...baseTick, ...overrides, dateClimbed }
      },
      userUuid,
      roles: []
    })
    expect(res.statusCode).toBe(200)
    expect(res.body.errors).toBeUndefined()
    return res.body.data.addTick
  }

  it('creates and deletes a single tick', async () => {
    const created = await addTick()
    expect(created._id).toBeTruthy()
    expect(created.name).toBe('GraphQL Tick')

    const deleteRes = await queryAPI({
      app,
      query: `
        mutation DeleteTick($_id: ID) {
          deleteTick(_id: $_id) { _id removed }
        }
      `,
      operationName: 'DeleteTick',
      variables: { _id: created._id },
      userUuid
    })
    expect(deleteRes.statusCode).toBe(200)
    expect(deleteRes.body.data.deleteTick).toEqual({ _id: created._id, removed: true })

    const secondDelete = await queryAPI({
      app,
      query: `
        mutation DeleteTick($_id: ID) {
          deleteTick(_id: $_id) { _id removed }
        }
      `,
      operationName: 'DeleteTick',
      variables: { _id: created._id },
      userUuid
    })
    expect(secondDelete.body.data.deleteTick.removed).toBe(false)

    const list = await queryAPI({
      app,
      query: TICKS_QUERY,
      operationName: 'UserTicks',
      variables: { userId: userUuid }
    })
    expect(list.body.data.userTicks).toEqual([])
  })

  it('creates a tick without a date', async () => {
    const created = await addTick({ name: 'Undated Tick', dateClimbed: null })
    expect(created.dateClimbed).toBeNull()

    const list = await queryAPI({
      app,
      query: TICKS_QUERY,
      operationName: 'UserTicks',
      variables: { userId: userUuid }
    })
    expect(list.body.data.userTicks).toHaveLength(1)
    expect(list.body.data.userTicks[0].name).toBe('Undated Tick')
    expect(list.body.data.userTicks[0].dateClimbed).toBeNull()
  })

  it('deletes all ticks for a user with deleteAllTicks', async () => {
    await addTick({ name: 'Tick One' })
    await addTick({ name: 'Tick Two' })

    const res = await queryAPI({
      app,
      query: `
        mutation DeleteAllTicks($userId: String) {
          deleteAllTicks(userId: $userId) { removed deletedCount }
        }
      `,
      operationName: 'DeleteAllTicks',
      variables: { userId: userUuid },
      userUuid
    })
    expect(res.statusCode).toBe(200)
    expect(res.body.data.deleteAllTicks).toEqual({ removed: true, deletedCount: 2 })

    const list = await queryAPI({
      app,
      query: TICKS_QUERY,
      operationName: 'UserTicks',
      variables: { userId: userUuid }
    })
    expect(list.body.data.userTicks).toEqual([])
  })

  it('imports MP ticks, replacing previous MP imports but keeping OB ticks', async () => {
    await ticks.addTick({ ...baseTick, name: 'Existing OB Tick', source: 'OB' })
    await ticks.addTick({ ...baseTick, name: 'Old MP Tick', source: 'MP' })

    const importedTicks = [
      { ...baseTick, name: 'Imported MP One', source: 'MP', dateClimbed: new Date('2021-01-01T12:00:00Z').getTime() },
      { ...baseTick, name: 'Imported MP Two', source: 'MP', dateClimbed: new Date('2021-01-02T12:00:00Z').getTime() }
    ]

    const res = await queryAPI({
      app,
      query: `
        mutation ImportTicks($input: [Tick]) {
          importTicks(input: $input) { _id name source }
        }
      `,
      operationName: 'ImportTicks',
      variables: { input: importedTicks },
      userUuid
    })

    expect(res.statusCode).toBe(200)
    expect(res.body.errors).toBeUndefined()
    expect(res.body.data.importTicks).toHaveLength(2)
    expect(res.body.data.importTicks.map((t: any) => t.name).sort()).toEqual(['Imported MP One', 'Imported MP Two'])

    const list = await queryAPI({
      app,
      query: TICKS_QUERY,
      operationName: 'UserTicks',
      variables: { userId: userUuid }
    })
    const names = list.body.data.userTicks.map((t: any) => t.name).sort()
    expect(names).toEqual(['Existing OB Tick', 'Imported MP One', 'Imported MP Two'])
  })

  const importTicks = async (input: TickInput[], append?: boolean): Promise<any> => {
    return await queryAPI({
      app,
      query: `
        mutation ImportTicks($input: [Tick], $append: Boolean) {
          importTicks(input: $input, append: $append) { _id name source }
        }
      `,
      operationName: 'ImportTicks',
      variables: { input: input.map(t => ({ ...t, dateClimbed: t.dateClimbed == null ? null : t.dateClimbed.getTime() })), append },
      userUuid
    })
  }

  it('replaces MP ticks on the first chunk and appends subsequent chunks with append: true', async () => {
    await ticks.addTick({ ...baseTick, name: 'Existing OB Tick', source: 'OB' })
    await ticks.addTick({ ...baseTick, name: 'Old MP Tick', source: 'MP' })

    const firstChunk = [
      { ...baseTick, name: 'Chunk One MP A', source: 'MP' as const },
      { ...baseTick, name: 'Chunk One MP B', source: 'MP' as const }
    ]
    const secondChunk = [
      { ...baseTick, name: 'Chunk Two MP A', source: 'MP' as const },
      { ...baseTick, name: 'Chunk Two MP B', source: 'MP' as const }
    ]

    const firstRes = await importTicks(firstChunk, false)
    expect(firstRes.statusCode).toBe(200)
    expect(firstRes.body.errors).toBeUndefined()
    expect(firstRes.body.data.importTicks).toHaveLength(2)

    const secondRes = await importTicks(secondChunk, true)
    expect(secondRes.statusCode).toBe(200)
    expect(secondRes.body.errors).toBeUndefined()
    expect(secondRes.body.data.importTicks).toHaveLength(2)

    const list = await queryAPI({
      app,
      query: TICKS_QUERY,
      operationName: 'UserTicks',
      variables: { userId: userUuid }
    })
    const names = list.body.data.userTicks.map((t: any) => t.name).sort()
    expect(names).toEqual([
      'Chunk One MP A',
      'Chunk One MP B',
      'Chunk Two MP A',
      'Chunk Two MP B',
      'Existing OB Tick'
    ])
  })

  it('append: true imports without deleting existing MP ticks', async () => {
    await ticks.addTick({ ...baseTick, name: 'Existing OB Tick', source: 'OB' })
    await ticks.addTick({ ...baseTick, name: 'Existing MP Tick', source: 'MP' })

    const res = await importTicks([
      { ...baseTick, name: 'Appended MP Tick', source: 'MP' as const }
    ], true)
    expect(res.statusCode).toBe(200)
    expect(res.body.errors).toBeUndefined()
    expect(res.body.data.importTicks).toHaveLength(1)

    const list = await queryAPI({
      app,
      query: TICKS_QUERY,
      operationName: 'UserTicks',
      variables: { userId: userUuid }
    })
    const names = list.body.data.userTicks.map((t: any) => t.name).sort()
    expect(names).toEqual(['Appended MP Tick', 'Existing MP Tick', 'Existing OB Tick'])
  })

  it('editTick normalizes dateClimbed to noon UTC and updates fields', async () => {
    const created = await addTick()

    const res = await queryAPI({
      app,
      query: `
        mutation EditTick($input: TickFilter) {
          editTick(input: $input) {
            _id
            name
            notes
            dateClimbed
            grade
            source
          }
        }
      `,
      operationName: 'EditTick',
      variables: {
        input: {
          _id: created._id,
          updatedTick: {
            ...baseTick,
            name: 'Edited Tick',
            notes: 'Edited notes',
            dateClimbed: new Date('2023-05-10T08:00:00Z').getTime(),
            source: 'MP'
          }
        }
      },
      userUuid
    })

    expect(res.statusCode).toBe(200)
    expect(res.body.errors).toBeUndefined()
    const edited = res.body.data.editTick
    expect(edited.name).toBe('Edited Tick')
    expect(edited.notes).toBe('Edited notes')
    expect(edited.source).toBe('MP')
    expect(edited.dateClimbed).toBe(new Date('2023-05-10T12:00:00Z').getTime())
  })

  it('clears dateClimbed when editing a tick with a null date', async () => {
    const created = await addTick()
    expect(created.dateClimbed).toBe(new Date('2022-05-10T08:00:00Z').getTime())

    const res = await queryAPI({
      app,
      query: `
        mutation EditTick($input: TickFilter) {
          editTick(input: $input) {
            _id
            name
            dateClimbed
          }
        }
      `,
      operationName: 'EditTick',
      variables: {
        input: {
          _id: created._id,
          updatedTick: {
            ...baseTick,
            dateClimbed: null
          }
        }
      },
      userUuid
    })

    expect(res.statusCode).toBe(200)
    expect(res.body.errors).toBeUndefined()
    expect(res.body.data.editTick.dateClimbed).toBeNull()

    const list = await queryAPI({
      app,
      query: TICKS_QUERY,
      operationName: 'UserTicks',
      variables: { userId: userUuid }
    })
    expect(list.body.data.userTicks[0].dateClimbed).toBeNull()
  })

  it('rejects a tick whose style is invalid for the climb type', async () => {
    const res = await queryAPI({
      app,
      query: ADD_TICK,
      operationName: 'AddTick',
      variables: {
        input: {
          ...baseTick,
          climbId: boulderClimbId,
          style: 'Lead',
          attemptType: 'Onsight',
          dateClimbed: baseTick.dateClimbed instanceof Date ? baseTick.dateClimbed.getTime() : null
        }
      },
      userUuid
    })

    expect(res.statusCode).toBe(200)
    expect(res.body.errors[0].message).toContain('Invalid style Lead for climb type')
  })
})
