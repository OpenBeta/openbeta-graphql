import { jest } from '@jest/globals'
import { ErrorMonitor } from '../ErrorMonitor.js'

describe('ErrorMonitor', () => {
  let monitor: ErrorMonitor

  beforeEach(() => {
    monitor = new ErrorMonitor()
    jest.spyOn(console, 'error').mockImplementation(() => {})
    jest.spyOn(console, 'log').mockImplementation(() => {})
  })

  afterEach(() => {
    jest.restoreAllMocks()
  })

  it('starts with empty stats and healthy status', () => {
    expect(monitor.getStats()).toEqual(expect.objectContaining({
      totalErrors: 0,
      recentErrors: []
    }))
    expect(monitor.getStats().errorsByType.size).toBe(0)
    expect(monitor.getHealthStatus()).toBe('healthy')
  })

  it('records errors by type and keeps recent errors', () => {
    monitor.logError(new Error('first'), 'TEST')
    monitor.logError(new Error('second'), 'TEST')
    monitor.logError(new Error('third'), 'OTHER')

    const stats = monitor.getStats()
    expect(stats.totalErrors).toBe(3)
    expect(stats.errorsByType.get('TEST')).toBe(2)
    expect(stats.errorsByType.get('OTHER')).toBe(1)
    expect(stats.recentErrors).toHaveLength(3)
    expect(stats.recentErrors[0]).toEqual(expect.objectContaining({
      error: 'first',
      type: 'TEST'
    }))
    expect(console.error).toHaveBeenCalled()
  })

  it('derives types for GraphQL, network and database errors', () => {
    monitor.logGraphQLError({ message: 'bad query', extensions: { code: 'BAD_USER_INPUT' } }, 'query { x }', { a: 1 })
    monitor.logGraphQLError({ message: 'generic' })
    monitor.logNetworkError(new Error('timeout'), 'https://example.com', 'GET')
    monitor.logDatabaseError(new Error('db down'), 'find')

    const stats = monitor.getStats()
    expect(stats.errorsByType.get('BAD_USER_INPUT')).toBe(1)
    expect(stats.errorsByType.get('GRAPHQL_ERROR')).toBe(1)
    expect(stats.errorsByType.get('NETWORK_ERROR')).toBe(1)
    expect(stats.errorsByType.get('DATABASE_ERROR')).toBe(1)
  })

  it('caps recentErrors at 100 entries', () => {
    for (let i = 0; i < 105; i++) {
      monitor.logError(new Error(`error ${i}`), 'CAP')
    }
    const stats = monitor.getStats()
    expect(stats.totalErrors).toBe(105)
    expect(stats.recentErrors).toHaveLength(100)
    expect(stats.recentErrors[0].error).toBe('error 5')
    expect(stats.recentErrors[99].error).toBe('error 104')
  })

  it('returns copies from getStats', () => {
    monitor.logError(new Error('x'), 'TEST')
    const stats = monitor.getStats()
    stats.errorsByType.set('MUTATED', 1)
    stats.recentErrors.length = 0

    const fresh = monitor.getStats()
    expect(fresh.errorsByType.has('MUTATED')).toBe(false)
    expect(fresh.recentErrors).toHaveLength(1)
  })

  it('resets stats and reports critical health above the per-minute threshold', () => {
    for (let i = 0; i < 10; i++) {
      monitor.logError(new Error(`error ${i}`), 'BURST')
    }
    expect(monitor.getHealthStatus()).toBe('critical')

    monitor.reset()
    expect(monitor.getStats().totalErrors).toBe(0)
    expect(monitor.getHealthStatus()).toBe('healthy')
  })
})
