import { jest } from '@jest/globals'
import { CircuitBreaker, CircuitState, retryWithBackoff } from '../CircuitBreaker.js'

describe('CircuitBreaker', () => {
  let now: number

  beforeEach(() => {
    now = 1000
    jest.spyOn(Date, 'now').mockImplementation(() => now)
  })

  afterEach(() => {
    jest.restoreAllMocks()
    jest.useRealTimers()
  })

  it('starts closed, runs operations and records stats', async () => {
    const breaker = new CircuitBreaker({ failureThreshold: 3, resetTimeout: 1000, monitoringPeriod: 1000 })
    expect(breaker.getState()).toBe(CircuitState.CLOSED)

    const result = await breaker.execute(async () => 'ok')
    expect(result).toBe('ok')
    expect(breaker.getState()).toBe(CircuitState.CLOSED)
    expect(breaker.getStats()).toEqual(expect.objectContaining({
      state: CircuitState.CLOSED,
      failureCount: 0,
      successCount: 1
    }))
  })

  it('opens after reaching failureThreshold and rejects while open', async () => {
    const breaker = new CircuitBreaker({ failureThreshold: 2, resetTimeout: 1000, monitoringPeriod: 1000 })
    const failing = async (): Promise<string> => { throw new Error('boom') }

    await expect(breaker.execute(failing)).rejects.toThrow('boom')
    expect(breaker.getState()).toBe(CircuitState.CLOSED)
    await expect(breaker.execute(failing)).rejects.toThrow('boom')
    expect(breaker.getState()).toBe(CircuitState.OPEN)
    expect(breaker.getStats().failureCount).toBe(2)

    const operation = jest.fn(async () => 'should not run')
    await expect(breaker.execute(operation)).rejects.toThrow('Circuit breaker is OPEN - operation not allowed')
    expect(operation).not.toHaveBeenCalled()
  })

  it('moves to HALF_OPEN after resetTimeout and closes on success', async () => {
    const breaker = new CircuitBreaker({ failureThreshold: 1, resetTimeout: 1000, monitoringPeriod: 1000 })
    await expect(breaker.execute(async () => { throw new Error('fail') })).rejects.toThrow('fail')
    expect(breaker.getState()).toBe(CircuitState.OPEN)

    now += 1000
    await expect(breaker.execute(async () => 'recovered')).resolves.toBe('recovered')
    expect(breaker.getState()).toBe(CircuitState.CLOSED)
    expect(breaker.getStats()).toEqual(expect.objectContaining({
      state: CircuitState.CLOSED,
      failureCount: 0,
      successCount: 1
    }))
  })

  it('re-opens when the HALF_OPEN probe fails', async () => {
    const breaker = new CircuitBreaker({ failureThreshold: 1, resetTimeout: 1000, monitoringPeriod: 1000 })
    await expect(breaker.execute(async () => { throw new Error('fail') })).rejects.toThrow('fail')

    now += 1000
    await expect(breaker.execute(async () => { throw new Error('still broken') })).rejects.toThrow('still broken')
    expect(breaker.getState()).toBe(CircuitState.OPEN)
  })
})

describe('retryWithBackoff', () => {
  afterEach(() => {
    jest.restoreAllMocks()
    jest.useRealTimers()
  })

  it('retries failed attempts with exponential backoff and succeeds', async () => {
    jest.useFakeTimers()
    jest.spyOn(console, 'warn').mockImplementation(() => {})
    const operation = jest.fn<() => Promise<string>>()
      .mockRejectedValueOnce(new Error('transient'))
      .mockResolvedValueOnce('ok')

    const promise = retryWithBackoff(operation, 3, 100, 1000)
    await jest.advanceTimersByTimeAsync(100)

    await expect(promise).resolves.toBe('ok')
    expect(operation).toHaveBeenCalledTimes(2)
  })

  it('throws the last error after retries are exhausted', async () => {
    jest.useFakeTimers()
    jest.spyOn(console, 'warn').mockImplementation(() => {})
    const operation = jest.fn<() => Promise<string>>().mockRejectedValue(new Error('always fails'))

    const promise = retryWithBackoff(operation, 3, 100, 1000)
    const assertion = expect(promise).rejects.toThrow('always fails')
    await jest.advanceTimersByTimeAsync(100)
    await jest.advanceTimersByTimeAsync(200)
    await assertion
    expect(operation).toHaveBeenCalledTimes(3)
  })

  it('succeeds on the first attempt without retrying', async () => {
    const operation = jest.fn(async () => 'done')
    await expect(retryWithBackoff(operation, 3, 100, 1000)).resolves.toBe('done')
    expect(operation).toHaveBeenCalledTimes(1)
  })
})
