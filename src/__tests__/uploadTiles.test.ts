import { spawnSync } from 'node:child_process'
import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

const sourceScript = resolve('scripts/upload-tiles.sh')

interface Harness {
  rootDir: string
  scriptPath: string
  binDir: string
  workDir: string
  logFile: string
}

function writeStub (binDir: string, name: string, exitCode = 0): void {
  const stubPath = join(binDir, name)
  const exitLine = exitCode === 0 ? '' : `exit ${exitCode}\n`
  writeFileSync(
    stubPath,
    `#!/bin/sh\nprintf '%s %s\\n' '${name}' "$*" >> "$STUB_LOG"\n${exitLine}`
  )
  chmodSync(stubPath, 0o755)
}

describe('upload-tiles.sh', () => {
  let harness: Harness | undefined

  afterEach(() => {
    if (harness != null) {
      rmSync(harness.rootDir, { recursive: true, force: true })
      harness = undefined
    }
  })

  function createHarness (commands: string[] = ['tippecanoe', 'rclone']): Harness {
    const rootDir = mkdtempSync(join(tmpdir(), 'upload-tiles-'))
    const binDir = join(rootDir, 'bin')
    const workDir = join(rootDir, 'work')
    const scriptsDir = join(rootDir, 'scripts')
    mkdirSync(binDir, { recursive: true })
    mkdirSync(workDir, { recursive: true })
    mkdirSync(scriptsDir, { recursive: true })

    const scriptPath = join(scriptsDir, 'upload-tiles.sh')
    copyFileSync(sourceScript, scriptPath)
    chmodSync(scriptPath, 0o755)
    for (const command of commands) {
      writeStub(binDir, command)
    }

    writeFileSync(join(workDir, 'crags.0.geojson'), '{}')
    writeFileSync(join(workDir, 'areas.geojson'), '{}')

    harness = {
      rootDir,
      scriptPath,
      binDir,
      workDir,
      logFile: join(rootDir, 'calls.log')
    }
    return harness
  }

  function envFor (h: Harness, extra: NodeJS.ProcessEnv = {}): NodeJS.ProcessEnv {
    return {
      ...process.env,
      PATH: `${h.binDir}:${process.env.PATH ?? '/usr/bin:/bin'}`,
      MAPTILES_WORKING_DIR: h.workDir,
      STUB_LOG: h.logFile,
      ...extra
    }
  }

  function calls (h: Harness): string[] {
    if (!existsSync(h.logFile)) return []
    const contents = readFileSync(h.logFile, 'utf8').trim()
    return contents === '' ? [] : contents.split('\n')
  }

  it('generates and uploads both tile sets in order', () => {
    const h = createHarness()
    const result = spawnSync('/bin/bash', [h.scriptPath], {
      env: envFor(h),
      encoding: 'utf8'
    })

    expect(result.status).toBe(0)
    const recordedCalls = calls(h)
    expect(recordedCalls).toHaveLength(4)
    expect(recordedCalls[0]).toContain(`tippecanoe --force -o ${h.workDir}/crags.pmtiles`)
    expect(recordedCalls[0]).toContain('--drop-rate=1')
    expect(recordedCalls[0]).toContain(`${h.workDir}/crags.0.geojson`)
    expect(recordedCalls[1]).toContain(`rclone copy ${h.workDir}/crags.pmtiles`)
    expect(recordedCalls[1]).toContain(':s3,provider=Cloudflare')
    expect(recordedCalls[2]).toContain(`tippecanoe --force -o ${h.workDir}/areas.pmtiles`)
    expect(recordedCalls[2]).toContain(`${h.workDir}/areas.geojson`)
    expect(recordedCalls[3]).toContain(`rclone copy ${h.workDir}/areas.pmtiles`)
  })

  it('loads MAPTILES_WORKING_DIR from an optional .env file', () => {
    const h = createHarness()
    writeFileSync(
      join(h.rootDir, '.env'),
      `MAPTILES_WORKING_DIR='${h.workDir}'\n`
    )
    const env = envFor(h)
    delete env.MAPTILES_WORKING_DIR

    const result = spawnSync('/bin/bash', [h.scriptPath], {
      env,
      encoding: 'utf8'
    })

    expect(result.status).toBe(0)
    expect(calls(h)).toHaveLength(4)
  })

  it('fails with a clear error when a required command is missing', () => {
    const h = createHarness(['rclone'])
    const dirnamePath = existsSync('/usr/bin/dirname') ? '/usr/bin/dirname' : '/bin/dirname'
    symlinkSync(dirnamePath, join(h.binDir, 'dirname'))
    const env = envFor(h)
    env.PATH = h.binDir

    const result = spawnSync('/bin/bash', [h.scriptPath], {
      env,
      encoding: 'utf8'
    })

    expect(result.status).toBe(127)
    expect(result.stderr).toContain("required command 'tippecanoe' is not installed")
    expect(calls(h)).toEqual([])
  })

  it('fails when MAPTILES_WORKING_DIR is not set', () => {
    const h = createHarness()
    const env = envFor(h)
    delete env.MAPTILES_WORKING_DIR

    const result = spawnSync('/bin/bash', [h.scriptPath], {
      env,
      encoding: 'utf8'
    })

    expect(result.status).not.toBe(0)
    expect(result.stderr).toContain('MAPTILES_WORKING_DIR must be set')
    expect(calls(h)).toEqual([])
  })

  it('stops before uploading when tippecanoe fails', () => {
    const h = createHarness(['rclone'])
    writeStub(h.binDir, 'tippecanoe', 1)

    const result = spawnSync('/bin/bash', [h.scriptPath], {
      env: envFor(h),
      encoding: 'utf8'
    })

    expect(result.status).toBe(1)
    const recordedCalls = calls(h)
    expect(recordedCalls).toHaveLength(1)
    expect(recordedCalls[0]).toContain('tippecanoe')
    expect(recordedCalls[0]).not.toContain('rclone')
  })
})
