import { create } from 'zustand'
import { offsetBasis, offsetEvidenceListSchema, offsetEvidenceSchema, offsetReadiness } from '../domain/blockOffsets'
import type { BlockOffsetEvidence, ResourcePackSettings } from '../domain/types'
import { resourcePackSchema } from '../domain/resourcePacks'
import {
  automaticAxisMappingForUp,
  axisMappingFromUpAndHorizontal,
  blockCoordinateForFace,
  cameraFacingNormal,
  chooseEdgeExtrusion,
  createEdgeExtrusionFaces,
  dot3,
  faceForLocalNormal,
  flatConnectedFaceIds,
  inferInitialFaceNormal,
  initialCameraForPlanarExtrusion,
  isAxisMappingComplete,
  isWorldUpResolved,
  localUpForSurfaceKind,
  localUpForWorldUpIntent,
  localVectorForWorld,
  mappedAnchorOffset,
  meshEdgeKey,
  negate3,
  outerEdgeForExtrusion,
  orientationEdgeGeometry,
  planarProjectionForCoplanarFaces,
  planarProjectionForPlane,
  possibleFacesForLocalNormal,
  projectionInfo,
  refitProjection,
  sceneLatticeParity,
  selectedEdgeGeometry,
  same3,
  validAxisMappingCompletions,
  worldAlignedFaceCorners,
  canonicalMappingFromWorldUp,
  rotateAxisMappingHorizontal,
} from '../domain/geometry'
import {
  blockProfileMap,
  sharedStatesForFaces,
  variantsForFace,
} from '../domain/references'
import {
  defaultGameVersionForAlgorithm,
} from '../domain/exportFormats'
import {
  isTextureVariant,
  semanticVariantFromLegacy,
} from '../domain/textureVariants'
import {
  defaultGrassTintSettings,
  searchDirections,
  textureAlgorithms,
  worldAxisLabels,
} from '../domain/types'
import type {
  AxisMapping,
  BlockSettings,
  CandidateScore,
  EditorDocument,
  EditorStep,
  EditorTool,
  FaceDirection,
  FaceEdge,
  FaceEvidence,
  MeshFace,
  OrientationDraft,
  OrientationSurfaceKind,
  Point2,
  Point3,
  ScannerSettings,
  SearchDirection,
  SelectedEdge,
  TextureAlgorithm,
  TextureVariant,
  WebSearchCheckpoint,
  WorldAxisLabel,
} from '../domain/types'

/*
 * The Zustand store owns persisted editor mutations and their undo history.
 * Canvas-only previews stay in component state and commit here once at the end
 * of a gesture, keeping each user action to one undoable document snapshot.
 */
function createFaceGrid(
  columns: number,
  rows: number,
  prefix: string,
  normal: Point3,
): MeshFace[] {
  return Array.from({ length: rows }).flatMap((_, row) =>
    Array.from({ length: columns }).map((__, column) => ({
      id: `${prefix}-${column}-${row}`,
      blockCoordinate: { x: column, y: row, z: 0 },
      normal,
    })),
  )
}

function createPlanarScene(
  columns: number,
  rows: number,
  corners: [Point2, Point2, Point2, Point2],
  prefix: string,
): EditorDocument['scene'] {
  const cornerLattice: [Point3, Point3, Point3, Point3] = [
    { x: 0, y: 0, z: 0 },
    { x: columns, y: 0, z: 0 },
    { x: columns, y: rows, z: 0 },
    { x: 0, y: rows, z: 0 },
  ]
  const observations = cornerLattice.map((lattice, index) => ({
    id: crypto.randomUUID(),
    lattice,
    image: corners[index],
    weight: 1,
  }))
  return {
    faces: createFaceGrid(
      columns,
      rows,
      prefix,
      inferInitialFaceNormal(corners),
    ),
    observations,
    projection: planarProjectionForPlane(
      { x: 0, y: 0, z: 0 },
      { x: 1, y: 0, z: 0 },
      { x: 0, y: 1, z: 0 },
      cornerLattice,
      observations,
    ),
    axisMapping: { a: 'unknown', b: 'unknown', c: 'unknown' },
    worldUpIntent: null,
    horizontalOrientationIntent: null,
  }
}

function createDefaultScanner(): ScannerSettings {
  // Defaults target current CoordsFinder behavior while leaving compass
  // orientation unresolved until the user supplies a valid world mapping.
  return {
    textureEnabled: true,
    offsetsEnabled: true,
    textureAlgorithm: 'Vanilla-3',
    javaTextureAlgorithm: 'Vanilla-3',
    exportFormat: 'v2-toml',
    gameVersion: '1.21.11',
    scanOrder: 'spiral',
    directions: [0],
    compassResolved: false,
    compassSource: null,
    textureDirection: null,
    bounds: {
      xStart: -2000,
      xEnd: 2000,
      yStart: -64,
      yEnd: 120,
      zStart: -2000,
      zEnd: 2000,
    },
    cpuTileSize: { x: 1024, z: 1024 },
    gpuTileSize: { x: 8192, z: 8192 },
    errorTolerance: 0,
    verbose: false,
    confidenceThreshold: 0.10,
    webSearch: null,
  }
}

export const createEmptyDocument = (): EditorDocument => ({
  schemaVersion: 1,
  projectName: 'Untitled project',
  anchorFaceId: null,
  image: {
    key: '',
    name: '',
    src: '',
    width: 0,
    height: 0,
    mime: '',
  },
  scene: {
    faces: [],
    observations: [],
    projection: null,
    axisMapping: { a: 'unknown', b: 'unknown', c: 'unknown' },
    worldUpIntent: null,
    horizontalOrientationIntent: null,
  },
  evidence: [],
  scanner: createDefaultScanner(),
})

function isValidAxisMapping(input: unknown): input is AxisMapping {
  if (!input || typeof input !== 'object') return false
  const mapping = input as Record<string, unknown>
  if (
    !(['a', 'b', 'c'] as const).every(
      (axis) =>
        typeof mapping[axis] === 'string' &&
        worldAxisLabels.includes(mapping[axis] as WorldAxisLabel),
    )
  ) {
    return false
  }
  return validAxisMappingCompletions(mapping as unknown as AxisMapping).length > 0
}

function isValidWorldUpIntent(input: unknown): boolean {
  if (input === undefined || input === null) return true
  if (typeof input !== 'object') return false
  const intent = input as Record<string, unknown>
  const surfaceKind = String(intent.surfaceKind)
  const edgeIsValid = ['top', 'right', 'bottom', 'left'].includes(
    String(intent.edge),
  )
  return (
    typeof intent.faceId === 'string' &&
    ['top', 'bottom', 'side'].includes(surfaceKind) &&
    (surfaceKind === 'side' ? edgeIsValid : intent.edge === null)
  )
}

function isValidHorizontalOrientationIntent(input: unknown): boolean {
  if (input === undefined || input === null) return true
  if (typeof input !== 'object') return false
  const intent = input as Record<string, unknown>
  return (
    isSignedUnitAxis(intent.localDirection) &&
    ['north', 'south', 'east', 'west'].includes(String(intent.direction))
  )
}

function worldUpOnlyMapping(mapping: AxisMapping): AxisMapping {
  const partial: AxisMapping = {
    a: 'unknown',
    b: 'unknown',
    c: 'unknown',
  }
  for (const axis of ['a', 'b', 'c'] as const) {
    if (mapping[axis].startsWith('y')) partial[axis] = mapping[axis]
  }
  return partial
}

function isPoint3(input: unknown): input is Point3 {
  if (!input || typeof input !== 'object') return false
  const point = input as Record<string, unknown>
  return ['x', 'y', 'z'].every(
    (axis) => typeof point[axis] === 'number' && Number.isFinite(point[axis]),
  )
}

function isSignedUnitAxis(input: unknown): input is Point3 {
  if (!isPoint3(input)) return false
  const components = [input.x, input.y, input.z]
  return (
    components.filter((value) => Math.abs(value) === 1).length === 1 &&
    components.filter((value) => value === 0).length === 2
  )
}

function mappingFromHorizontalOrientationIntent(
  scene: EditorDocument['scene'],
): AxisMapping | undefined {
  const localUp = localUpForWorldUpIntent(scene)
  const intent = scene.horizontalOrientationIntent
  return localUp && intent
    ? axisMappingFromUpAndHorizontal(
        scene,
        localUp,
        intent.localDirection,
        intent.direction,
      )
    : undefined
}

function isValidCommittedProjection(input: unknown): boolean {
  if (!input || typeof input !== 'object') return false
  const projection = input as Record<string, unknown>
  if (projection.kind === 'planar') {
    return (
      isPoint3(projection.origin) &&
      isPoint3(projection.uAxis) &&
      isPoint3(projection.vAxis) &&
      Array.isArray(projection.cornerLattice) &&
      projection.cornerLattice.length === 4 &&
      projection.cornerLattice.every(isPoint3) &&
      Array.isArray(projection.homography) &&
      projection.homography.length === 9 &&
      projection.homography.every(
        (value) => typeof value === 'number' && Number.isFinite(value),
      )
    )
  }
  return (
    projection.kind === 'camera' &&
    Array.isArray(projection.matrix) &&
    projection.matrix.length === 12 &&
    projection.matrix.every(
      (value) => typeof value === 'number' && Number.isFinite(value),
    ) &&
    typeof projection.rmsError === 'number' &&
    Number.isFinite(projection.rmsError) &&
    typeof projection.maxError === 'number' &&
    Number.isFinite(projection.maxError)
  )
}

function migrateEvidenceVariants(document: EditorDocument): void {
  const algorithm = document.scanner.textureAlgorithm
  const migrateValue = (
    evidence: FaceEvidence,
    faces: FaceDirection[],
    value: unknown,
  ): TextureVariant | undefined => {
    if (typeof value === 'number') {
      const profile = blockProfileMap.get(evidence.blockId)
      if (!profile) return undefined
      const mapped = faces
        .map((face) => semanticVariantFromLegacy(profile.modelFamily, face, value))
        .filter((variant): variant is TextureVariant => variant !== undefined)
      if (mapped.length === 0) return undefined
      const unique = new Set(mapped)
      return unique.size === 1 ? mapped[0] : undefined
    }
    return isTextureVariant(value) ? value : undefined
  }
  document.evidence.forEach((entry) => {
    const faces = possibleFacesForLocalNormal(
      document.scene.axisMapping,
      entry.localNormal,
      sceneLatticeParity(document.scene),
    )
    const legacySelected = entry.selectedVariant as unknown
    const selected = migrateValue(entry, faces, legacySelected)
    if (legacySelected !== undefined && selected === undefined) {
      entry.selectedVariant = undefined
      entry.reviewStatus = 'unlabeled'
    } else if (selected !== undefined) {
      entry.selectedVariant = selected
    }
    if (Array.isArray(entry.scores)) {
      let valid = true
      const migrated = entry.scores.map((score) => {
        const variant = migrateValue(entry, faces, score.variant)
        if (!variant) valid = false
        return variant ? { variant, score: score.score } : undefined
      })
      if (valid) {
        entry.scores = migrated as CandidateScore[]
      } else {
        entry.scores = undefined
        entry.confidence = undefined
        if (entry.reviewStatus !== 'confirmed') {
          entry.selectedVariant = undefined
          entry.reviewStatus = 'unlabeled'
        }
      }
    }
    entry.stateCount =
      sharedStatesForFaces(entry.blockId, faces, algorithm) ?? entry.stateCount
    if (
      entry.selectedVariant !== undefined &&
      !faces.some((face) =>
        variantsForFace(entry.blockId, face, algorithm).includes(entry.selectedVariant!),
      )
    ) {
      entry.selectedVariant = undefined
      entry.reviewStatus = 'unlabeled'
      entry.scores = undefined
      entry.confidence = undefined
    }
  })
}

export function normalizeEditorDocument(input: unknown): EditorDocument {
  const candidate = input as Record<string, unknown>
  const scanner = candidate.scanner as Record<string, unknown> | undefined
  const scene = candidate.scene as Record<string, unknown> | undefined
  const directions = scanner?.directions
  if (
    // The application intentionally supports the current schema in place; this
    // guard rejects stale axis labels and malformed direction sets rather than
    // silently migrating them.
    candidate.schemaVersion !== 1 ||
    typeof candidate.projectName !== 'string' ||
    !scene ||
    !isValidAxisMapping(scene.axisMapping) ||
    !isValidWorldUpIntent(scene.worldUpIntent) ||
    !isValidHorizontalOrientationIntent(scene.horizontalOrientationIntent) ||
    !Array.isArray(scene.faces) ||
    !Array.isArray(scene.observations) ||
    (scene.faces.length === 0
      ? scene.projection !== null
      : !isValidCommittedProjection(scene.projection)) ||
    !Array.isArray(directions) ||
    (candidate.animationTicks !== undefined &&
      (!candidate.animationTicks ||
        typeof candidate.animationTicks !== 'object' ||
        Array.isArray(candidate.animationTicks) ||
        Object.values(candidate.animationTicks).some(
          (tick) =>
            typeof tick !== 'number' ||
            !Number.isInteger(tick) ||
            tick < 1,
        ))) ||
    new Set(directions).size !== directions.length ||
    directions.some(
      (direction) =>
        typeof direction !== 'number' ||
        !searchDirections.includes(direction as SearchDirection),
    ) ||
    (candidate.anchorFaceId !== null &&
      typeof candidate.anchorFaceId !== 'string')
  ) {
    throw new Error('This project uses an unsupported document schema.')
  }
  const normalized = structuredClone(input as EditorDocument)
  normalized.offsets = offsetEvidenceListSchema.parse(normalized.offsets ?? [])
  if (normalized.resourcePack) normalized.resourcePack = resourcePackSchema.parse(normalized.resourcePack)
  normalized.scene.worldUpIntent ??= null
  normalized.scene.horizontalOrientationIntent ??= null
  if (
    normalized.scanner.compassSource !== 'arrows' &&
    normalized.scanner.compassSource !== 'texture'
  ) {
    normalized.scanner.compassSource = normalized.scanner.compassResolved
      ? (normalized.scene.horizontalOrientationIntent ? 'arrows' : null)
      : null
  }
  if (
    normalized.scanner.textureDirection !== 0 &&
    normalized.scanner.textureDirection !== 90 &&
    normalized.scanner.textureDirection !== 180 &&
    normalized.scanner.textureDirection !== 270
  ) {
    normalized.scanner.textureDirection = null
  }
  const defaults = createDefaultScanner()
  // Convert the old exclusive mode and its X/Z bounds once, then drop them.
  const { crackMode, offsetBounds, ...migratedScanner } = normalized.scanner as ScannerSettings & {
    crackMode?: 'texture-rotations' | 'block-offsets'
    offsetBounds?: Partial<ScannerSettings['bounds']>
  }
  const legacyOffsets = migratedScanner.textureEnabled === undefined && crackMode === 'block-offsets'
  const migratedAlgorithm =
    (migratedScanner as unknown as { textureAlgorithm?: TextureAlgorithm })
      .textureAlgorithm ?? defaults.textureAlgorithm
  const migratedExportFormat = (
    migratedScanner as unknown as { exportFormat?: unknown }
  ).exportFormat
  const exportFormat = ['v1', 'v2-toml', 'v2-json'].includes(
    migratedExportFormat as string,
  )
    ? (migratedExportFormat as ScannerSettings['exportFormat'])
    : defaults.exportFormat
  const migratedJavaAlgorithm = (
    migratedScanner as unknown as { javaTextureAlgorithm?: unknown }
  ).javaTextureAlgorithm
  const javaTextureAlgorithm =
    textureAlgorithms.includes(migratedJavaAlgorithm as TextureAlgorithm) &&
    migratedJavaAlgorithm !== 'Bedrock'
      ? (migratedJavaAlgorithm as TextureAlgorithm)
      : migratedAlgorithm !== 'Bedrock'
        ? migratedAlgorithm
        : defaults.javaTextureAlgorithm
  // Current-format fields default independently so existing project bundles
  // remain usable without interpreting superseded scanner settings.
  normalized.scanner = {
    ...defaults,
    ...migratedScanner,
    textureEnabled: migratedScanner.textureEnabled ?? !legacyOffsets,
    offsetsEnabled: migratedScanner.offsetsEnabled ?? legacyOffsets,
    javaTextureAlgorithm,
    exportFormat,
    gameVersion: typeof migratedScanner.gameVersion === 'string' &&
      migratedScanner.gameVersion.trim()
      ? migratedScanner.gameVersion
      : defaultGameVersionForAlgorithm(migratedAlgorithm),
    bounds: { ...defaults.bounds, ...normalized.scanner.bounds,
      ...(legacyOffsets ? offsetBounds : {}) },
    cpuTileSize: { ...defaults.cpuTileSize, ...normalized.scanner.cpuTileSize },
    gpuTileSize: { ...defaults.gpuTileSize, ...normalized.scanner.gpuTileSize },
  }
  migrateEvidenceVariants(normalized)
  const parity = sceneLatticeParity(normalized.scene)
  const mappingWasComplete = (['a', 'b', 'c'] as const).every(
    (axis) => normalized.scene.axisMapping[axis] !== 'unknown',
  )
  const intent = normalized.scene.worldUpIntent
  const referenceFace = intent
    ? normalized.scene.faces.find((face) => face.id === intent.faceId)
    : undefined
  const localUp = localUpForWorldUpIntent(normalized.scene, intent)
  const horizontalMapping = mappingFromHorizontalOrientationIntent(
    normalized.scene,
  )
  const automaticMapping =
    referenceFace && localUp
      ? automaticAxisMappingForUp(normalized.scene, referenceFace, localUp)
      : undefined
  const mappingIsInvalid =
    mappingWasComplete &&
    !isAxisMappingComplete(normalized.scene.axisMapping, parity)
  const replacementMapping =
    horizontalMapping ??
    (mappingIsInvalid
      ? automaticMapping ?? worldUpOnlyMapping(normalized.scene.axisMapping)
      : !mappingWasComplete && automaticMapping
        ? automaticMapping
        : undefined)
  if (
    replacementMapping &&
    (['a', 'b', 'c'] as const).some(
      (axis) => normalized.scene.axisMapping[axis] !== replacementMapping[axis],
    )
  ) {
    // Rebuild camera-inconsistent legacy mappings and upgrade planar projects
    // that stored only UP before homography parity was supported.
    normalized.scene.axisMapping = replacementMapping
    normalized.scanner.compassResolved = horizontalMapping !== undefined
    normalized.scanner.directions = horizontalMapping
      ? [0]
      : [...searchDirections]
    normalized.evidence.forEach((entry) => {
      entry.stateCount = evidenceStateCount(normalized, entry) ?? 4
      entry.selectedVariant = undefined
      entry.reviewStatus = 'unlabeled'
      entry.scores = undefined
      entry.confidence = undefined
    })
  }
  normalized.scanner.compassResolved =
    horizontalMapping !== undefined ||
    (Boolean(normalized.scanner.compassResolved) &&
      isAxisMappingComplete(
        normalized.scene.axisMapping,
        sceneLatticeParity(normalized.scene),
      ))
  if (normalized.scanner.compassResolved) {
    normalized.scanner.directions = [0]
  }
  normalized.evidence.forEach((entry) => {
    if (['grass_block', 'lily_pad'].includes(entry.blockId) && !entry.blockSettings?.grassTint) {
      entry.blockSettings = {
        ...entry.blockSettings,
        grassTint: { ...defaultGrassTintSettings },
      }
    }
  })
  return normalized
}

interface AnalysisResult {
  evidenceId: string
  scores: CandidateScore[]
  confidence: number
}

function syncProposalToThreshold(entry: FaceEvidence, threshold: number): void {
  if (!entry.scores?.length) return
  const qualifies = (entry.confidence ?? 0) >= threshold
  // Automatic analysis remains a proposal until explicit confirmation.
  entry.selectedVariant = qualifies ? entry.scores[0].variant : undefined
  entry.reviewStatus = qualifies ? 'proposed' : 'unlabeled'
}

function syncUnconfirmedProposals(document: EditorDocument): void {
  document.evidence
    .filter((entry) => entry.reviewStatus !== 'confirmed')
    .forEach((entry) =>
      syncProposalToThreshold(entry, document.scanner.confidenceThreshold),
    )
}

function evidenceFaces(
  document: EditorDocument,
  evidence: FaceEvidence,
): FaceDirection[] {
  return possibleFacesForLocalNormal(
    document.scene.axisMapping,
    evidence.localNormal,
    sceneLatticeParity(document.scene),
  )
}

function evidenceStateCount(
  document: EditorDocument,
  evidence: FaceEvidence,
): 2 | 4 | undefined {
  // A partial axis mapping may represent several world faces; evidence remains
  // editable only when those possibilities agree on two- versus four-state.
  return sharedStatesForFaces(
    evidence.blockId,
    evidenceFaces(document, evidence),
    document.scanner.textureAlgorithm,
  )
}

function createDefaultEvidence(document: EditorDocument, face: MeshFace): FaceEvidence {
  const faces = possibleFacesForLocalNormal(
    document.scene.axisMapping,
    face.normal,
    sceneLatticeParity(document.scene),
  )
  return {
    id: face.id,
    faceId: face.id,
    latticeCoordinate: blockCoordinateForFace(face),
    localNormal: face.normal,
    blockId: 'deepslate',
    stateCount:
      sharedStatesForFaces(
        'deepslate',
        faces,
        document.scanner.textureAlgorithm,
      ) ?? 4,
    reviewStatus: 'unlabeled',
    blockSettings: {},
  }
}

function createInheritedEvidence(
  document: EditorDocument,
  face: MeshFace,
  source?: FaceEvidence,
): FaceEvidence {
  const evidence = createDefaultEvidence(document, face)
  if (!source) return evidence

  // An extrusion reveals a new face, so its profile follows the source block
  // while its variant and any derived analysis remain unreviewed.
  evidence.blockId = source.blockId
  evidence.blockSettings = structuredClone(source.blockSettings ?? {})
  evidence.stateCount =
    sharedStatesForFaces(
      source.blockId,
      evidenceFaces(document, evidence),
      document.scanner.textureAlgorithm,
    ) ?? evidence.stateCount
  return evidence
}

export function evidenceWorldCoordinate(
  document: EditorDocument,
  evidence: FaceEvidence,
): Point3 | undefined {
  return mappedAnchorOffset(
    document.scene,
    document.anchorFaceId,
    evidence.latticeCoordinate,
  )
}

function pruneGeometry(document: EditorDocument): void {
  const faceIds = new Set(document.scene.faces.map((face) => face.id))
  document.evidence = document.evidence.filter((entry) => faceIds.has(entry.faceId))
  if (document.anchorFaceId && !faceIds.has(document.anchorFaceId)) {
    // An anchor cannot outlive the face that identifies its owning block.
    document.anchorFaceId = null
  }
  if (document.scene.faces.length === 0) {
    document.scene.observations = []
    document.scene.projection = null
    document.scene.axisMapping = { a: 'unknown', b: 'unknown', c: 'unknown' }
    document.scene.worldUpIntent = null
    document.scene.horizontalOrientationIntent = null
    document.scanner.compassResolved = false
  } else if (
    document.scene.worldUpIntent &&
    !faceIds.has(document.scene.worldUpIntent.faceId)
  ) {
    document.scene.worldUpIntent = null
    document.scene.horizontalOrientationIntent = null
  }
}

type FaceTab = 'selection' | 'review'

interface EditorState {
  selectedOffsetId: string | null
  offsetOpacity: number
  offsetYOcclusion: boolean
  selectOffset: (id: string | null) => void
  setOffsetOpacity: (opacity: number) => void
  setOffsetYOcclusion: (enabled: boolean) => void
  addOffset: (entry: BlockOffsetEvidence) => void
  updateOffset: (id: string, patch: Partial<BlockOffsetEvidence>) => void
  deleteOffset: (id: string) => void
  confirmOffset: (id: string) => void
  document: EditorDocument
  step: EditorStep
  faceTab: FaceTab
  tool: EditorTool
  orientationDraft: OrientationDraft | null
  selectedEdges: SelectedEdge[]
  selectedEvidenceIds: string[]
  hoveredEvidenceId: string | null
  past: EditorDocument[]
  future: EditorDocument[]
  setStep: (step: EditorStep) => void
  setFaceTab: (tab: FaceTab) => void
  setTool: (tool: EditorTool) => void
  selectEdge: (edge: SelectedEdge, additive: boolean) => void
  clearSelectedEdges: () => void
  inspectEvidence: (evidenceId: string) => void
  loadDocument: (document: unknown) => void
  replaceImage: (image: EditorDocument['image']) => void
  addBaseFaces: (
    corners: [Point2, Point2, Point2, Point2],
    columns?: number,
    rows?: number,
  ) => void
  moveObservation: (id: string, point: Point2) => void
  deleteObservation: (id: string) => void
  upsertObservation: (lattice: Point3, point: Point2) => void
  extrudeSelectedEdges: (point: Point2, secondPoint?: Point2) => void
  deleteFace: (faceId: string) => void
  deleteSelectedFaces: () => void
  flipSelectedFaces: () => void
  startUpOrientation: () => void
  startHorizontalOrientation: () => void
  setOrientationFace: (faceId: string) => void
  setOrientationSurfaceKind: (kind: OrientationSurfaceKind) => void
  setOrientationEdge: (edge: FaceEdge) => void
  setOrientationHorizontalDirection: (direction: FaceDirection) => void
  lockTextureDirection: (rotation: SearchDirection, faceKind?: 'top' | 'bottom') => void
  clearTextureDirection: () => void
  cancelOrientation: () => void
  setAnchorFace: (faceId: string) => void
  selectFace: (faceId: string, additive: boolean) => void
  selectFaces: (faceIds: string[], additive: boolean) => void
  setHoveredEvidence: (evidenceId: string | null) => void
  selectAllFaces: () => void
  clearSelection: () => void
  setBlockForSelection: (blockId: string) => void
  updateBlockSettingsForSelection: (patch: Partial<BlockSettings>) => void
  setAnimationTick: (blockId: string, tick: number) => void
  setResourcePack: (pack: ResourcePackSettings) => void
  setVariant: (evidenceId: string, variant: TextureVariant) => void
  setEvidenceStatus: (
    evidenceIds: string[],
    status: 'confirmed' | 'unlabeled',
  ) => void
  toggleEvidenceConfirmation: (evidenceId: string) => void
  applyAnalysisResults: (results: AnalysisResult[]) => void
  acceptProposed: () => void
  clearReviewQueue: () => void
  updateScanner: (patch: Partial<ScannerSettings>) => void
  updateBounds: (patch: Partial<ScannerSettings['bounds']>) => void
  setWebSearchCheckpoint: (checkpoint: WebSearchCheckpoint | null) => void
  setProjectName: (name: string) => void
  undo: () => void
  redo: () => void
  resetProject: () => void
}

function mutateDocument(
  state: EditorState,
  mutator: (document: EditorDocument) => void,
): Pick<EditorState, 'document' | 'past' | 'future'> {
  // Pack assets are immutable and can be large. Keep them shared across edits
  // and undo snapshots; setResourcePack replaces the entire validated value.
  const { resourcePack, ...content } = state.document
  const next: EditorDocument = structuredClone(content)
  if (resourcePack) next.resourcePack = resourcePack
  mutator(next)
  return {
    document: next,
    // Bound memory use while retaining a useful editing history.
    past: [...state.past.slice(-59), state.document],
    future: [],
  }
}

function offsetEditorStateForEdition(state: EditorState, document: EditorDocument) {
  if (document.scanner.textureAlgorithm !== 'Bedrock') return {}
  return {
    step: state.step === 'offsets' ? 'faces' as const : state.step,
    selectedOffsetId: null,
  }
}

function removeFaces(document: EditorDocument, ids: Set<string>): void {
  document.scene.faces = document.scene.faces.filter((face) => !ids.has(face.id))
  pruneGeometry(document)
  if (document.scene.projection?.kind !== 'camera') return

  // A face edit can reduce a calibrated mesh to a different single plane.
  // Keep all dots and world orientation intact, but use dots on that surviving
  // plane to replace the no-longer-needed camera solve.
  const planar = planarProjectionForCoplanarFaces(
    document.scene.faces,
    document.scene.observations,
  )
  if (planar) {
    document.scene.observations = planar.observations
    document.scene.projection = planar.projection
    reconcilePersistedOrientation(document)
  }
}

function applyAxisMapping(
  document: EditorDocument,
  mapping: AxisMapping,
  compassResolved: boolean,
  invalidateEvidence = true,
): void {
  const mappingChanged = (['a', 'b', 'c'] as const).some(
    (axis) => document.scene.axisMapping[axis] !== mapping[axis],
  )
  document.scene.axisMapping = mapping
  document.scanner.compassResolved =
    compassResolved &&
    isAxisMappingComplete(mapping, sceneLatticeParity(document.scene))
  document.scanner.directions = compassResolved
    ? [0]
    : [...searchDirections]
  if (!mappingChanged || !invalidateEvidence) return
  // World direction determines face support, crop orientation, and variant
  // meaning. Any mapping change invalidates all derived analysis together.
  document.evidence.forEach((entry) => {
    entry.stateCount = evidenceStateCount(document, entry) ?? 4
    entry.selectedVariant = undefined
    entry.reviewStatus = 'unlabeled'
    entry.scores = undefined
    entry.confidence = undefined
  })
}

interface EvidenceVisualOrientation {
  face: FaceDirection
  corners: [Point3, Point3, Point3, Point3]
}

function evidenceVisualOrientations(
  document: EditorDocument,
): Map<string, EvidenceVisualOrientation | undefined> {
  const orientations = new Map<
    string,
    EvidenceVisualOrientation | undefined
  >()
  document.evidence.forEach((entry) => {
    const face = document.scene.faces.find(
      (candidate) => candidate.id === entry.faceId,
    )
    const worldFace = faceForLocalNormal(
      document.scene.axisMapping,
      entry.localNormal,
    )
    const corners = face
      ? worldAlignedFaceCorners(document.scene, face)
      : undefined
    orientations.set(
      entry.id,
      worldFace && corners ? { face: worldFace, corners } : undefined,
    )
  })
  return orientations
}

function sameVisualOrientation(
  left: EvidenceVisualOrientation | undefined,
  right: EvidenceVisualOrientation | undefined,
): boolean {
  return Boolean(
    left &&
      right &&
      left.face === right.face &&
      left.corners.every((corner, index) => same3(corner, right.corners[index])),
  )
}

function reconcilePersistedOrientation(
  document: EditorDocument,
  invalidateEvidence = true,
): void {
  const parity = sceneLatticeParity(document.scene)
  const keepConfirmedMapping =
    document.scanner.compassResolved &&
    isAxisMappingComplete(document.scene.axisMapping, parity)
  const horizontalMapping = mappingFromHorizontalOrientationIntent(document.scene)
  const intent = document.scene.worldUpIntent
  const localUp = localUpForWorldUpIntent(document.scene, intent)
  const referenceFace = intent
    ? document.scene.faces.find((face) => face.id === intent.faceId)
    : undefined
  const automaticMapping =
    localUp && referenceFace
      ? automaticAxisMappingForUp(document.scene, referenceFace, localUp)
      : undefined
  const mapping =
    horizontalMapping ??
    (keepConfirmedMapping
      ? document.scene.axisMapping
      : automaticMapping ?? worldUpOnlyMapping(document.scene.axisMapping))

  applyAxisMapping(
    document,
    mapping,
    horizontalMapping !== undefined || keepConfirmedMapping,
    invalidateEvidence,
  )
}

function reconcileCameraFacingGeometry(
  document: EditorDocument,
  previousOrientations: Map<string, EvidenceVisualOrientation | undefined>,
): void {
  if (document.scene.projection?.kind !== 'camera') return
  const changedFaceIds = new Set<string>()
  document.scene.faces.forEach((face) => {
    const normal = cameraFacingNormal(document.scene, face)
    if (same3(normal, face.normal)) return
    face.normal = normal
    changedFaceIds.add(face.id)
  })

  document.evidence
    .filter((entry) => changedFaceIds.has(entry.faceId))
    .forEach((entry) => {
      const face = document.scene.faces.find(
        (candidate) => candidate.id === entry.faceId,
      )
      if (!face) return
      entry.latticeCoordinate = blockCoordinateForFace(face)
      entry.localNormal = face.normal
    })

  // Compare the complete pre/post interpretation below so compensating normal
  // and mapping flips do not discard evidence for an unchanged visible face.
  reconcilePersistedOrientation(document, false)

  const currentOrientations = evidenceVisualOrientations(document)
  document.evidence.forEach((entry) => {
    entry.stateCount = evidenceStateCount(document, entry) ?? 4
    if (
      !previousOrientations.has(entry.id) ||
      sameVisualOrientation(
        previousOrientations.get(entry.id),
        currentOrientations.get(entry.id),
      )
    ) {
      return
    }
    entry.selectedVariant = undefined
    entry.reviewStatus = 'unlabeled'
    entry.scores = undefined
    entry.confidence = undefined
  })
}

export const useEditorStore = create<EditorState>((set) => ({
  document: createEmptyDocument(),
  step: 'grid',
  faceTab: 'selection',
  tool: 'select',
  orientationDraft: null,
  selectedEdges: [],
  selectedEvidenceIds: [],
  hoveredEvidenceId: null,
  past: [],
  future: [],
  selectedOffsetId: null,
  offsetOpacity: 0.7,
  offsetYOcclusion: true,
  selectOffset: (selectedOffsetId) => set((state) => ({
    selectedOffsetId,
    // A decoration handle and mesh geometry use the same delete shortcut.
    // Keep their selections exclusive so the shortcut always has one target.
    selectedEdges: selectedOffsetId ? [] : state.selectedEdges,
    selectedEvidenceIds: selectedOffsetId ? [] : state.selectedEvidenceIds,
  })),
  setOffsetOpacity: (offsetOpacity) => set({ offsetOpacity }),
  setOffsetYOcclusion: (offsetYOcclusion) => set({ offsetYOcclusion }),
  addOffset: (entry) => set((state) => {
    if (offsetReadiness(state.document)) return state
    const parsed = offsetEvidenceSchema.parse(entry)
    return { ...mutateDocument(state, (document) => { (document.offsets ??= []).push(parsed) }), selectedOffsetId: parsed.id }
  }),
  updateOffset: (id, patch) => set((state) => {
    if (offsetReadiness(state.document) || !state.document.offsets?.some((entry) => entry.id === id)) return state
    return mutateDocument(state, (document) => {
      document.offsets = document.offsets!.map((entry) => entry.id === id
        ? offsetEvidenceSchema.parse({ ...entry, ...patch, id, confirmedBasis: undefined }) : entry)
    })
  }),
  deleteOffset: (id) => set((state) => ({
    ...mutateDocument(state, (document) => { document.offsets = document.offsets?.filter((entry) => entry.id !== id) }),
    selectedOffsetId: state.selectedOffsetId === id ? null : state.selectedOffsetId,
  })),
  confirmOffset: (id) => set((state) => {
    if (offsetReadiness(state.document)) return state
    return mutateDocument(state, (document) => {
      const entry = document.offsets?.find((entry) => entry.id === id)
      if (entry) entry.confirmedBasis = offsetBasis(document)
    })
  }),
  // Workflow stages change the inspector, not which canvas operation is
  // available. This lets an analyst correct geometry while aligning offsets.
  setStep: (step) => set((state) =>
    step === 'offsets' && state.document.scanner.textureAlgorithm === 'Bedrock' ? state : { step },
  ),
  setFaceTab: (faceTab) => set({ faceTab }),
  setTool: (tool) =>
    set((state) => {
      const hasProjection = state.document.scene.projection !== null
      if ((tool === 'anchor' || tool === 'orient') && !hasProjection) return state
      return {
        tool:
          tool === 'extrude' && state.selectedEdges.length === 0
            ? 'select'
            : tool,
      }
    }),
  selectEdge: (edge, additive) =>
    set((state) => {
      const geometry = selectedEdgeGeometry(state.document.scene, edge)
      if (!geometry) return state
      if (!additive) return { selectedEdges: [edge], selectedOffsetId: null }

      const key = meshEdgeKey(geometry.start, geometry.end)
      const selectedIndex = state.selectedEdges.findIndex((selection) => {
        const selected = selectedEdgeGeometry(state.document.scene, selection)
        return selected && meshEdgeKey(selected.start, selected.end) === key
      })
      if (selectedIndex >= 0) {
        return {
          selectedEdges: state.selectedEdges.filter((_, index) => index !== selectedIndex),
          selectedOffsetId: null,
        }
      }
      const connected =
        state.selectedEdges.length === 0 ||
        state.selectedEdges.some((selection) => {
          const selected = selectedEdgeGeometry(state.document.scene, selection)
          return (
            selected &&
            [selected.start, selected.end].some((left) =>
              [geometry.start, geometry.end].some((right) => same3(left, right)),
            )
          )
        })
      // Extrusion selections form one connected chain. Starting on a separate
      // component replaces the chain instead of creating ambiguous endpoints.
      return {
        selectedEdges: connected ? [...state.selectedEdges, edge] : [edge],
        selectedOffsetId: null,
      }
    }),
  clearSelectedEdges: () => set({ selectedEdges: [] }),
  inspectEvidence: (evidenceId) =>
    set((state) => {
      if (!state.document.evidence.some((entry) => entry.id === evidenceId)) return state
      return {
        selectedEvidenceIds: [evidenceId],
        selectedEdges: [],
        step: 'faces' as EditorStep,
        faceTab: 'selection' as FaceTab,
      }
    }),
  loadDocument: (input) => {
    const document = normalizeEditorDocument(input)
    syncUnconfirmedProposals(document)
    set({
      document,
      selectedOffsetId: null,
      past: [],
      future: [],
      faceTab: 'selection',
      selectedEvidenceIds: [],
      selectedEdges: [],
      orientationDraft: null,
      step: 'grid',
      tool: document.scene.faces.length > 0 ? 'select' : 'plane',
    })
  },
  replaceImage: (image) =>
    set((state) => ({
      ...mutateDocument(state, (document) => {
        document.image = image
        // Geometry and evidence are image-space observations and cannot be
        // carried onto a different screenshot.
        document.scene.faces = []
        document.scene.observations = []
        document.scene.projection = null
        document.scene.axisMapping = {
          a: 'unknown',
          b: 'unknown',
          c: 'unknown',
        }
        document.scene.worldUpIntent = null
        document.scene.horizontalOrientationIntent = null
        document.evidence = []
        document.offsets = []
        document.anchorFaceId = null
        document.scanner.compassResolved = false
      }),
      selectedEdges: [],
      selectedEvidenceIds: [],
      orientationDraft: null,
      step: 'grid',
      faceTab: 'selection',
      tool: 'plane',
    })),
  addBaseFaces: (corners, columns = 4, rows = 4) =>
    set((state) => {
      if (state.document.scene.faces.length > 0 || state.document.scene.projection) {
        return state
      }
      return {
        ...mutateDocument(state, (document) => {
          document.scene = createPlanarScene(
            columns,
            rows,
            corners,
            crypto.randomUUID(),
          )
          document.evidence = []
          document.anchorFaceId = document.scene.faces[0]?.id ?? null
          document.scanner.compassResolved = false
        }),
        selectedEdges: [],
        selectedEvidenceIds: [],
        orientationDraft: null,
        tool: 'select' as EditorTool,
      }
    }),
  moveObservation: (id, point) =>
    set((state) =>
      mutateDocument(state, (document) => {
        // The canvas renders transient drag positions; this call occurs once
        // on drag end and records the final calibration as one history entry.
        const observation = document.scene.observations.find((entry) => entry.id === id)
        if (!observation) return
        observation.image = point
        document.scene.projection = refitProjection(document.scene)
      }),
    ),
  deleteObservation: (id) =>
    set((state) => {
      const observations = state.document.scene.observations
      // A planar solve needs four paired anchors and a 3D camera needs six.
      // Never leave a solved camera with fewer observations than its fit
      // requires.
      const minimumObservations =
        state.document.scene.projection?.kind === 'camera' ? 6 : 4
      if (
        observations.length <= minimumObservations ||
        !observations.some((observation) => observation.id === id)
      ) {
        return state
      }
      return mutateDocument(state, (document) => {
        document.scene.observations = document.scene.observations.filter(
          (observation) => observation.id !== id,
        )
        document.scene.projection = refitProjection(document.scene)
      })
    }),
  upsertObservation: (lattice, point) =>
    set((state) =>
      mutateDocument(state, (document) => {
        const existing = document.scene.observations.find((entry) =>
          same3(entry.lattice, lattice),
        )
        if (existing) existing.image = point
        else {
          document.scene.observations.push({
            id: crypto.randomUUID(),
            lattice,
            image: point,
            weight: 1,
          })
        }
        document.scene.projection = refitProjection(document.scene)
      }),
    ),
  extrudeSelectedEdges: (point) =>
    set((state) => {
      if (state.selectedEdges.length === 0) return state
      const extrusion = chooseEdgeExtrusion(
        state.document.scene,
        state.selectedEdges,
        point,
      )
      const projection = projectionInfo(state.document.scene)
      const planarCamera =
        projection.resolvedAxes === 3 || !extrusion?.createsAxis
          ? undefined
          : initialCameraForPlanarExtrusion(
              state.document.scene,
              state.selectedEdges,
              extrusion.axis,
              extrusion.blocks,
              point,
            )
      if (!extrusion) return state
      const extrusionScene = planarCamera
        ? { ...state.document.scene, projection: planarCamera.projection }
        : state.document.scene
      const faces = createEdgeExtrusionFaces(
        extrusionScene,
        state.selectedEdges,
        extrusion.axis,
        extrusion.blocks,
        () => crypto.randomUUID(),
      )
      if (faces.length === 0) return state
      // Edge selection is ordered. Use the first selected source with evidence
      // for a predictable result when an extrusion spans differently labeled
      // blocks; untouched source faces retain the default profile.
      const sourceEvidence = state.selectedEdges
        .map((selection) =>
          state.document.evidence.find(
            (evidence) => evidence.faceId === selection.faceId,
          ),
        )
        .find((evidence) => evidence !== undefined)
      const previousOrientations = evidenceVisualOrientations(state.document)
      const outerEdges = faces
        .filter((_, index) => index % extrusion.blocks === extrusion.blocks - 1)
        .flatMap((face) => {
          const edge = outerEdgeForExtrusion(face, extrusion.axis)
          return edge ? [{ faceId: face.id, edge }] : []
        })
      return {
        ...mutateDocument(state, (document) => {
          document.scene.faces.push(...faces)
          document.evidence.push(
            ...faces.map((face) =>
              createInheritedEvidence(document, face, sourceEvidence),
            ),
          )
          if (
            projectionInfo(document.scene).resolvedAxes < 3 &&
            planarCamera
          ) {
            planarCamera.endpoints.forEach((endpoint, index) => {
              document.scene.observations.push({
                id: crypto.randomUUID(),
                lattice: endpoint,
                image: planarCamera.images[index],
                weight: 1,
              })
            })
            document.scene.projection = planarCamera.projection
            reconcileCameraFacingGeometry(document, previousOrientations)
            document.anchorFaceId ??= document.scene.faces[0]?.id ?? null
          }
        }),
        selectedEdges: outerEdges,
        tool: 'select' as EditorTool,
      }
    }),
  deleteFace: (faceId) =>
    set((state) => ({
      ...mutateDocument(state, (document) => removeFaces(document, new Set([faceId]))),
      selectedEdges: state.selectedEdges.filter((edge) => edge.faceId !== faceId),
      selectedEvidenceIds: state.selectedEvidenceIds.filter((id) => id !== faceId),
    })),
  deleteSelectedFaces: () =>
    set((state) => {
      if (state.selectedEvidenceIds.length === 0) return state
      const ids = new Set(state.selectedEvidenceIds)
      return {
        ...mutateDocument(state, (document) => removeFaces(document, ids)),
        selectedEdges: state.selectedEdges.filter((edge) => !ids.has(edge.faceId)),
        selectedEvidenceIds: [],
      }
    }),
  flipSelectedFaces: () =>
    set((state) => {
      if (state.selectedEvidenceIds.length === 0) return state
      return mutateDocument(state, (document) => {
        const flippedIds = new Set<string>()
        state.selectedEvidenceIds.forEach((selectedId) => {
          if (flippedIds.has(selectedId)) return
          const selectedFace = document.scene.faces.find(
            (face) => face.id === selectedId,
          )
          if (!selectedFace) return
          const targetNormal = negate3(selectedFace.normal)
          const connectedIds = flatConnectedFaceIds(
            document.scene.faces,
            selectedId,
          )
          document.scene.faces
            // Flip the entire coplanar component so adjacent unit faces retain
            // a consistent visible side.
            .filter((face) => connectedIds.has(face.id))
            .forEach((face) => {
              face.normal = targetNormal
              flippedIds.add(face.id)
            })
        })
        document.evidence
          .filter((entry) => flippedIds.has(entry.faceId))
          .forEach((entry) => {
            const face = document.scene.faces.find(
              (candidate) => candidate.id === entry.faceId,
            )
            if (!face) return
            entry.latticeCoordinate = blockCoordinateForFace(face)
            entry.localNormal = face.normal
            entry.selectedVariant = undefined
            entry.reviewStatus = 'unlabeled'
            entry.scores = undefined
            entry.confidence = undefined
          })
        reconcilePersistedOrientation(document)
      })
    }),
  startUpOrientation: () =>
    set((state) => {
      if (!state.document.scene.projection || state.document.scene.faces.length === 0) {
        return state
      }
      const selectedFaceIds = state.selectedEvidenceIds.filter((id) =>
        state.document.scene.faces.some((face) => face.id === id),
      )
      return {
        orientationDraft: {
          mode: 'up',
          faceId: selectedFaceIds.length === 1 ? selectedFaceIds[0] : null,
          surfaceKind: null,
          edge: null,
        },
        selectedEdges: [],
        selectedEvidenceIds: [],
        tool: 'orient' as EditorTool,
      }
    }),
  startHorizontalOrientation: () =>
    set((state) => {
      if (
        !state.document.scene.projection ||
        !isWorldUpResolved(state.document.scene.axisMapping) ||
        sceneLatticeParity(state.document.scene) === undefined
      ) {
        return state
      }
      const selectedFaceIds = state.selectedEvidenceIds.filter((id) =>
        state.document.scene.faces.some((face) => face.id === id),
      )
      return {
        orientationDraft: {
          mode: 'horizontal',
          faceId: selectedFaceIds.length === 1 ? selectedFaceIds[0] : null,
          surfaceKind: null,
          edge: null,
        },
        selectedEdges: [],
        selectedEvidenceIds: [],
        tool: 'orient' as EditorTool,
      }
    }),
  setOrientationFace: (faceId) =>
    set((state) =>
      state.orientationDraft &&
      state.document.scene.faces.some((face) => face.id === faceId)
        ? {
            orientationDraft: {
              mode: state.orientationDraft.mode,
              faceId,
              surfaceKind: null,
              edge: null,
            },
          }
        : state,
    ),
  setOrientationSurfaceKind: (surfaceKind) =>
    set((state) => {
      const draft = state.orientationDraft
      if (draft?.mode !== 'up' || !draft.faceId) return state
      const face = state.document.scene.faces.find(
        (candidate) => candidate.id === draft.faceId,
      )
      if (!face) return state
      if (surfaceKind === 'side') {
        return {
          orientationDraft: { ...draft, surfaceKind, edge: null },
        }
      }
      const localUp = localUpForSurfaceKind(face, surfaceKind)
      const mapping = localUp
        ? automaticAxisMappingForUp(state.document.scene, face, localUp)
        : undefined
      if (!mapping) return state
      return {
        ...mutateDocument(state, (document) => {
          document.scene.worldUpIntent = {
            faceId: face.id,
            surfaceKind,
            edge: null,
          }
          document.scene.horizontalOrientationIntent = null
          applyAxisMapping(document, mapping, false)
        }),
        orientationDraft: null,
        tool: 'select' as EditorTool,
      }
    }),
  setOrientationEdge: (edge) =>
    set((state) => {
      const draft = state.orientationDraft
      if (!draft?.faceId) return state
      const face = state.document.scene.faces.find(
        (candidate) => candidate.id === draft.faceId,
      )
      if (!face) return state
      const arrow = orientationEdgeGeometry(face, edge)
      if (draft.mode === 'horizontal') {
        const localUp = localVectorForWorld(
          state.document.scene.axisMapping,
          { x: 0, y: 1, z: 0 },
        )
        if (!localUp || Math.abs(dot3(localUp, arrow.direction)) > 1e-8) {
          return state
        }
        return { orientationDraft: { ...draft, edge } }
      }
      if (draft.surfaceKind !== 'side') return state
      const mapping = automaticAxisMappingForUp(
        state.document.scene,
        face,
        arrow.direction,
      )
      if (!mapping) return state
      return {
        ...mutateDocument(state, (document) => {
          document.scene.worldUpIntent = {
            faceId: face.id,
            surfaceKind: 'side',
            edge,
          }
          document.scene.horizontalOrientationIntent = null
          applyAxisMapping(document, mapping, false)
        }),
        orientationDraft: null,
        tool: 'select' as EditorTool,
      }
    }),
  setOrientationHorizontalDirection: (horizontalDirection) =>
    set((state) => {
      if (horizontalDirection === 'up' || horizontalDirection === 'down') {
        return state
      }
      const draft = state.orientationDraft
      if (draft?.mode !== 'horizontal' || !draft.faceId || !draft.edge) {
        return state
      }
      const face = state.document.scene.faces.find(
        (candidate) => candidate.id === draft.faceId,
      )
      const localUp = localVectorForWorld(
        state.document.scene.axisMapping,
        { x: 0, y: 1, z: 0 },
      )
      if (!face || !localUp) return state
      const arrow = orientationEdgeGeometry(face, draft.edge)
      const mapping = axisMappingFromUpAndHorizontal(
        state.document.scene,
        localUp,
        arrow.direction,
        horizontalDirection,
      )
      if (!mapping) return state
      return {
        ...mutateDocument(state, (document) => {
          document.scene.horizontalOrientationIntent = {
            localDirection: arrow.direction,
            direction: horizontalDirection,
          }
          document.scanner.compassSource = 'arrows'
          document.scanner.textureDirection = null
          applyAxisMapping(document, mapping, true)
        }),
        orientationDraft: null,
        tool: 'select' as EditorTool,
      }
    }),
  cancelOrientation: () =>
    set({ orientationDraft: null, tool: 'select' as EditorTool }),
  setAnchorFace: (faceId) =>
    set((state) => {
      if (!state.document.scene.projection) return state
      if (!state.document.scene.faces.some((face) => face.id === faceId)) {
        return state
      }
      if (state.document.anchorFaceId === faceId) {
        return { selectedEdges: [], tool: 'select' as EditorTool }
      }
      return {
        ...mutateDocument(state, (document) => {
          document.anchorFaceId = faceId
        }),
        selectedEdges: [],
        tool: 'select' as EditorTool,
      }
    }),
  selectFace: (faceId, additive) =>
    set((state) => {
      const face = state.document.scene.faces.find((entry) => entry.id === faceId)
      if (!face) return state
      const exists = state.document.evidence.some((entry) => entry.id === faceId)
      // Geometry selection lazily creates evidence; merely drawing faces does
      // not populate the export filter.
      const documentPatch = exists
        ? {}
        : mutateDocument(state, (document) => {
            document.evidence.push(createDefaultEvidence(document, face))
          })
      const selectedEvidenceIds = additive
        ? state.selectedEvidenceIds.includes(faceId)
          ? state.selectedEvidenceIds.filter((id) => id !== faceId)
          : [...state.selectedEvidenceIds, faceId]
        : [faceId]
      return {
        ...documentPatch,
        selectedEdges: [],
        selectedOffsetId: null,
        selectedEvidenceIds,
        faceTab: 'selection' as FaceTab,
      }
    }),
  selectFaces: (faceIds, additive) =>
    set((state) => {
      const validIds = state.document.scene.faces
        .map((face) => face.id)
        .filter((id) => faceIds.includes(id))
      const selectedEvidenceIds = additive
        ? [...new Set([...state.selectedEvidenceIds, ...validIds])]
        : validIds
      const missingFaces = state.document.scene.faces.filter(
        (face) => validIds.includes(face.id) &&
          !state.document.evidence.some((entry) => entry.id === face.id),
      )
      const unchanged =
        missingFaces.length === 0 &&
        selectedEvidenceIds.length === state.selectedEvidenceIds.length &&
        selectedEvidenceIds.every((id, index) => id === state.selectedEvidenceIds[index])
      const documentPatch =
        missingFaces.length === 0
          ? {}
          : mutateDocument(state, (document) => {
              document.evidence.push(
                ...missingFaces.map((face) => createDefaultEvidence(document, face)),
              )
            })
      if (unchanged) return { selectedEdges: [] }
      return {
        ...documentPatch,
        selectedEdges: [],
        selectedOffsetId: null,
        selectedEvidenceIds,
        faceTab: 'selection' as FaceTab,
      }
    }),
  setHoveredEvidence: (evidenceId) => set({ hoveredEvidenceId: evidenceId }),
  selectAllFaces: () =>
    set((state) => {
      const faceIds = state.document.scene.faces.map((face) => face.id)
      const evidenceIds = new Set(state.document.evidence.map((entry) => entry.id))
      const missingFaces = state.document.scene.faces.filter(
        (face) => !evidenceIds.has(face.id),
      )
      const documentPatch =
        missingFaces.length === 0
          ? {}
          : mutateDocument(state, (document) => {
              document.evidence.push(
                ...missingFaces.map((face) => createDefaultEvidence(document, face)),
              )
            })
      return {
        ...documentPatch,
        selectedEdges: [],
        selectedOffsetId: null,
        selectedEvidenceIds: faceIds,
        faceTab: 'selection' as FaceTab,
      }
    }),
  clearSelection: () => set({ selectedEvidenceIds: [] }),
  setBlockForSelection: (blockId) =>
    set((state) =>
      mutateDocument(state, (document) => {
        const selected = document.evidence.filter((entry) =>
          state.selectedEvidenceIds.includes(entry.id),
        )
        const states = selected.map((entry) =>
          sharedStatesForFaces(
            blockId,
            evidenceFaces(document, entry),
            document.scanner.textureAlgorithm,
          ),
        )
        selected.forEach((entry, index) => {
          if (states[index] === undefined) return
          const blockChanged = entry.blockId !== blockId
          entry.blockId = blockId
          if (blockChanged) {
            entry.blockSettings = ['grass_block', 'lily_pad'].includes(blockId)
              ? { grassTint: { ...defaultGrassTintSettings } }
              : {}
          }
          entry.stateCount = states[index]!
          entry.selectedVariant = undefined
          entry.reviewStatus = 'unlabeled'
          entry.scores = undefined
          entry.confidence = undefined
        })
      }),
    ),
  updateBlockSettingsForSelection: (patch) =>
    set((state) =>
      mutateDocument(state, (document) => {
        const selectedCoordinates = new Set(
          document.evidence
            .filter((entry) => state.selectedEvidenceIds.includes(entry.id))
            .map((entry) =>
              [
                entry.latticeCoordinate.x,
                entry.latticeCoordinate.y,
                entry.latticeCoordinate.z,
              ].join(','),
            ),
        )
        document.evidence
          .filter((entry) =>
            selectedCoordinates.has(
              [
                entry.latticeCoordinate.x,
                entry.latticeCoordinate.y,
                entry.latticeCoordinate.z,
              ].join(','),
            ),
          )
          .forEach((entry) => {
            if (
              patch.grassTint &&
              !['grass_block', 'lily_pad'].includes(entry.blockId)
            ) return
            entry.blockSettings = { ...entry.blockSettings, ...patch }
            // Proposals contain scores for the previous reference pixels.
            // Confirmed evidence has already been explicitly reviewed.
            if (entry.reviewStatus === 'proposed') {
              entry.selectedVariant = undefined
              entry.reviewStatus = 'unlabeled'
            }
            entry.scores = undefined
            entry.confidence = undefined
          })
      }),
    ),
  setResourcePack: (pack) =>
    set((state) => mutateDocument(state, (document) => {
      document.resourcePack = resourcePackSchema.parse(pack)
      // Pack selection changes the reference display without discarding evidence
      // or interrupting searches based on the existing confirmed variants.
    })),
  setAnimationTick: (blockId, tick) =>
    set((state) =>
      mutateDocument(state, (document) => {
        const animationTicks = (document.animationTicks ??= {})
        animationTicks[blockId] = Math.max(1, Math.floor(tick))
        document.evidence
          .filter((entry) => entry.blockId === blockId)
          .forEach((entry) => {
            if (entry.reviewStatus === 'proposed') {
              entry.selectedVariant = undefined
              entry.reviewStatus = 'unlabeled'
            }
            entry.scores = undefined
            entry.confidence = undefined
          })
      }),
    ),
  setVariant: (id, variant) =>
    set((state) =>
      mutateDocument(state, (document) => {
        const entry = document.evidence.find((item) => item.id === id)
        if (!entry) return
        if (entry.selectedVariant === variant) {
          entry.selectedVariant = undefined
          entry.reviewStatus = 'unlabeled'
        } else {
          entry.selectedVariant = variant
          entry.reviewStatus = 'confirmed'
        }
      }),
    ),
  setEvidenceStatus: (ids, reviewStatus) =>
    set((state) =>
      mutateDocument(state, (document) => {
        document.evidence
          .filter((entry) => ids.includes(entry.id))
          .forEach((entry) => {
            if (reviewStatus === 'confirmed' && entry.selectedVariant === undefined) return
            entry.reviewStatus = reviewStatus
            if (reviewStatus === 'unlabeled') entry.selectedVariant = undefined
          })
      }),
    ),
  toggleEvidenceConfirmation: (id) =>
    set((state) =>
      mutateDocument(state, (document) => {
        const entry = document.evidence.find((item) => item.id === id)
        if (!entry?.scores?.length) return
        if (entry.reviewStatus !== 'confirmed') {
          // A direct review action may accept the best match even when its
          // confidence did not reach the automatic proposal threshold.
          entry.selectedVariant ??= entry.scores[0].variant
          entry.reviewStatus = 'confirmed'
          return
        }
        // Keep the analyzed choice when returning a confirmed queue item to
        // review; unconfirming should not discard the proposal itself.
        entry.reviewStatus = (entry.confidence ?? 0) >= document.scanner.confidenceThreshold
          ? 'proposed'
          : 'unlabeled'
      }),
    ),
  applyAnalysisResults: (results) =>
    set((state) =>
      mutateDocument(state, (document) => {
        results.forEach((result) => {
          const entry = document.evidence.find((item) => item.id === result.evidenceId)
          if (!entry || result.scores.length === 0) return
          entry.scores = result.scores
          entry.confidence = result.confidence
          entry.selectedVariant = undefined
          entry.reviewStatus = 'unlabeled'
          syncProposalToThreshold(entry, document.scanner.confidenceThreshold)
        })
      }),
    ),
  acceptProposed: () =>
    set((state) =>
      mutateDocument(state, (document) => {
        document.evidence
          .filter((entry) => entry.reviewStatus === 'proposed')
          .forEach((entry) => {
            entry.reviewStatus = 'confirmed'
          })
      }),
    ),
  clearReviewQueue: () =>
    set((state) =>
      mutateDocument(state, (document) => {
        document.evidence.forEach((entry) => {
          if (entry.scores === undefined && entry.confidence === undefined) return
          entry.scores = undefined
          entry.confidence = undefined
          if (entry.reviewStatus === 'proposed') {
            entry.selectedVariant = undefined
            entry.reviewStatus = 'unlabeled'
          }
        })
      }),
    ),

  lockTextureDirection: (rotation, faceKind = 'top') =>
    set((state) => {
      if (!searchDirections.includes(rotation)) return state
      return mutateDocument(state, (document) => {
        document.scene.horizontalOrientationIntent = null
        document.scanner.compassSource = 'texture'
        document.scanner.textureDirection = rotation
        const canonical = canonicalMappingFromWorldUp(
          document.scene.axisMapping,
          sceneLatticeParity(document.scene),
        )
        if (!canonical) {
          document.scanner.directions = [
            faceKind === 'bottom'
              ? (((rotation + 180) % 360) as SearchDirection)
              : rotation,
          ]
          document.scanner.compassResolved = true
          return
        }
        // Bottom face UV mirrors left/right relative to top: same heading is
        // 180° apart (E on top ↔ W on bottom). Convert, then inverse-rotate
        // the mapping so Faces stay world-aligned and search uses 0°.
        const topEquivalent =
          faceKind === 'bottom'
            ? (((rotation + 180) % 360) as 0 | 90 | 180 | 270)
            : rotation
        const inverse = ((360 - topEquivalent) % 360) as 0 | 90 | 180 | 270
        applyAxisMapping(
          document,
          rotateAxisMappingHorizontal(canonical, inverse),
          true,
        )
      })
    }),
  clearTextureDirection: () =>
    set((state) =>
      mutateDocument(state, (document) => {
        document.scene.horizontalOrientationIntent = null
        document.scanner.compassSource = null
        document.scanner.textureDirection = null
        document.scanner.directions = [...searchDirections]
        document.scanner.compassResolved = false
      }),
    ),
  updateScanner: (patch) =>
    set((state) => {
      const updated = mutateDocument(state, (document) => {
        const previousAlgorithm = document.scanner.textureAlgorithm
        if (
          patch.textureAlgorithm !== undefined &&
          patch.textureAlgorithm !== 'Bedrock'
        ) {
          document.scanner.javaTextureAlgorithm = patch.textureAlgorithm
        }
        document.scanner = { ...document.scanner, ...patch }
        if (
          patch.textureAlgorithm !== undefined &&
          patch.textureAlgorithm !== previousAlgorithm
        ) {
          const previousVersion = defaultGameVersionForAlgorithm(previousAlgorithm)
          if (
            patch.gameVersion === undefined &&
            (!document.scanner.gameVersion ||
              document.scanner.gameVersion === previousVersion)
          ) {
            document.scanner.gameVersion = defaultGameVersionForAlgorithm(
              patch.textureAlgorithm,
            )
          }
          document.evidence.forEach((entry) => {
            entry.stateCount = evidenceStateCount(document, entry) ?? 4
            entry.scores = undefined
            entry.confidence = undefined
            const valid =
              entry.selectedVariant !== undefined &&
              evidenceFaces(document, entry).some((face) =>
                variantsForFace(
                  entry.blockId,
                  face,
                  patch.textureAlgorithm!,
                ).includes(entry.selectedVariant!),
              )
            if (!valid) {
              entry.selectedVariant = undefined
              entry.reviewStatus = 'unlabeled'
            } else if (entry.reviewStatus === 'proposed') {
              entry.selectedVariant = undefined
              entry.reviewStatus = 'unlabeled'
            }
          })
        }
        if (patch.confidenceThreshold !== undefined) syncUnconfirmedProposals(document)
      })
      return { ...updated, ...offsetEditorStateForEdition(state, updated.document) }
    }),
  updateBounds: (patch) =>
    set((state) =>
      mutateDocument(state, (document) => {
        document.scanner.bounds = { ...document.scanner.bounds, ...patch }
      }),
    ),
  setWebSearchCheckpoint: (webSearch) =>
    set((state) => ({
      // Progress updates are frequent runtime state, not user edits. Keep them
      // out of the document undo stack.
      document: {
        ...state.document,
        scanner: {
          ...state.document.scanner,
          webSearch,
        },
      },
    })),
  setProjectName: (projectName) =>
    set((state) =>
      mutateDocument(state, (document) => {
        document.projectName = projectName
      }),
    ),
  undo: () =>
    set((state) => {
      const previous = state.past.at(-1)
      if (!previous) return state
      const document = structuredClone(previous)
      // Undoing geometry or settings must not rewind a long-running search.
      document.scanner.webSearch = state.document.scanner.webSearch
      return {
        document,
        past: state.past.slice(0, -1),
        future: [state.document, ...state.future].slice(0, 60),
        ...offsetEditorStateForEdition(state, document),
        orientationDraft: null,
        selectedEdges: [],
        selectedEvidenceIds: [],
        tool: document.scene.faces.length > 0 ? 'select' : 'plane',
      }
    }),
  redo: () =>
    set((state) => {
      const next = state.future[0]
      if (!next) return state
      const document = structuredClone(next)
      // Search checkpoints follow runtime progress across both history paths.
      document.scanner.webSearch = state.document.scanner.webSearch
      return {
        document,
        past: [...state.past, state.document].slice(-60),
        future: state.future.slice(1),
        ...offsetEditorStateForEdition(state, document),
        orientationDraft: null,
        selectedEdges: [],
        selectedEvidenceIds: [],
        tool: document.scene.faces.length > 0 ? 'select' : 'plane',
      }
    }),
  resetProject: () =>
    set({
      document: createEmptyDocument(),
      past: [],
      future: [],
      faceTab: 'selection',
      orientationDraft: null,
      selectedEdges: [],
      selectedEvidenceIds: [],
      step: 'grid',
      tool: 'select',
    }),
}))
