import { jest } from '@jest/globals'
import muuid from 'uuid-mongodb'

import { leafReducer, nodesReducer, StatsSummary } from '../jobs/TreeUpdaters/updateAllAreas.js'
import { AreaType, AggregateType, OperationType } from '../../AreaTypes.js'

const emptyAggregate = (): AggregateType => ({
  byGrade: [],
  byDiscipline: {},
  byGradeBand: {
    unknown: 0,
    beginner: 0,
    intermediate: 0,
    advanced: 0,
    expert: 0
  }
})

const makeSummary = (overrides: Partial<StatsSummary> = {}): StatsSummary => ({
  density: 1,
  totalClimbs: 2,
  bbox: [-121.2, 44.2, -121.0, 44.4],
  lnglat: { type: 'Point', coordinates: [-121.1, 44.3] },
  aggregate: {
    byGrade: [{ label: '5.10a', count: 2 }],
    byDiscipline: {},
    byGradeBand: { unknown: 0, beginner: 0, intermediate: 2, advanced: 0, expert: 0 }
  },
  ...overrides
})

const makeParent = (): any => ({
  metadata: {},
  aggregate: emptyAggregate(),
  totalClimbs: 0,
  density: 0,
  save: jest.fn(async () => {}),
  toObject () { return this }
})

describe('updateAllAreas reducers', () => {
  it('leafReducer maps leaf area fields into a StatsSummary', () => {
    const aggregate = emptyAggregate()
    const doc = {
      totalClimbs: 5,
      density: 2.5,
      aggregate,
      metadata: {
        bbox: [-122, 44, -121, 45],
        lnglat: { type: 'Point', coordinates: [-121.5, 44.5] },
        polygon: { type: 'Polygon', coordinates: [] }
      }
    } as unknown as AreaType

    expect(leafReducer(doc)).toEqual({
      totalClimbs: 5,
      density: 2.5,
      aggregate,
      bbox: [-122, 44, -121, 45],
      lnglat: { type: 'Point', coordinates: [-121.5, 44.5] },
      polygon: { type: 'Polygon', coordinates: [] }
    })
  })

  it('leafReducer defaults aggregate when missing', () => {
    const doc = {
      totalClimbs: 0,
      density: 0,
      metadata: {}
    } as unknown as AreaType
    const summary = leafReducer(doc)
    expect(summary.aggregate).toEqual(emptyAggregate())
  })

  it('nodesReducer sums children, merges aggregates and saves the parent', async () => {
    const parent = makeParent()
    const childA = makeSummary({ totalClimbs: 2 })
    const childB = makeSummary({
      totalClimbs: 3,
      aggregate: {
        byGrade: [{ label: '5.10a', count: 1 }, { label: '5.11a', count: 2 }],
        byDiscipline: {},
        byGradeBand: { unknown: 0, beginner: 0, intermediate: 0, advanced: 3, expert: 0 }
      }
    })

    const result = await nodesReducer([childA, childB], parent)

    expect(result.totalClimbs).toBe(5)
    expect(result.aggregate.byGrade).toEqual(expect.arrayContaining([
      expect.objectContaining({ label: '5.10a', count: 3 }),
      expect.objectContaining({ label: '5.11a', count: 2 })
    ]))
    expect(result.aggregate.byGradeBand).toEqual({
      unknown: 0,
      beginner: 0,
      intermediate: 2,
      advanced: 3,
      expert: 0
    })
    expect(parent.totalClimbs).toBe(5)
    expect(parent.metadata.bbox).toEqual([-121.2, 44.2, -121.0, 44.4])
    expect(parent.metadata.polygon).toBeDefined()
    expect(parent.save).toHaveBeenCalledTimes(1)
    expect(parent.save).toHaveBeenCalledWith()
  })

  it('nodesReducer handles an empty children list', async () => {
    const parent = makeParent()
    parent.metadata = { bbox: [-1, -1, 1, 1] }
    parent.metadata.polygon = { type: 'Polygon' }

    const result = await nodesReducer([], parent)

    expect(result.totalClimbs).toBe(0)
    expect(result.density).toBe(0)
    expect(parent.totalClimbs).toBe(0)
    expect(parent.density).toBe(0)
    expect(parent.aggregate).toEqual(emptyAggregate())
    expect(parent.metadata.bbox).toEqual([-1, -1, 1, 1])
    expect(parent.metadata.polygon).toEqual({ type: 'Polygon' })
    expect(parent.save).toHaveBeenCalled()
  })

  it('nodesReducer applies change metadata and saves in the provided session', async () => {
    const parent = makeParent()
    const session = { id: 'session' } as any
    const user = muuid.v4()
    const changeRecord = {
      user,
      historyId: 'history-id' as any,
      operation: OperationType.updateArea,
      seq: 0
    }

    await nodesReducer([makeSummary()], parent, { session, changeRecord })

    expect(parent._change).toBe(changeRecord)
    expect(parent.updatedBy).toBe(user)
    expect(parent.save).toHaveBeenCalledWith({ session })
  })
})
