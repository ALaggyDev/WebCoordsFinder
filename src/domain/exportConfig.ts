import type {
  EditorDocument,
  ExportFormat,
  FaceDirection,
  FaceEvidence,
  Point3,
  SearchDirection,
  ValidationResult,
} from './types'
import { searchDirections } from './types'
import { offsetEvidenceListSchema, offsetProfiles } from './blockOffsets'
import { compileOffsetDirections } from './offsetSearch'
import {
  isAxisMappingComplete,
  faceForLocalNormal,
  isWorldUpResolved,
  mappedAnchorOffset,
  rotateXzOffset,
  sceneLatticeParity,
} from './geometry'
import {
  acceptedIndexCount,
  compileFilterDirections,
  informationBits,
} from './filterConstraints'
import { blockProfileMap, variantsForFace } from './references'
import {
  defaultGameVersionForAlgorithm,
  editionForAlgorithm,
  exportFormatInfo,
  textureRuleForAlgorithm,
} from './exportFormats'
import { parseTextureVariant, legacyVariantValue } from './textureVariants'

// Export rows are derived values: they are anchor-relative and mapped from the
// screenshot-local lattice into the user-confirmed world basis.
export type ExportEvidence = FaceEvidence & {
  coordinate: Point3
  face: FaceDirection
}

export interface ExportFile {
  content: string
  filename: string
  mime: string
}

interface V2Face {
  pos: [number, number, number]
  block: string
  face: FaceDirection
  turn: number
  mirror: boolean
}

interface V2Offset {
  pos: [number, number, number]
  block: string
  codes: { x?: number; y?: number; z?: number }
}

export interface V2ConfigPayload {
  schema: 2
  game: {
    edition: 'java' | 'bedrock'
    game_version: string
    texture_rule?: string
    offset_rule?: string
  }
  search: {
    x_range: [number, number]
    y_range?: [number, number]
    z_range: [number, number]
    headings: number[]
    max_errors?: number
    order?: string
    cpu_tile_size?: [number, number]
    gpu_tile_size?: [number, number]
    verbose?: boolean
  }
  faces: V2Face[]
  offsets: V2Offset[]
}

function coordinateKey(evidence: Pick<ExportEvidence, 'coordinate'>): string {
  const { x, y, z } = evidence.coordinate
  return `${x}:${y}:${z}`
}

function activeOffsets(document: EditorDocument) {
  return document.scanner.offsetsEnabled
    ? (document.offsets ?? []).filter((entry) => !entry.ignored)
    : []
}

function exportRows(document: EditorDocument): ExportEvidence[] {
  return document.scanner.textureEnabled !== false
    ? confirmedUniqueEvidence(document)
    : []
}

export function confirmedUniqueEvidence(document: EditorDocument): ExportEvidence[] {
  const grouped = new Map<string, ExportEvidence[]>()
  document.evidence
    .filter(
      (entry) =>
        entry.reviewStatus === 'confirmed' &&
        entry.selectedVariant !== undefined,
    )
    .forEach((entry) => {
      const coordinate = mappedAnchorOffset(
        document.scene,
        document.anchorFaceId,
        entry.latticeCoordinate,
      )
      if (!coordinate) return
      const face = faceForLocalNormal(document.scene.axisMapping, entry.localNormal)
      if (!face) return
      const mapped = { ...entry, coordinate, face }
      const key = coordinateKey(mapped)
      grouped.set(key, [...(grouped.get(key) ?? []), mapped])
    })

  const rows = [...grouped.values()].flatMap((entries) => {
    const hasNetherrack = entries.some((entry) => entry.blockId === 'netherrack')
    if (!hasNetherrack) {
      // Perpendicular ordinary observations can refer to one block. Four-state
      // evidence carries more information and therefore wins that collision.
      return entries.reduce((strongest, entry) =>
        entry.stateCount > strongest.stateCount ? entry : strongest,
      )
    }

    // Netherrack's model choice correlates every visible face. Keep one row
    // per world face so the native and web scanners can intersect them.
    const uniqueFaces = new Map<string, ExportEvidence>()
    entries.forEach((entry) => {
      uniqueFaces.set(`${entry.blockId}:${entry.face}`, entry)
    })
    return [...uniqueFaces.values()]
  })
  const faceOrder: FaceDirection[] = ['up', 'down', 'north', 'south', 'east', 'west']
  return rows.sort((a, b) => {
    if (a.coordinate.y !== b.coordinate.y) return a.coordinate.y - b.coordinate.y
    if (a.coordinate.z !== b.coordinate.z) return a.coordinate.z - b.coordinate.z
    if (a.coordinate.x !== b.coordinate.x) return a.coordinate.x - b.coordinate.x
    return faceOrder.indexOf(a.face) - faceOrder.indexOf(b.face)
  })
}

export function validateForExport(
  document: EditorDocument,
  target: 'native' | 'browser' = 'native',
  format: ExportFormat = 'v1',
): ValidationResult {
  const errors: string[] = []
  const warnings: string[] = []
  const { bounds, textureAlgorithm } = document.scanner
  const rows = exportRows(document)
  const offsets = activeOffsets(document)
  const hasOffsets = offsets.length > 0

  if (textureAlgorithm === 'Bedrock' && hasOffsets) {
    errors.push('Bedrock texture searches cannot be combined with Java block offsets.')
  }

  if (target === 'native' && format === 'v1' && rows.length > 0 && textureAlgorithm === 'Bedrock') {
    errors.push('Bedrock texture searches require a schema v2 export format.')
  }

  if (target === 'native' && format !== 'v1') {
    if (!document.scanner.gameVersion.trim()) {
      errors.push('Enter a game version for schema v2 exports.')
    }
    const v2Bounds = [
      bounds.xStart,
      bounds.xEnd,
      bounds.zStart,
      bounds.zEnd,
      ...(rows.length > 0 ? [bounds.yStart, bounds.yEnd] : []),
    ]
    if (
      v2Bounds.some(
        (value) =>
          !Number.isSafeInteger(value) ||
          value < -2_147_483_648 ||
          value >= 2_147_483_647,
      )
    ) {
      errors.push('Search bounds exceed the schema v2 32-bit range.')
    }
    const blockNames = new Map<string, string>()
    rows.forEach((entry) => {
      const key = coordinateKey(entry)
      const name = `minecraft:${entry.blockId}`
      const existing = blockNames.get(key)
      if (existing && existing !== name) {
        errors.push(`Schema v2 observations at (${entry.coordinate.x}, ${entry.coordinate.y}, ${entry.coordinate.z}) mix ${existing} and ${name}.`)
      } else {
        blockNames.set(key, name)
      }
    })
    offsets.forEach((entry) => {
      const coordinate = mappedAnchorOffset(document.scene, document.anchorFaceId, entry.position)
      if (!coordinate) return
      const key = `${coordinate.x}:${coordinate.y}:${coordinate.z}`
      const name = `minecraft:${entry.blockId}`
      const existing = blockNames.get(key)
      if (existing && existing !== name) {
        errors.push(`Schema v2 observations at (${coordinate.x}, ${coordinate.y}, ${coordinate.z}) mix ${existing} and ${name}.`)
      } else {
        blockNames.set(key, name)
      }
    })
  }

  if (target === 'native' && hasOffsets) {
    if (!offsetEvidenceListSchema.safeParse(offsets).success) {
      errors.push('An active block offset has an invalid model, position, or seed nibble.')
    } else {
      try {
        compileOffsetDirections(document, 'native')
      } catch (error) {
        errors.push(error instanceof Error ? error.message : 'Unable to compile offset constraints.')
      }
    }
    if ([bounds.xStart, bounds.xEnd, bounds.zStart, bounds.zEnd].some(
      (value) => !Number.isInteger(value) || Math.abs(value) > 30_000_000,
    )) errors.push('X/Z bounds must lie within ±30,000,000 blocks.')
  }

  if (!document.scene.projection) {
    errors.push('Create perspective geometry before export.')
  }
  if (
    !document.anchorFaceId ||
    !document.scene.faces.some((face) => face.id === document.anchorFaceId)
  ) {
    errors.push('Select an anchor block before export.')
  }
  if (
    !isWorldUpResolved(document.scene.axisMapping) ||
    !isAxisMappingComplete(
      document.scene.axisMapping,
      sceneLatticeParity(document.scene),
    )
  ) {
    errors.push('Determine world orientation before export.')
  }
  if (
    document.scanner.directions.length === 0 ||
    new Set(document.scanner.directions).size !==
      document.scanner.directions.length ||
    document.scanner.directions.some(
      (direction) =>
        !searchDirections.includes(direction as SearchDirection),
    )
  ) {
    errors.push('Select at least one unique quarter-turn search direction.')
  }
  if (rows.length === 0 && !hasOffsets) errors.push('Confirm a texture face or add an active block offset to export.')
  if (
    bounds.xStart > bounds.xEnd ||
    (rows.length > 0 && bounds.yStart > bounds.yEnd) ||
    bounds.zStart > bounds.zEnd
  ) {
    errors.push('Every search start bound must be less than or equal to its end bound.')
  }
  if (target === 'native' && rows.length > 0 && (
    document.scanner.cpuTileSize.x <= 0 ||
    document.scanner.cpuTileSize.z <= 0 ||
    document.scanner.gpuTileSize.x <= 0 ||
    document.scanner.gpuTileSize.z <= 0
  )) {
    errors.push('CPU and GPU tile dimensions must be positive.')
  }
  if ((target === 'browser' || rows.length > 0) && document.scanner.errorTolerance < 0) {
    errors.push('Error tolerance cannot be negative.')
  }

  rows.forEach((entry) => {
    const { x, y, z } = entry.coordinate
    if ([x, y, z].some((value) => value < -128 || value > 127)) {
      errors.push(`Offset (${x}, ${y}, ${z}) is outside the signed-byte range.`)
    }
    document.scanner.directions.forEach((direction) => {
      if (
        direction === 0 ||
        !searchDirections.includes(direction as SearchDirection)
      ) {
        return
      }
      const rotated = rotateXzOffset(x, z, direction as SearchDirection)
      // CoordsFinder stores filter offsets as signed bytes after applying each
      // requested compass rotation, so all rotated forms must fit.
      if (
        rotated.x < -128 ||
        rotated.x > 127 ||
        rotated.z < -128 ||
        rotated.z > 127
      ) {
        errors.push(
          `Direction ${direction}° rotates offset (${x}, ${y}, ${z}) outside the signed-byte range.`,
        )
      }
    })
    const profile = blockProfileMap.get(entry.blockId)
    const variant = entry.selectedVariant
    if (!profile || !variant || !parseTextureVariant(variant)) {
      errors.push(`Block at (${x}, ${y}, ${z}) has an invalid variant.`)
      return
    }
    if (!variantsForFace(
      entry.blockId,
      entry.face,
      document.scanner.textureAlgorithm,
    ).includes(variant)) {
      errors.push(
        `Block at (${x}, ${y}, ${z}) uses variant ${variant}, which is unavailable for ${document.scanner.textureAlgorithm} on ${entry.face} faces.`,
      )
    }
  })

  const familiesByCoordinate = new Map<string, Set<string>>()
  rows.forEach((entry) => {
    const key = coordinateKey(entry)
    const families = familiesByCoordinate.get(key) ?? new Set<string>()
    families.add(entry.blockId === 'netherrack' ? 'netherrack' : 'ordinary')
    familiesByCoordinate.set(key, families)
  })
  familiesByCoordinate.forEach((families, key) => {
    if (families.size > 1) {
      errors.push(`Block offset ${key.replaceAll(':', ', ')} mixes ordinary and netherrack evidence.`)
    }
  })

  const validDirections = document.scanner.directions.filter((direction) =>
    searchDirections.includes(direction as SearchDirection),
  ) as SearchDirection[]
  if (rows.length > 0 && validDirections.length > 0) {
    try {
      const compiled = compileFilterDirections(
        rows,
        document.scanner.textureAlgorithm,
        validDirections,
      )
      if (compiled.some(
        (direction) =>
          direction.constraints.length === 0 &&
          direction.forcedErrors <= document.scanner.errorTolerance,
      )) {
        errors.push('The filter has no usable block constraints after combining observations.')
      }
      if (compiled.every(
        (direction) => direction.forcedErrors > document.scanner.errorTolerance,
      )) {
        errors.push('Combined face observations exceed the error tolerance in every search direction.')
      }
      const conflicts = compiled.filter((direction) => direction.forcedErrors > 0)
      if (conflicts.length > 0) {
        warnings.push(
          `Combined observations create forced block errors (${conflicts
            .map((direction) => `${direction.direction}°: ${direction.forcedErrors}`)
            .join(', ')}).`,
        )
      }
    } catch (error) {
      errors.push(error instanceof Error ? error.message : 'Unable to compile face constraints.')
    }
  }

  const proposals = document.scanner.textureEnabled !== false
    ? document.evidence.filter((entry) => entry.reviewStatus === 'proposed').length : 0
  if (proposals > 0) {
    warnings.push(`${proposals} automatic proposal${proposals === 1 ? ' is' : 's are'} omitted until reviewed.`)
  }

  return { errors: [...new Set(errors)], warnings, rowCount: rows.length }
}

function legacyRowVariant(entry: ExportEvidence): number {
  const family = blockProfileMap.get(entry.blockId)?.modelFamily ??
    (entry.blockId === 'netherrack' ? 'netherrack' : 'quarter-turn')
  return legacyVariantValue(family, entry.face, entry.selectedVariant!)
}

export function generateCoordsFinderConfig(document: EditorDocument): string {
  const { scanner } = document
  const rows = exportRows(document)
  const offsets = activeOffsets(document)
  const lines = [
    '# Generated locally by WebCoordsFinder.',
    '',
    ...(rows.length ? [`algorithm = ${scanner.textureAlgorithm}`] : []),
    ...(rows.length ? [`scanOrder = ${scanner.scanOrder}`] : []),
    `directions = [${scanner.directions.join(', ')}]`,
    '',
    `xRange = (${scanner.bounds.xStart}, ${scanner.bounds.xEnd})`,
    ...(rows.length ? [`yRange = (${scanner.bounds.yStart}, ${scanner.bounds.yEnd})`] : []),
    `zRange = (${scanner.bounds.zStart}, ${scanner.bounds.zEnd})`,
    '',
    ...(rows.length ? [
      `errorTolerance = ${scanner.errorTolerance}`,
      '',
      `cpuTileSize = (${scanner.cpuTileSize.x}, ${scanner.cpuTileSize.z})`,
      `gpuTileSize = (${scanner.gpuTileSize.x}, ${scanner.gpuTileSize.z})`,
      `verbose = ${scanner.verbose ? 'true' : 'false'}`,
      '',
      '[filter]',
      '# x y z | variant [side|netherrack-<face>]',
      ...rows.map((entry) => {
        const { x, y, z } = entry.coordinate
        const marker = entry.blockId === 'netherrack'
          ? ` netherrack-${entry.face}`
          : entry.stateCount === 2
            ? ' side'
            : ''
        return `${x} ${y} ${z} | ${legacyRowVariant(entry)}${marker}`
      }),
      '',
    ] : []),
    ...(offsets.length ? [
      '[offsets]',
      '# x y z | offx offy offz [dripstone]',
      ...offsets.flatMap((entry) => {
        const coordinate = mappedAnchorOffset(document.scene, document.anchorFaceId, entry.position)
        const profile = offsetProfiles[entry.blockId]
        if (!coordinate || !profile) return []
        const { x, y, z } = coordinate
        // Positions need world mapping; the sliders already store world-axis nibbles.
        const offY = profile.type === 'XYZ' ? entry.nibbles.y : '*'
        const marker = entry.blockId === 'pointed_dripstone' ? ' dripstone' : ''
        return [`${x} ${y} ${z} | ${entry.nibbles.x} ${offY} ${entry.nibbles.z}${marker}`]
      }),
      '',
    ] : []),
  ]
  return lines.join('\n')
}

function v2Faces(rows: ExportEvidence[]): V2Face[] {
  return rows.map((entry) => {
    const parsed = parseTextureVariant(entry.selectedVariant!)!
    return {
      pos: [entry.coordinate.x, entry.coordinate.y, entry.coordinate.z],
      block: `minecraft:${entry.blockId}`,
      face: entry.face,
      turn: parsed.turn,
      mirror: parsed.mirror,
    }
  })
}

function v2Offsets(document: EditorDocument): V2Offset[] {
  return activeOffsets(document).flatMap((entry) => {
    const coordinate = mappedAnchorOffset(document.scene, document.anchorFaceId, entry.position)
    const profile = offsetProfiles[entry.blockId]
    if (!coordinate || !profile) return []
    const codes: V2Offset['codes'] = {
      x: entry.nibbles.x,
      ...(profile.type === 'XYZ' ? { y: entry.nibbles.y } : {}),
      z: entry.nibbles.z,
    }
    return [{
      pos: [coordinate.x, coordinate.y, coordinate.z],
      block: `minecraft:${entry.blockId}`,
      codes,
    }]
  })
}

export function generateV2Payload(document: EditorDocument): V2ConfigPayload {
  const { scanner } = document
  const rows = exportRows(document)
  const offsets = v2Offsets(document)
  const edition = rows.length > 0
    ? editionForAlgorithm(scanner.textureAlgorithm)
    : 'java'
  const game: V2ConfigPayload['game'] = {
    edition,
    game_version: scanner.gameVersion.trim() ||
      defaultGameVersionForAlgorithm(scanner.textureAlgorithm),
  }
  if (rows.length > 0) game.texture_rule = textureRuleForAlgorithm(scanner.textureAlgorithm)
  if (offsets.length > 0) game.offset_rule = 'java/block-offset-v1'
  const search: V2ConfigPayload['search'] = {
    x_range: [scanner.bounds.xStart, scanner.bounds.xEnd + 1],
    ...(rows.length > 0
      ? { y_range: [scanner.bounds.yStart, scanner.bounds.yEnd + 1] as [number, number] }
      : {}),
    z_range: [scanner.bounds.zStart, scanner.bounds.zEnd + 1],
    headings: [...scanner.directions],
    ...(rows.length > 0
      ? {
          max_errors: scanner.errorTolerance,
          order: scanner.scanOrder,
          cpu_tile_size: [scanner.cpuTileSize.x, scanner.cpuTileSize.z] as [number, number],
          gpu_tile_size: [scanner.gpuTileSize.x, scanner.gpuTileSize.z] as [number, number],
          verbose: scanner.verbose,
        }
      : {}),
  }
  return {
    schema: 2,
    game,
    search,
    faces: v2Faces(rows),
    offsets,
  }
}

function tomlString(value: string): string {
  return JSON.stringify(value)
}

function tomlRange(range: [number, number]): string {
  return `[${range[0]}, ${range[1]}]`
}

export function generateV2Toml(document: EditorDocument): string {
  const payload = generateV2Payload(document)
  const lines = [
    '# Generated locally by WebCoordsFinder.',
    'schema = 2',
    '',
    '[game]',
    `edition = ${tomlString(payload.game.edition)}`,
    `game_version = ${tomlString(payload.game.game_version)}`,
    ...(payload.game.texture_rule
      ? [`texture_rule = ${tomlString(payload.game.texture_rule)}`]
      : []),
    ...(payload.game.offset_rule
      ? [`offset_rule = ${tomlString(payload.game.offset_rule)}`]
      : []),
    '',
    '[search]',
    `x_range = ${tomlRange(payload.search.x_range)}`,
    ...(payload.search.y_range
      ? [`y_range = ${tomlRange(payload.search.y_range)}`]
      : []),
    `z_range = ${tomlRange(payload.search.z_range)}`,
    `headings = [${payload.search.headings.join(', ')}]`,
    ...(payload.search.max_errors !== undefined
      ? [`max_errors = ${payload.search.max_errors}`]
      : []),
    ...(payload.search.order !== undefined
      ? [`order = ${tomlString(payload.search.order)}`]
      : []),
    ...(payload.search.cpu_tile_size
      ? [`cpu_tile_size = ${tomlRange(payload.search.cpu_tile_size)}`]
      : []),
    ...(payload.search.gpu_tile_size
      ? [`gpu_tile_size = ${tomlRange(payload.search.gpu_tile_size)}`]
      : []),
    ...(payload.search.verbose !== undefined
      ? [`verbose = ${payload.search.verbose ? 'true' : 'false'}`]
      : []),
    '',
    ...payload.faces.flatMap((face) => [
      '[[faces]]',
      `pos = [${face.pos.join(', ')}]`,
      `block = ${tomlString(face.block)}`,
      `face = ${tomlString(face.face)}`,
      `turn = ${face.turn}`,
      `mirror = ${face.mirror ? 'true' : 'false'}`,
      '',
    ]),
    ...payload.offsets.flatMap((offset) => {
      const codes = [
        offset.codes.x !== undefined ? `x = ${offset.codes.x}` : '',
        offset.codes.y !== undefined ? `y = ${offset.codes.y}` : '',
        offset.codes.z !== undefined ? `z = ${offset.codes.z}` : '',
      ].filter(Boolean).join(', ')
      return [
        '[[offsets]]',
        `pos = [${offset.pos.join(', ')}]`,
        `block = ${tomlString(offset.block)}`,
        `codes = { ${codes} }`,
        '',
      ]
    }),
  ]
  return lines.join('\n').replace(/\n+$/, '\n')
}

export function generateV2Json(document: EditorDocument): string {
  return `${JSON.stringify(generateV2Payload(document), null, 2)}\n`
}

export function generateExportConfig(
  document: EditorDocument,
  format: ExportFormat = document.scanner.exportFormat ?? 'v1',
): string {
  if (format === 'v2-toml') return generateV2Toml(document)
  if (format === 'v2-json') return generateV2Json(document)
  return generateCoordsFinderConfig(document)
}

export function exportFileFor(
  document: EditorDocument,
  format: ExportFormat = document.scanner.exportFormat ?? 'v1',
): ExportFile {
  const info = exportFormatInfo[format]
  const base = document.projectName.trim().replace(/[<>:"/\\|?*]/g, '-') || 'coordsfinder'
  return {
    content: generateExportConfig(document, format),
    filename: `${base}.${info.extension}`,
    mime: info.mime,
  }
}

export function constraintBits(document: EditorDocument): number {
  const direction = document.scanner.directions[0]
  if (direction === undefined) return 0
  const compiled = compileFilterDirections(
    confirmedUniqueEvidence(document),
    document.scanner.textureAlgorithm,
    [direction],
  )[0]
  return Math.round(informationBits(compiled) * 100) / 100
}

export function approximateCandidateCount(document: EditorDocument): string {
  const { bounds } = document.scanner
  const sizes = [
    BigInt(Math.max(0, bounds.xEnd - bounds.xStart + 1)),
    BigInt(Math.max(0, bounds.yEnd - bounds.yStart + 1)),
    BigInt(Math.max(0, bounds.zEnd - bounds.zStart + 1)),
  ]
  let volume = sizes[0] * sizes[1] * sizes[2]
  const rows = confirmedUniqueEvidence(document)
  const direction = document.scanner.directions[0]
  const constraints = direction === undefined
    ? []
    : compileFilterDirections(rows, document.scanner.textureAlgorithm, [direction])[0].constraints
  // This is an independence estimate for display, not a promise about actual
  // collisions in Minecraft's coordinate hash.
  constraints.forEach((entry) => {
    volume = volume * BigInt(acceptedIndexCount(entry.acceptedIndices)) / 16n
  })
  if (volume < 1n && rows.length > 0) return '<1'
  return new Intl.NumberFormat('en-US').format(volume)
}
