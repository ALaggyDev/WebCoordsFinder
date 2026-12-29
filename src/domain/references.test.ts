/// <reference types="node" />

// Reference tests verify both registry metadata and the checked-in texture
// files that automatic analysis depends on at runtime.
import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  blockProfiles,
  referenceTextureForFace,
  statesForFace,
  variantsForFace,
} from './references'
import type { FaceDirection } from './types'

const pngSignature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])

describe('bundled reference textures', () => {
  it('provides a valid PNG for every supported profile face', () => {
    for (const profile of blockProfiles) {
      for (const face of Object.keys(profile.referenceTextures) as FaceDirection[]) {
        const source = referenceTextureForFace(profile.id, face)
        expect(source, `${profile.id} ${face}`).toBeDefined()

        const filePath = resolve(process.cwd(), `public${source}`)
        expect(existsSync(filePath), source).toBe(true)
        expect(readFileSync(filePath).subarray(0, 8), source).toEqual(pngSignature)
      }
    }
  })

  it('uses the face textures declared by the vanilla block models', () => {
    expect(referenceTextureForFace('deepslate', 'up')).toMatch(/\/deepslate_top\.png$/)
    expect(referenceTextureForFace('deepslate', 'north')).toMatch(/\/deepslate\.png$/)
    expect(referenceTextureForFace('grass_block', 'up')).toMatch(/\/grass_block_top\.png$/)
    expect(referenceTextureForFace('grass_block', 'down')).toMatch(/\/dirt\.png$/)
    expect(referenceTextureForFace('dirt_path', 'down')).toMatch(/\/dirt\.png$/)
    expect(referenceTextureForFace('podzol', 'down')).toMatch(/\/dirt\.png$/)
    expect(referenceTextureForFace('mycelium', 'down')).toMatch(/\/dirt\.png$/)
    expect(referenceTextureForFace('lily_pad', 'up')).toMatch(/\/lily_pad\.png$/)
    expect(blockProfiles.find((profile) => profile.id === 'lily_pad')?.settings?.grassTint).toBe(true)
    expect(referenceTextureForFace('rooted_dirt', 'up')).toMatch(/\/rooted_dirt\.png$/)
    expect(referenceTextureForFace('sculk', 'north')).toMatch(/\/sculk\.png$/)
  })

  it('exposes each concrete powder color as its own profile', () => {
    const profiles = blockProfiles.filter((profile) =>
      profile.id.endsWith('_concrete_powder'),
    )

    expect(profiles).toHaveLength(16)
    expect(blockProfiles.some((profile) => profile.id === 'concrete_powder')).toBe(false)
    expect(new Set(profiles.map((profile) => profile.referenceTextures.up)).size).toBe(16)
  })

  it('declares semantic variants for Java and Bedrock faces', () => {
    expect(variantsForFace('dirt', 'up')).toEqual(['0', '90', '180', '270'])
    expect(variantsForFace('dirt', 'down')).toEqual(['0', '90', '180', '270'])
    expect(variantsForFace('dirt', 'down', 'Bedrock')).toEqual([
      '0', '90', '180', '270',
    ])
    expect(variantsForFace('deepslate', 'down')).toEqual([
      '0', '0-mirror', '180', '180-mirror',
    ])
    expect(variantsForFace('deepslate', 'north')).toEqual(['0', '0-mirror'])
    expect(statesForFace('deepslate', 'north')).toBe(2)
    expect(variantsForFace('deepslate', 'north', 'Bedrock')).toEqual([
      '0', '90', '180', '270',
    ])
    expect(statesForFace('deepslate', 'north', 'Bedrock')).toBe(4)
    expect(variantsForFace('netherrack', 'down')).toEqual([
      '0', '90', '180', '270',
    ])
    expect(variantsForFace('dirt', 'east')).toEqual([])
  })
})
