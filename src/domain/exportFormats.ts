import type { ExportFormat, TextureAlgorithm } from './types'

export const exportFormatInfo: Record<
  ExportFormat,
  { label: string; shortLabel: string; extension: string; mime: string }
> = {
  v1: {
    label: 'Legacy v1 (.conf)',
    shortLabel: 'v1',
    extension: 'conf',
    mime: 'text/plain;charset=utf-8',
  },
  'v2-toml': {
    label: 'Schema v2 TOML (.toml)',
    shortLabel: 'v2 TOML',
    extension: 'toml',
    mime: 'application/toml;charset=utf-8',
  },
  'v2-json': {
    label: 'Schema v2 JSON (.json)',
    shortLabel: 'v2 JSON',
    extension: 'json',
    mime: 'application/json;charset=utf-8',
  },
}

export function editionForAlgorithm(
  algorithm: TextureAlgorithm,
): 'java' | 'bedrock' {
  return algorithm === 'Bedrock' ? 'bedrock' : 'java'
}

export function defaultGameVersionForAlgorithm(
  algorithm: TextureAlgorithm,
): string {
  switch (algorithm) {
    case 'Vanilla-1':
      return '1.12.2'
    case 'Vanilla-2':
      return '1.21.1'
    case 'Vanilla-3':
      return '1.21.11'
    case 'Sodium-1':
      return '1.18.2'
    case 'Sodium-2':
      return '1.19.3'
    case 'Bedrock':
      return '26.71'
  }
}

export function textureRuleForAlgorithm(
  algorithm: TextureAlgorithm,
): string {
  switch (algorithm) {
    case 'Vanilla-1':
      return 'java/vanilla-v1'
    case 'Vanilla-2':
      return 'java/vanilla-v2'
    case 'Vanilla-3':
      return 'java/vanilla-v3'
    case 'Sodium-1':
      return 'java/sodium-v1'
    case 'Sodium-2':
      return 'java/sodium-v2'
    case 'Bedrock':
      return 'bedrock/vanilla-v1'
  }
}
