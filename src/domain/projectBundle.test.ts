import { describe, expect, it } from 'vitest'
import { createTestDocument } from '../test/createTestDocument'
import { buildProjectBundle, readProjectBundle } from './projectBundle'

describe('project bundle web-search checkpoints', () => {
  it('preserves intermediate counts and unconstrained Y in version 7 checkpoints', async () => {
    const document = createTestDocument()
    document.scanner.webSearch = {
      engineVersion: 7, requestKey: 'unified-test', phase: 'paused',
      processed: '9007199254740993', total: '18014398509481984',
      matchCount: '1500', offsetMatchCount: '2000', yUnconstrained: true, offsetBits: 26,
      checksPerSecond: 0, results: [], updatedAt: 1234,
      shards: [{ start: '0', end: '18014398509481984', next: '9007199254740993',
        matchCount: '1500', offsetMatchCount: '2000' }],
    }
    const imported = await readProjectBundle(await buildProjectBundle(document))
    expect(imported.document.scanner.webSearch).toEqual(document.scanner.webSearch)
  })
  it('round-trips version 8 checkpoints and export format settings', async () => {
    const document = createTestDocument()
    document.scanner.exportFormat = 'v2-json'
    document.scanner.gameVersion = '1.21.4'
    document.scanner.webSearch = {
      engineVersion: 8, requestKey: '[8,"semantic-test"]', phase: 'paused',
      processed: '10', total: '20', matchCount: '2', checksPerSecond: 50,
      results: [], updatedAt: 1234,
    }
    const imported = await readProjectBundle(await buildProjectBundle(document))
    expect(imported.document.scanner).toMatchObject({
      exportFormat: 'v2-json', gameVersion: '1.21.4',
    })
    expect(imported.document.scanner.webSearch?.engineVersion).toBe(8)
  })

  it('round-trips independently enabled evidence and shared bounds in schema 1', async () => {
    const document = createTestDocument()
    document.scanner.textureEnabled = true
    document.scanner.offsetsEnabled = true
    document.scanner.bounds = {
      yStart: -64, yEnd: 120,
      xStart: -1234,
      xEnd: 5678,
      zStart: -9876,
      zEnd: 4321,
    }

    const imported = await readProjectBundle(await buildProjectBundle(document))

    expect(imported.document.schemaVersion).toBe(1)
    expect(imported.document.scanner.textureEnabled).toBe(true)
    expect(imported.document.scanner.offsetsEnabled).toBe(true)
    expect(imported.document.scanner.bounds).toEqual(document.scanner.bounds)
  })

  it('round-trips version 5 shard cursors and result ordinals without changing schema version 1', async () => {
    const document = createTestDocument()
    document.scanner.webSearch = {
      engineVersion: 5,
      requestKey: '[5,"fixed-request"]',
      phase: 'paused',
      processed: '7',
      total: '20',
      matchCount: '2',
      checksPerSecond: 123,
      results: [
        {
          x: 4,
          y: 0,
          z: 0,
          badBlocks: 0,
          direction: 0,
          scanOrdinal: '3',
        },
      ],
      shards: [
        { start: '0', end: '10', next: '4', matchCount: '1' },
        { start: '10', end: '20', next: '13', matchCount: '1' },
      ],
      updatedAt: 1234,
    }

    const imported = await readProjectBundle(await buildProjectBundle(document))

    expect(imported.document.schemaVersion).toBe(1)
    expect(imported.document.scanner.webSearch).toEqual(
      document.scanner.webSearch,
    )
  })
})
