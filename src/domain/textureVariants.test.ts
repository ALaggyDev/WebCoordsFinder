import { describe, expect, it } from 'vitest'
import {
  allTextureVariants,
  isTextureVariant,
  legacyVariantValue,
  parseTextureVariant,
  semanticVariantFromLegacy,
  textureVariant,
  variantTransformStyle,
  variantsForModelFamily,
} from './textureVariants'

describe('semantic texture variants', () => {
  it('parses and formats the canonical rotation strings', () => {
    expect(allTextureVariants).toEqual([
      '0', '0-mirror',
      '90', '90-mirror',
      '180', '180-mirror',
      '270', '270-mirror',
    ])
    expect(parseTextureVariant('180-mirror')).toEqual({
      turn: 180,
      mirror: true,
    })
    expect(parseTextureVariant('90')).toEqual({ turn: 90, mirror: false })
    expect(parseTextureVariant('45')).toBeUndefined()
    expect(parseTextureVariant(2)).toBeUndefined()
    expect(isTextureVariant('270-mirror')).toBe(true)
    expect(isTextureVariant('identity')).toBe(false)
    expect(textureVariant(0, true)).toBe('0-mirror')
    expect(variantTransformStyle('90-mirror')).toBe('rotate(90deg) scaleX(-1)')
    expect(variantTransformStyle('180-mirror')).toBe('rotate(180deg) scaleX(-1)')
    expect(variantTransformStyle('0')).toBe('none')
  })

  it('maps legacy numeric IDs to semantic variants for every model family', () => {
    expect([0, 1, 2, 3].map((value) =>
      semanticVariantFromLegacy('mirrored-cube', 'up', value),
    )).toEqual(['0', '0-mirror', '180', '180-mirror'])
    expect([0, 1].map((value) =>
      semanticVariantFromLegacy('mirrored-cube', 'north', value),
    )).toEqual(['0', '0-mirror'])
    expect([0, 1, 2, 3].map((value) =>
      semanticVariantFromLegacy('quarter-turn', 'up', value),
    )).toEqual(['0', '90', '180', '270'])
    expect([0, 1, 2, 3].map((value) =>
      semanticVariantFromLegacy('quarter-turn', 'down', value),
    )).toEqual(['0', '270', '180', '90'])
    expect([0, 1, 2, 3].map((value) =>
      semanticVariantFromLegacy('netherrack', 'down', value),
    )).toEqual(['0', '90', '180', '270'])
    expect(semanticVariantFromLegacy('mirrored-cube', 'north', 2)).toBeUndefined()
  })

  it('converts semantic variants back to legacy v1 model values', () => {
    expect(legacyVariantValue('mirrored-cube', 'up', '180-mirror')).toBe(3)
    expect(legacyVariantValue('mirrored-cube', 'north', '0-mirror')).toBe(1)
    expect(legacyVariantValue('quarter-turn', 'up', '270')).toBe(3)
    expect(legacyVariantValue('quarter-turn', 'down', '270')).toBe(1)
    expect(legacyVariantValue('quarter-turn', 'down', '90')).toBe(3)
    expect(legacyVariantValue('netherrack', 'east', '180')).toBe(2)
    for (const value of [0, 1, 2, 3]) {
      const semantic = semanticVariantFromLegacy('mirrored-cube', 'up', value)!
      expect(legacyVariantValue('mirrored-cube', 'up', semantic)).toBe(value)
      const quarter = semanticVariantFromLegacy('quarter-turn', 'down', value)!
      expect(legacyVariantValue('quarter-turn', 'down', quarter)).toBe(value)
    }
  })

  it('provides four unmirrored turns for Bedrock and preserves Java folded sides', () => {
    expect(variantsForModelFamily('mirrored-cube', 'north', 'Vanilla-3')).toEqual([
      '0', '0-mirror',
    ])
    expect(variantsForModelFamily('mirrored-cube', 'north', 'Bedrock')).toEqual([
      '0', '90', '180', '270',
    ])
    expect(variantsForModelFamily('quarter-turn', 'up', 'Bedrock')).toEqual([
      '0', '90', '180', '270',
    ])
    expect(variantsForModelFamily('netherrack', 'east', 'Bedrock')).toEqual([
      '0', '90', '180', '270',
    ])
  })
})
