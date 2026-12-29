import { describe, expect, it } from 'vitest'
import {
  applyGrassTint,
  grassColorMapCoordinates,
  normalizedGradientScore,
  normalizedGradientVector,
  scoreNormalizedGradientCandidates,
  transformPixels,
} from './imageAnalysis'
import type { TextureVariant } from './types'

describe('grass colormap lookup', () => {
  it('multiplies custom texture colors per channel without changing alpha', () => {
    const pixels = { data: new Uint8ClampedArray([100, 150, 200, 77]), width: 1, height: 1 } as ImageData
    expect([...applyGrassTint(pixels, { red: 128, green: 64, blue: 255 }).data])
      .toEqual([50, 38, 200, 77])
  })
  it('uses Minecraft temperature-scaled downfall coordinates', () => {
    // Plains: temperature .8, downfall .4, humidity .32.
    expect(grassColorMapCoordinates({ temperature: 0.8, downfall: 0.4 }, 256, 256))
      .toEqual([50, 173])
  })

  it('clamps saved values to the closest colormap edge', () => {
    expect(grassColorMapCoordinates({ temperature: -1, downfall: 2 }, 256, 256))
      .toEqual([255, 255])
    expect(grassColorMapCoordinates({ temperature: 2, downfall: 2 }, 256, 256))
      .toEqual([0, 0])
  })
})

describe('worker analysis scoring parity', () => {
  it('assigns one score to each face-specific variant reference', () => {
    const size = 16
    const sample = new Uint8ClampedArray(size * size * 4)
    const reference = new Uint8ClampedArray(size * size * 4)
    for (let index = 0; index < sample.length; index += 4) {
      const pixel = index / 4
      sample[index] = (pixel * 17 + 3) % 256
      sample[index + 1] = (pixel * 11 + 9) % 256
      sample[index + 2] = (pixel * 5 + 21) % 256
      sample[index + 3] = 255
      reference[index] = (pixel * 13 + 7) % 256
      reference[index + 1] = (pixel * 19 + 1) % 256
      reference[index + 2] = (pixel * 3 + 31) % 256
      reference[index + 3] = 255
    }
    const variants: TextureVariant[] = ['0', '90', '180', '270']
    const legacyScores = variants.map((variant) =>
      normalizedGradientScore(
        sample,
        transformPixels(reference, size, variant),
        size,
      ),
    )
    const optimizedReferences = variants.map((variant) => ({
      variant,
      vector: normalizedGradientVector(
        transformPixels(reference, size, variant),
        size,
      ),
    }))

    const fourState = scoreNormalizedGradientCandidates(
      normalizedGradientVector(sample, size),
      optimizedReferences,
    )
    expect(fourState.scores).toEqual(
      legacyScores
        .map((score, index) => ({ score, variant: variants[index] }))
        .sort((left, right) => right.score - left.score),
    )

    const twoState = scoreNormalizedGradientCandidates(
      normalizedGradientVector(sample, size),
      optimizedReferences.slice(0, 2),
    )
    expect(twoState.scores).toHaveLength(2)
    expect(twoState.scores.find((entry) => entry.variant === '0')?.score).toBe(
      legacyScores[0],
    )
    expect(twoState.scores.find((entry) => entry.variant === '90')?.score).toBe(
      legacyScores[1],
    )
  })

  it('mirrors before rotating for semantic variants', () => {
    const size = 4
    const reference = new Uint8ClampedArray(size * size * 4)
    for (let index = 0; index < size * size; index += 1) {
      reference[index * 4] = index
      reference[index * 4 + 3] = 255
    }
    const sample = transformPixels(reference, size, '0')
    // 180-mirror is equivalent to a vertical flip: output row 0 samples row 3.
    const flipped = transformPixels(reference, size, '180-mirror')
    expect(flipped[0]).toBe(12)
    expect(flipped[3 * size * 4]).toBe(0)
    expect(transformPixels(sample, size, '0-mirror')[0]).toBe(3)
  })
})
