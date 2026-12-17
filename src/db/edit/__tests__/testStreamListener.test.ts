import { MongoAPIError } from 'mongodb'

import inMemoryDB from '../../../utils/inMemoryDB.js'
import { testStreamListener } from '../streamListener.js'

describe('testStreamListener', () => {
  beforeAll(async () => {
    await inMemoryDB.connect()
  })

  afterAll(async () => {
    await inMemoryDB.close()
  })

  it('ignores errors emitted after the stream is closed', async () => {
    const stream = await testStreamListener()
    await stream.close()

    expect(() => stream.emit('error', new MongoAPIError('ChangeStream is closed'))).not.toThrow()
  })

  it('rethrows errors while the stream is open', async () => {
    const stream = await testStreamListener()

    try {
      expect(() => stream.emit('error', new Error('boom'))).toThrow('boom')
    } finally {
      await stream.close()
    }
  })
})
