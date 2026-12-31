import fs from 'node:fs'
import path from 'node:path'

import type { AreaType } from '../../AreaTypes.js'

export const AREA_SYNONYMS_FILE = path.resolve(process.cwd(), 'src/data/area-synonyms.txt')

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export interface AreaAliasIndex {
  byUuid: Map<string, string[]>
  byName: Map<string, string[]>
}

const normalizeName = (value: string): string => value.trim().toLowerCase()

const uniqueValues = (values: string[]): string[] => {
  const seen = new Set<string>()
  const result: string[] = []
  for (const value of values) {
    const key = normalizeName(value)
    if (key === '' || seen.has(key)) continue
    seen.add(key)
    result.push(value)
  }
  return result
}

/**
 * Parse the curated area alias text file.
 * Throws on malformed lines so a bad file fails the search export job loudly.
 */
export const parseAreaAliases = (content: string): AreaAliasIndex => {
  const byUuid = new Map<string, string[]>()
  const byName = new Map<string, string[]>()

  const lines = content.split(/\r?\n/)
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim()
    if (line === '' || line.startsWith('#')) continue

    const parts = line.split('|').map(part => part.trim())
    if (parts.length < 2 || parts.some(part => part === '')) {
      throw new Error(`Invalid area alias line ${i + 1}: expected "area UUID or name | alias | ..."`)
    }

    const key = parts[0]
    const aliases = uniqueValues(parts.slice(1))
    if (aliases.length === 0) {
      throw new Error(`Invalid area alias line ${i + 1}: no aliases provided`)
    }

    if (UUID_PATTERN.test(key)) {
      const uuid = key.toLowerCase()
      byUuid.set(uuid, uniqueValues([...(byUuid.get(uuid) ?? []), ...aliases]))
    } else {
      const name = normalizeName(key)
      byName.set(name, uniqueValues([...(byName.get(name) ?? []), ...aliases]))
    }
  }

  return { byUuid, byName }
}

let cachedAliases: AreaAliasIndex | undefined

export const loadAreaAliases = (filePath: string = AREA_SYNONYMS_FILE): AreaAliasIndex => {
  if (cachedAliases == null) {
    const content = fs.readFileSync(filePath, 'utf8')
    cachedAliases = parseAreaAliases(content)
  }
  return cachedAliases
}

/**
 * Combine structured Indigenous names (#155) and curated search aliases for an area.
 * Exact orthography is preserved; values are deduplicated case-insensitively and never
 * include the canonical area name itself.
 */
export const getAreaAlternateNames = (doc: Pick<AreaType, 'area_name' | 'metadata' | 'content'>, aliases: AreaAliasIndex = loadAreaAliases()): string[] => {
  const areaUuid = doc.metadata?.area_id?.toUUID().toString().toLowerCase()
  const curated = [
    ...(areaUuid != null ? aliases.byUuid.get(areaUuid) ?? [] : []),
    ...(doc.area_name != null ? aliases.byName.get(normalizeName(doc.area_name)) ?? [] : [])
  ]
  const indigenous = (doc.content?.indigenousNames ?? [])
    .map(entry => typeof entry?.name === 'string' ? entry.name.trim() : '')
    .filter(name => name !== '')

  const canonicalName = doc.area_name != null ? normalizeName(doc.area_name) : ''
  return uniqueValues([...indigenous, ...curated]).filter(name => normalizeName(name) !== canonicalName)
}
