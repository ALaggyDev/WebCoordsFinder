import { describe, expect, it } from 'vitest'
import type { ExportEvidence } from './exportConfig'
import type { FaceDirection, TextureAlgorithm, TextureVariant } from './types'
import {
  compileFilterDirections,
  informationBits,
} from './filterConstraints'

function row(
  blockId: string,
  face: FaceDirection,
  selectedVariant: TextureVariant,
  stateCount: 2 | 4 = 4,
  coordinate = { x: 0, y: 0, z: 0 },
): ExportEvidence {
  return {
    id: `${blockId}-${face}-${selectedVariant}`,
    faceId: 'face',
    latticeCoordinate: coordinate,
    localNormal: { x: 0, y: 0, z: 1 },
    blockId,
    stateCount,
    selectedVariant,
    reviewStatus: 'confirmed',
    coordinate,
    face,
  }
}

describe('semantic face filter compilation', () => {
  it('maps Java ordinary top and bottom turns with direction rotation', () => {
    const dirt = [row('dirt', 'up', '90')]
    expect(compileFilterDirections(dirt, 'Vanilla-3', [0])[0].constraints[0].acceptedIndices)
      .toBe(0x00f0)
    expect(compileFilterDirections(dirt, 'Vanilla-3', [90])[0].constraints[0].acceptedIndices)
      .toBe(0x0f00)

    const bottom = [row('dirt', 'down', '90')]
    // A 90° visual turn on the bottom face corresponds to legacy model 3.
    expect(compileFilterDirections(bottom, 'Vanilla-3', [0])[0].constraints[0].acceptedIndices)
      .toBe(0xf000)
    expect(compileFilterDirections(bottom, 'Vanilla-3', [90])[0].constraints[0].acceptedIndices)
      .toBe(0x000f)
  })

  it('handles mirrored cube models and folded Java side faces', () => {
    const topMirrored = [row('stone', 'up', '180-mirror')]
    expect(compileFilterDirections(topMirrored, 'Sodium-2', [0])[0].constraints[0].acceptedIndices)
      .toBe(0x8888)
    const sideMirrored = [row('stone', 'north', '0-mirror', 2)]
    expect(compileFilterDirections(sideMirrored, 'Vanilla-1', [0])[0].constraints[0].acceptedIndices)
      .toBe(0xaaaa)
    const sidePlain = [row('stone', 'north', '0', 2)]
    expect(compileFilterDirections(sidePlain, 'Vanilla-1', [0])[0].constraints[0].acceptedIndices)
      .toBe(0x5555)
    // Mirrored cube models have no 90° rotation state.
    const impossible = compileFilterDirections(topMirrored, 'Sodium-2', [90])[0]
    expect(impossible.forcedErrors).toBe(1)
    expect(impossible.constraints).toEqual([])
  })

  it('combines correlated netherrack faces into a single model mask', () => {
    const rows = [
      row('netherrack', 'up', '90'),
      row('netherrack', 'north', '270'),
      row('netherrack', 'east', '180'),
    ]
    expect(compileFilterDirections(rows, 'Vanilla-3', [0])[0].constraints)
      .toEqual([{ x: 0, y: 0, z: 0, acceptedIndices: 1 << 5 }])
  })

  it('uses Bedrock raw rotation IDs and unmirrored four-way semantics', () => {
    // Raw index order maps 0→0°, 1→90°, 2→270°, 3→180°.
    const turns: TextureVariant[] = ['0', '90', '180', '270']
    const expected = [0b0001, 0b0010, 0b1000, 0b0100]
    turns.forEach((variant, index) => {
      const compiled = compileFilterDirections(
        [row('deepslate', 'up', variant)],
        'Bedrock',
        [0],
      )[0]
      expect(compiled.constraints[0].acceptedIndices).toBe(expected[index])
    })
    const mirrored = compileFilterDirections(
      [row('deepslate', 'up', '0-mirror')],
      'Bedrock',
      [0],
    )[0]
    expect(mirrored.forcedErrors).toBe(1)
  })

  it('rotates Bedrock up and down observations like native schema v2', () => {
    const up = compileFilterDirections(
      [row('sand', 'up', '0')],
      'Bedrock',
      [0, 90],
    )
    expect(up[0].constraints[0].acceptedIndices).toBe(0b0001)
    expect(up[1].constraints[0].acceptedIndices).toBe(0b0010)

    const down = compileFilterDirections(
      [row('sand', 'down', '0')],
      'Bedrock',
      [0, 90],
    )
    expect(down[0].constraints[0].acceptedIndices).toBe(0b0001)
    // Down-face turns subtract the heading: 0° → 270°, whose raw ID is 2.
    expect(down[1].constraints[0].acceptedIndices).toBe(0b0100)
  })

  it('reports information bits from semantic masks', () => {
    const compiled = compileFilterDirections(
      [row('stone', 'north', '0-mirror', 2)],
      'Vanilla-3',
      [0],
    )[0]
    expect(informationBits(compiled)).toBe(1)
  })

  it('supports all algorithms through the semantic compiler', () => {
    const algorithms: TextureAlgorithm[] = [
      'Vanilla-1', 'Vanilla-2', 'Vanilla-3', 'Sodium-1', 'Sodium-2', 'Bedrock',
    ]
    for (const algorithm of algorithms) {
      const compiled = compileFilterDirections(
        [row('dirt', 'up', '90')],
        algorithm,
        [0],
      )[0]
      expect(compiled.constraints).toHaveLength(1)
      expect(compiled.constraints[0].acceptedIndices).toBeGreaterThan(0)
      const finite = algorithm === 'Bedrock' ? 4 : 16
      expect(compiled.constraints[0].acceptedIndices).toBeLessThan(1 << finite)
    }
  })
})
