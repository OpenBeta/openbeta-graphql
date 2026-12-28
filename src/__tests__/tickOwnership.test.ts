import { ApolloServer } from '@apollo/server'
import express from 'express'
import muuid from 'uuid-mongodb'
import request from 'supertest'

import { InMemoryDB } from '../utils/inMemoryDB.js'
import { muuidToString } from '../utils/helpers.js'
import { queryAPI, setUpServer } from '../utils/testUtils.js'
import MutableAreaDataSource from '../model/MutableAreaDataSource.js'
import MutableClimbDataSource from '../model/MutableClimbDataSource.js'
import TickDataSource from '../model/TickDataSource.js'
import { TickInput } from '../db/TickTypes.js'

const ADD_TICK = `
  mutation AddTick($input: Tick) {
    addTick(input: $input) {
      _id
      name
      notes
      userId
      climbId
      source
    }
  }
`

const DELETE_TICK = `
  mutation DeleteTick($_id: ID) {
    deleteTick(_id: $_id) { _id removed }
  }
`

const DELETE_ALL_TICKS = `
  mutation DeleteAllTicks($userId: String) {
    deleteAllTicks(userId: $userId) { removed deletedCount }
  }
`

const IMPORT_TICKS = `
  mutation ImportTicks($input: [Tick]) {
    importTicks(input: $input) { _id name userId source }
  }
`

const IMPORT_TICKS_APPEND = `
  mutation ImportTicksAppend($input: [Tick], $append: Boolean) {
    importTicks(input: $input, append: $append) { _id name userId source }
  }
`

const EDIT_TICK = `
  mutation EditTick($input: TickFilter) {
    editTick(input: $input) {
      _id
      name
      notes
      userId
      dateClimbed
      source
    }
  }
`

describe('tick mutation ownership authorization (issue #498)', () => {
  let server: ApolloServer
  let app: express.Application
  let inMemoryDB: InMemoryDB
  let owner: muuid.MUUID
  let ownerUuid: string
  let otherUuid: string
  let areas: MutableAreaDataSource
  let climbs: MutableClimbDataSource
  let ticks: TickDataSource
  let sportClimbId: string
  let baseTick: TickInput

  beforeAll(async () => {
    ({ server, app, inMemoryDB } = await setUpServer())
    owner = muuid.mode('relaxed').v4()
    ownerUuid = muuidToString(owner)
    otherUuid = muuidToString(muuid.v4())
  })

  beforeEach(async () => {
    await inMemoryDB.clear()
    areas = MutableAreaDataSource.getInstance()
    climbs = MutableClimbDataSource.getInstance()
    ticks = TickDataSource.getInstance()

    const usa = await areas.addCountry('usa')
    const state = await areas.addArea(owner, 'Tick Ownership State', usa.metadata.area_id)
    const crag = await areas.addArea(owner, 'Tick Ownership Crag', state.metadata.area_id)
    const [sportId] = await climbs.addOrUpdateClimbs(owner, crag.metadata.area_id, [
      { name: 'Tick Ownership Sport', disciplines: { sport: true }, grade: '5.8' }
    ])
    sportClimbId = sportId

    baseTick = {
      name: 'Owned Tick',
      notes: 'Original notes',
      climbId: sportClimbId,
      userId: ownerUuid,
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

  const buildTickInput = (overrides: Partial<TickInput> = {}): Record<string, unknown> => {
    const input: TickInput = { ...baseTick, ...overrides }
    return { ...input, dateClimbed: input.dateClimbed == null ? null : input.dateClimbed.getTime() }
  }

  const execute = async ({
    query,
    operationName,
    variables,
    callerUuid,
    roles = []
  }: {
    query: string
    operationName: string
    variables: Record<string, unknown>
    callerUuid?: string
    roles?: string[]
  }): Promise<request.Response> => {
    if (callerUuid == null) {
      return await request(app).post('/').send({ query, operationName, variables })
    }
    return await queryAPI({ app, query, operationName, variables, userUuid: callerUuid, roles })
  }

  const tickMutationCalls = (tickId: string): Array<{
    query: string
    operationName: string
    variables: Record<string, unknown>
  }> => [
    { query: ADD_TICK, operationName: 'AddTick', variables: { input: buildTickInput() } },
    { query: DELETE_TICK, operationName: 'DeleteTick', variables: { _id: tickId } },
    { query: DELETE_ALL_TICKS, operationName: 'DeleteAllTicks', variables: { userId: ownerUuid } },
    { query: IMPORT_TICKS, operationName: 'ImportTicks', variables: { input: [buildTickInput({ source: 'MP' })] } },
    {
      query: EDIT_TICK,
      operationName: 'EditTick',
      variables: { input: { _id: tickId, updatedTick: buildTickInput({ name: 'Edited' }) } }
    }
  ]

  it('rejects anonymous callers for all tick mutations', async () => {
    const ownerTick = await ticks.addTick(baseTick)

    for (const call of tickMutationCalls(ownerTick._id.toString())) {
      const res = await execute({ ...call })
      expect(res.statusCode).toBe(401)
      expect(res.body.errors[0].message).toBe('Not Authorised!')
      expect(res.body.errors[0].extensions.code).toBe('FORBIDDEN')
    }

    expect(await ticks.getTickById(ownerTick._id)).not.toBeNull()
  })

  it('rejects non-owner tick mutations without changing owner data', async () => {
    const ownerTick = await ticks.addTick(baseTick)
    const ownerMpTick = await ticks.addTick({ ...baseTick, name: 'Owner MP Tick', source: 'MP' })

    const addRes = await execute({
      query: ADD_TICK,
      operationName: 'AddTick',
      variables: { input: buildTickInput({ userId: ownerUuid, name: 'Injected Tick' }) },
      callerUuid: otherUuid
    })
    expect(addRes.statusCode).toBe(401)

    const deleteRes = await execute({
      query: DELETE_TICK,
      operationName: 'DeleteTick',
      variables: { _id: ownerTick._id.toString() },
      callerUuid: otherUuid
    })
    expect(deleteRes.statusCode).toBe(401)
    expect(await ticks.getTickById(ownerTick._id)).not.toBeNull()

    const editRes = await execute({
      query: EDIT_TICK,
      operationName: 'EditTick',
      variables: {
        input: {
          _id: ownerTick._id.toString(),
          updatedTick: buildTickInput({ name: 'Hacked Tick' })
        }
      },
      callerUuid: otherUuid
    })
    expect(editRes.statusCode).toBe(401)
    expect((await ticks.getTickById(ownerTick._id))?.name).toBe(baseTick.name)

    const deleteAllRes = await execute({
      query: DELETE_ALL_TICKS,
      operationName: 'DeleteAllTicks',
      variables: { userId: ownerUuid },
      callerUuid: otherUuid
    })
    expect(deleteAllRes.statusCode).toBe(401)
    expect(await ticks.getTickById(ownerTick._id)).not.toBeNull()

    const importRes = await execute({
      query: IMPORT_TICKS,
      operationName: 'ImportTicks',
      variables: { input: [buildTickInput({ name: 'Injected MP Tick', source: 'MP' })] },
      callerUuid: otherUuid
    })
    expect(importRes.statusCode).toBe(401)
    expect(await ticks.getTickById(ownerMpTick._id)).not.toBeNull()
    expect(await ticks.tickModel.countDocuments({ userId: ownerUuid })).toBe(2)
  })

  it('rejects spoofing another user in tick payloads and mixed-owner imports', async () => {
    const addRes = await execute({
      query: ADD_TICK,
      operationName: 'AddTick',
      variables: { input: buildTickInput({ userId: otherUuid }) },
      callerUuid: ownerUuid
    })
    expect(addRes.statusCode).toBe(401)
    expect(await ticks.tickModel.countDocuments({ userId: otherUuid })).toBe(0)

    const ownerTick = await ticks.addTick(baseTick)
    const editRes = await execute({
      query: EDIT_TICK,
      operationName: 'EditTick',
      variables: {
        input: {
          _id: ownerTick._id.toString(),
          updatedTick: buildTickInput({ userId: otherUuid, name: 'Ownership Transfer' })
        }
      },
      callerUuid: ownerUuid
    })
    expect(editRes.statusCode).toBe(401)
    const unchanged = await ticks.getTickById(ownerTick._id)
    expect(unchanged?.name).toBe(baseTick.name)
    expect(unchanged?.userId).toBe(ownerUuid)

    const ownerMpTick = await ticks.addTick({ ...baseTick, name: 'Existing MP', source: 'MP' })
    const mixedImport = [
      buildTickInput({ name: 'Owned Import', source: 'MP' }),
      buildTickInput({ name: 'Other Import', source: 'MP', userId: otherUuid })
    ]
    const mixedRes = await execute({
      query: IMPORT_TICKS,
      operationName: 'ImportTicks',
      variables: { input: mixedImport },
      callerUuid: ownerUuid
    })
    expect(mixedRes.statusCode).toBe(401)
    expect(await ticks.getTickById(ownerMpTick._id)).not.toBeNull()
    expect(await ticks.tickModel.countDocuments({ userId: ownerUuid })).toBe(2)
  })

  it('rejects non-owner append imports without changing owner data', async () => {
    const ownerTick = await ticks.addTick(baseTick)
    const ownerMpTick = await ticks.addTick({ ...baseTick, name: 'Owner MP Tick', source: 'MP' })

    const appendRes = await execute({
      query: IMPORT_TICKS_APPEND,
      operationName: 'ImportTicksAppend',
      variables: {
        input: [buildTickInput({ name: 'Injected Append MP Tick', source: 'MP' })],
        append: true
      },
      callerUuid: otherUuid
    })
    expect(appendRes.statusCode).toBe(401)
    expect(await ticks.getTickById(ownerTick._id)).not.toBeNull()
    expect(await ticks.getTickById(ownerMpTick._id)).not.toBeNull()
    expect(await ticks.tickModel.countDocuments({ userId: ownerUuid })).toBe(2)
  })

  it('allows the owner to add, edit, delete, delete-all and import their ticks', async () => {
    const addRes = await execute({
      query: ADD_TICK,
      operationName: 'AddTick',
      variables: { input: buildTickInput() },
      callerUuid: ownerUuid
    })
    expect(addRes.statusCode).toBe(200)
    expect(addRes.body.errors).toBeUndefined()
    const created = addRes.body.data.addTick
    expect(created.name).toBe(baseTick.name)
    expect(created.userId).toBe(ownerUuid)

    const editRes = await execute({
      query: EDIT_TICK,
      operationName: 'EditTick',
      variables: {
        input: {
          _id: created._id,
          updatedTick: buildTickInput({
            name: 'Edited Tick',
            notes: 'Updated notes',
            dateClimbed: new Date('2023-05-10T08:00:00Z')
          })
        }
      },
      callerUuid: ownerUuid
    })
    expect(editRes.statusCode).toBe(200)
    expect(editRes.body.errors).toBeUndefined()
    expect(editRes.body.data.editTick.name).toBe('Edited Tick')
    expect(editRes.body.data.editTick.notes).toBe('Updated notes')
    expect(editRes.body.data.editTick.dateClimbed).toBe(new Date('2023-05-10T12:00:00Z').getTime())

    const deleteRes = await execute({
      query: DELETE_TICK,
      operationName: 'DeleteTick',
      variables: { _id: created._id },
      callerUuid: ownerUuid
    })
    expect(deleteRes.statusCode).toBe(200)
    expect(deleteRes.body.data.deleteTick).toEqual({ _id: created._id, removed: true })

    const secondDelete = await execute({
      query: DELETE_TICK,
      operationName: 'DeleteTick',
      variables: { _id: created._id },
      callerUuid: ownerUuid
    })
    expect(secondDelete.statusCode).toBe(200)
    expect(secondDelete.body.data.deleteTick.removed).toBe(false)

    await ticks.addTick({ ...baseTick, name: 'Delete Me One' })
    await ticks.addTick({ ...baseTick, name: 'Delete Me Two' })
    const deleteAllRes = await execute({
      query: DELETE_ALL_TICKS,
      operationName: 'DeleteAllTicks',
      variables: { userId: ownerUuid },
      callerUuid: ownerUuid
    })
    expect(deleteAllRes.statusCode).toBe(200)
    expect(deleteAllRes.body.data.deleteAllTicks).toEqual({ removed: true, deletedCount: 2 })
    expect(await ticks.tickModel.countDocuments({ userId: ownerUuid })).toBe(0)

    await ticks.addTick({ ...baseTick, name: 'Existing OB Tick', source: 'OB' })
    await ticks.addTick({ ...baseTick, name: 'Old MP Tick', source: 'MP' })
    const importRes = await execute({
      query: IMPORT_TICKS,
      operationName: 'ImportTicks',
      variables: {
        input: [
          buildTickInput({ name: 'Imported MP One', source: 'MP' }),
          buildTickInput({ name: 'Imported MP Two', source: 'MP' })
        ]
      },
      callerUuid: ownerUuid
    })
    expect(importRes.statusCode).toBe(200)
    expect(importRes.body.errors).toBeUndefined()
    expect(importRes.body.data.importTicks).toHaveLength(2)

    const ownedTicks = await ticks.tickModel.find({ userId: ownerUuid }).lean()
    expect(ownedTicks.map(t => t.name).sort()).toEqual(['Existing OB Tick', 'Imported MP One', 'Imported MP Two'])
  })
})
