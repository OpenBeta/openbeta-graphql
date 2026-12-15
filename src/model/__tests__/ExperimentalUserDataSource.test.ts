import { ClientSession } from 'mongoose'

import inMemoryDB from '../../utils/inMemoryDB.js'
import ExperimentalUserDataSource from '../ExperimentalUserDataSource.js'
import { getExperimentalUserModel } from '../../db/index.js'

describe('ExperimentalUserDataSource', () => {
  let ds: ExperimentalUserDataSource
  let session: ClientSession

  beforeAll(async () => {
    await inMemoryDB.connect()
    ds = ExperimentalUserDataSource.getInstance()
  })

  beforeEach(async () => {
    await inMemoryDB.clear()
    session = await getExperimentalUserModel().startSession()
  })

  afterEach(async () => {
    await session.endSession()
  })

  afterAll(async () => {
    await inMemoryDB.close()
  })

  it('returns null when both displayName and url are empty', async () => {
    expect(await ds.updateUser(session, '', '')).toBeNull()
    expect(await ds.updateUser(session, '   ', '   ')).toBeNull()
  })

  it('creates a user with a random uuid when only displayName is supplied', async () => {
    const uuid = await ds.updateUser(session, '  Jane Climber  ', '')
    expect(uuid).not.toBeNull()
    const doc = await ds.experimentUserModel.findOne({ _id: uuid }).lean()
    expect(doc?.displayName).toBe('Jane Climber')
    expect(doc?.url).toBe('')
  })

  it('derives a deterministic uuid from url and defaults displayName', async () => {
    const url = 'https://example.com/author'
    const first = await ds.updateUser(session, '', url)
    const second = await ds.updateUser(session, '', url)

    expect(first).not.toBeNull()
    expect(second?.toUUID().toString()).toBe(first?.toUUID().toString())

    const doc = await ds.experimentUserModel.findOne({ _id: first }).lean()
    expect(doc?.url).toBe(url)
    expect(doc?.displayName).toBe(`u_${first?.toUUID().toString()}`)
  })

  it('truncates displayName to 50 characters and updates an existing url identity', async () => {
    const url = 'https://example.com/long-author'
    const longName = 'x'.repeat(60)
    const first = await ds.updateUser(session, longName, url)
    let doc = await ds.experimentUserModel.findOne({ _id: first }).lean()
    expect(doc?.displayName).toHaveLength(50)

    const second = await ds.updateUser(session, 'Short Name', url)
    expect(second?.toUUID().toString()).toBe(first?.toUUID().toString())
    doc = await ds.experimentUserModel.findOne({ _id: second }).lean()
    expect(doc?.displayName).toBe('Short Name')
  })
})
