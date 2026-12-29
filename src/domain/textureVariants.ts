import type {
  FaceDirection,
  TextureAlgorithm,
  TextureModelFamily,
  TextureVariant,
  TextureVariantTurn,
} from './types'
import { textureVariantTurns } from './types'

/*
 * Texture variants are semantic strings rather than numeric model indices.
 * A variant means "mirror the reference texture horizontally first, then turn
 * it clockwise by this angle while looking at the named face". Legacy numeric
 * IDs and native model indices are derived at the boundaries.
 */
export const allTextureVariants: TextureVariant[] = textureVariantTurns.flatMap(
  (turn) => [`${turn}`, `${turn}-mirror`] as TextureVariant[],
)

export interface ParsedTextureVariant {
  turn: TextureVariantTurn
  mirror: boolean
}

export function parseTextureVariant(
  value: unknown,
): ParsedTextureVariant | undefined {
  if (typeof value !== 'string') return undefined
  const match = /^(0|90|180|270)(-mirror)?$/.exec(value)
  if (!match) return undefined
  return {
    turn: Number(match[1]) as TextureVariantTurn,
    mirror: match[2] === '-mirror',
  }
}

export function isTextureVariant(value: unknown): value is TextureVariant {
  return parseTextureVariant(value) !== undefined
}

export function textureVariant(
  turn: TextureVariantTurn,
  mirror = false,
): TextureVariant {
  return `${turn}${mirror ? '-mirror' : ''}`
}

export function variantTurn(variant: TextureVariant): TextureVariantTurn {
  return parseTextureVariant(variant)!.turn
}

export function variantIsMirrored(variant: TextureVariant): boolean {
  return parseTextureVariant(variant)!.mirror
}

/** CSS mirrors first and then applies the clockwise quarter-turn. */
export function variantTransformStyle(variant: TextureVariant): string {
  const parsed = parseTextureVariant(variant)!
  if (!parsed.mirror && parsed.turn === 0) return 'none'
  const rotation = parsed.turn === 0 ? '' : `rotate(${parsed.turn}deg)`
  const mirror = parsed.mirror ? 'scaleX(-1)' : ''
  return [rotation, mirror].filter(Boolean).join(' ')
}

export function variantsForModelFamily(
  family: TextureModelFamily,
  face: FaceDirection,
  algorithm: TextureAlgorithm,
): TextureVariant[] {
  if (algorithm === 'Bedrock') {
    // Bedrock's sampler has four unmirrored coordinate rotations. Reusing the
    // same semantic list on every face matches schema v2's face/turn model.
    return ['0', '90', '180', '270']
  }
  if (family === 'mirrored-cube') {
    return face === 'up' || face === 'down'
      ? ['0', '0-mirror', '180', '180-mirror']
      : ['0', '0-mirror']
  }
  if (family === 'quarter-turn') {
    return face === 'up' || face === 'down'
      ? ['0', '90', '180', '270']
      : []
  }
  return ['0', '90', '180', '270']
}

/**
 * Convert a semantic variant into the numeric value emitted by legacy v1
 * configs. The legacy format only stores a Java model variant (or folded side
 * bit), so bottom-face turns invert relative to top-face turns.
 */
export function legacyVariantValue(
  family: TextureModelFamily,
  face: FaceDirection,
  variant: TextureVariant,
): number {
  const parsed = parseTextureVariant(variant)!
  const quarter = parsed.turn / 90
  if (family === 'netherrack') return quarter
  if (family === 'mirrored-cube') {
    if (face === 'up' || face === 'down') {
      return ((parsed.turn === 180 ? 1 : 0) << 1) | (parsed.mirror ? 1 : 0)
    }
    return parsed.mirror ? 1 : 0
  }
  return face === 'down' ? (4 - quarter) % 4 : quarter
}

/**
 * Convert a legacy numeric variant to the semantic label for an existing
 * profile face. This preserves the old visual order, including bottom faces
 * where old model index 1 meant a 270° clockwise turn.
 */
export function semanticVariantFromLegacy(
  family: TextureModelFamily,
  face: FaceDirection,
  numeric: number,
): TextureVariant | undefined {
  if (!Number.isInteger(numeric) || numeric < 0) return undefined
  if (family === 'mirrored-cube') {
    if (face === 'up' || face === 'down') {
      if (numeric > 3) return undefined
      return textureVariant(numeric & 2 ? 180 : 0, (numeric & 1) !== 0)
    }
    if (numeric > 1) return undefined
    return textureVariant(0, numeric === 1)
  }
  if (numeric > 3) return undefined
  if (family === 'netherrack') return textureVariant((numeric * 90) as TextureVariantTurn)
  const quarter = face === 'down' ? (4 - numeric) % 4 : numeric
  return textureVariant((quarter * 90) as TextureVariantTurn)
}
