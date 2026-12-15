import { geometry } from '@turf/helpers'

import { createRoot, extractMpId, makeDBArea } from '../AreaTransformer.js'
import { Tree, createRootNode } from '../AreaTree.js'

describe('AreaTransformer', () => {
  it('extracts Mountain Project area ids from urls', () => {
    expect(extractMpId('https://www.mountainproject.com/area/117795688/smith-rock')).toBe('117795688')
    expect(extractMpId('/area/123/abc')).toBe('123')
    expect(extractMpId('/climb/123/not-an-area')).toBeUndefined()
  })

  it('converts a country root node into a DB area', () => {
    const rootNode = createRootNode('USA', 'United States of America')
    const doc = makeDBArea(rootNode)

    expect(doc._id).toBe(rootNode._id)
    expect(doc.uuid).toBe(rootNode.uuid)
    expect(doc.area_name).toBe('United States of America')
    expect(doc.shortCode).toBe('')
    expect(doc.metadata.leaf).toBe(false)
    expect(doc.metadata.area_id).toBe(rootNode.uuid)
    expect(doc.metadata.lnglat).toEqual(geometry('Point', [0, 0]))
    expect(doc.ancestors).toBe(rootNode.uuid.toUUID().toString())
    expect(doc.pathTokens).toEqual(['United States of America'])
    expect(doc.totalClimbs).toBe(0)
    expect(doc.content).toEqual({ description: '', areaLocation: '' })
  })

  it('converts a leaf node with JSON data into a DB area', () => {
    const rootNode = createRootNode('USA', 'United States of America')
    const tree = new Tree(rootNode)
    const path = 'Oregon|Central Oregon|Smith Rock|Roca Rhodales'
    const jsonLine = {
      area_name: 'Roca Rhodales',
      url: '/area/117795688/roca-rhodales',
      lnglat: [-121.1, 44.3],
      description: ['First paragraph', 'Second paragraph'],
      areaLocation: ['Park here']
    }
    tree.insertMany(path, jsonLine)
    const leaf = tree.atPath(path)
    if (leaf == null) throw new Error('leaf node missing')

    const doc = makeDBArea(leaf)
    expect(doc.area_name).toBe('Roca Rhodales')
    expect(doc.metadata.leaf).toBe(true)
    expect(doc.metadata.lnglat).toEqual(geometry('Point', [-121.1, 44.3]))
    expect(doc.metadata.ext_id).toBe('117795688')
    expect(doc.pathTokens).toEqual([
      'United States of America', 'Oregon', 'Central Oregon', 'Smith Rock', 'Roca Rhodales'
    ])
    expect(doc.ancestors.split(',')).toHaveLength(5)
    expect(doc.ancestors.startsWith(rootNode.uuid.toUUID().toString())).toBe(true)
    expect(doc.content.description).toBe('First paragraph\n\nSecond paragraph')
    expect(doc.content.areaLocation).toBe('Park here')
  })

  it('handles missing optional JSON content for leaf nodes', () => {
    const rootNode = createRootNode('USA', 'United States of America')
    const tree = new Tree(rootNode)
    const path = 'Oregon|Crag Without Description'
    tree.insertMany(path, {
      area_name: 'Crag Without Description',
      url: '/area/1/crag',
      lnglat: [-121, 44]
    })
    const leaf = tree.atPath(path)
    if (leaf == null) throw new Error('leaf node missing')
    const doc = makeDBArea(leaf)
    expect(doc.content.description).toBe('')
    expect(doc.content.areaLocation).toBe('')
  })

  it('rejects invalid ISO country codes in createRoot', async () => {
    await expect(createRoot('ZZZ')).rejects.toThrow('ISO code must be alpha 2 or 3')
  })
})
