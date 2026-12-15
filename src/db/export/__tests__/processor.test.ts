import { jest } from '@jest/globals'
import { processMongoCollection } from '../common/processor.js'

describe('processMongoCollection', () => {
  it('runs preProcess, converts each chunk and passes chunk indexes', async () => {
    const preProcess = jest.fn(async () => {})
    const processChunk = jest.fn(async (_data: any[], _chunkCount: number) => {})
    async function * dataGenerator (): AsyncGenerator<number[]> {
      yield [1, 2]
      yield [3]
    }

    await processMongoCollection({
      preProcess,
      converter: (n: number) => `item-${n}`,
      dataGenerator,
      processChunk
    })

    expect(preProcess).toHaveBeenCalledTimes(1)
    expect(processChunk).toHaveBeenCalledTimes(2)
    expect(processChunk).toHaveBeenNthCalledWith(1, ['item-1', 'item-2'], 0)
    expect(processChunk).toHaveBeenNthCalledWith(2, ['item-3'], 1)
  })

  it('works without preProcess and handles empty generator', async () => {
    const processChunk = jest.fn(async (_data: any[], _chunkCount: number) => {})
    async function * emptyGenerator (): AsyncGenerator<number[]> {}

    await processMongoCollection({
      converter: (n: number) => n,
      dataGenerator: emptyGenerator,
      processChunk
    })

    expect(processChunk).not.toHaveBeenCalled()
  })

  it('propagates errors from processChunk', async () => {
    async function * dataGenerator (): AsyncGenerator<number[]> {
      yield [1]
    }
    const processChunk = jest.fn(async () => { throw new Error('upload failed') })

    await expect(processMongoCollection({
      converter: (n: number) => n,
      dataGenerator,
      processChunk
    })).rejects.toThrow('upload failed')
  })
})
