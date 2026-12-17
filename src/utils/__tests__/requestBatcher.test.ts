import { jest } from '@jest/globals'

import { RequestBatcher } from '../requestBatcher.js'

describe('RequestBatcher', () => {
  it('merges same-tick loadMany calls into one batch with deduplicated keys', async () => {
    const batchLoad = jest.fn(async (keys: string[]) => {
      return new Map(keys.map(key => [key, key.toUpperCase()]))
    })
    const batcher = new RequestBatcher<string, string>(batchLoad)

    const [first, second] = await Promise.all([
      batcher.loadMany(['a', 'b']),
      batcher.loadMany(['b', 'c'])
    ])

    expect(batchLoad).toHaveBeenCalledTimes(1)
    expect(batchLoad.mock.calls[0][0]).toEqual(['a', 'b', 'c'])
    expect(first.get('a')).toBe('A')
    expect(first.get('b')).toBe('B')
    expect(second.get('b')).toBe('B')
    expect(second.get('c')).toBe('C')
  })

  it('resolves empty key lists immediately without calling the batch loader', async () => {
    const batchLoad = jest.fn(async (_keys: string[]) => new Map<string, string>())
    const batcher = new RequestBatcher<string, string>(batchLoad)

    await expect(batcher.loadMany([])).resolves.toEqual(new Map())
    expect(batchLoad).not.toHaveBeenCalled()
  })

  it('rejects all waiters in a batch when the batch loader fails', async () => {
    const error = new Error('batch failed')
    const batchLoad = jest.fn(async (_keys: string[]) => { throw error })
    const batcher = new RequestBatcher<string, string>(batchLoad)

    const first = batcher.loadMany(['a'])
    const second = batcher.loadMany(['b'])

    await expect(first).rejects.toThrow('batch failed')
    await expect(second).rejects.toThrow('batch failed')
    expect(batchLoad).toHaveBeenCalledTimes(1)
  })

  it('starts a new batch for calls made after the previous batch resolved', async () => {
    const batchLoad = jest.fn(async (keys: string[]) => {
      return new Map(keys.map(key => [key, key]))
    })
    const batcher = new RequestBatcher<string, string>(batchLoad)

    await batcher.loadMany(['a'])
    await batcher.loadMany(['b'])

    expect(batchLoad).toHaveBeenCalledTimes(2)
    expect(batchLoad.mock.calls[0][0]).toEqual(['a'])
    expect(batchLoad.mock.calls[1][0]).toEqual(['b'])
  })
})
