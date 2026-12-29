import { OffsetInspector } from './OffsetInspector'
import { TextureDirectionPanel } from './DirectionInspector'
import { GrassTintPicker } from './GrassTintPicker'
import { ResourcePackPicker } from './ResourcePackPicker'
import { resolveTextureSource } from '../domain/resourcePacks'
import { activeBlockOffsets, blockOffsetSearchEnabled, blockOffsetsUnavailable } from '../domain/blockOffsets'
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import { createPortal } from 'react-dom'
import {
  LuCheck as Check,
  LuCompass as Compass,
  LuCopy as Copy,
  LuCrosshair as Crosshair,
  LuDownload as Download,
  LuEye as Eye,
  LuFlipHorizontal2 as FlipHorizontal2,
  LuGrid3X3 as Grid3X3,
  LuInfo as Info,
  LuLink2 as Link2,
  LuLoaderCircle as LoaderCircle,
  LuRotateCcw as RotateCcw,
  LuScanSearch as ScanSearch,
  LuSettings2 as Settings2,
  LuSlidersHorizontal as SlidersHorizontal,
  LuSparkles as Sparkles,
  LuTrash2 as Trash2,
} from 'react-icons/lu'
import {
  cameraInfoMetrics,
  faceHasWorldOrientation,
  faceForLocalNormal,
  faceDisplayName,
  isAxisMappingComplete,
  isWorldUpResolved,
  mappedAnchorOffset,
  possibleFacesForLocalNormal,
  projectionInfo,
  rotateXzOffset,
  sceneLatticeParity,
  worldAlignedFaceQuad,
  wrapYawDegrees,
} from '../domain/geometry'
import {
  colorizedReferenceTexture,
  imageDataUrl,
  warpQuad,
} from '../domain/imageAnalysis'
import {
  blockProfiles,
  blockProfileMap,
  referenceTextureForFace,
  sharedReferenceTextureForFaces,
  sharedStatesForFaces,
  sharedVariantsForFaces,
  variantsForFace,
} from '../domain/references'
import {
  exportFileFor,
  validateForExport,
} from '../domain/exportConfig'
import { variantTransformStyle } from '../domain/textureVariants'
import {
  defaultGrassTintSettings,
  scanOrders,
  searchDirections,
  textureAlgorithms,
  type EditorDocument,
  type FaceEvidence,
  type Point3,
  type SearchBounds,
  type SearchDirection,
  type ScanOrder,
  type TextureAlgorithm,
} from '../domain/types'
import { downloadBlob } from '../domain/projectBundle'
import { animationCycleTicks } from '../domain/textureAnimation'
import { useEditorStore } from '../store/editorStore'
import { ExportRunDialog } from './ExportRunDialog'

// The right-hand inspector mirrors the four workflow stages. It derives UI
// state from the document while delegating all persisted mutations to Zustand.
interface InspectorProps {
  busy: boolean
  onOpenImage?: () => void
  onAutoFill: (evidenceIds?: string[]) => void
}

function NumberField({
  label,
  value,
  onChange,
  min,
  max,
  info,
  disabled = false,
  disabledReason,
}: {
  label: string
  value: number
  onChange: (value: number) => void
  min?: number
  max?: number
  info?: ReactNode
  disabled?: boolean
  disabledReason?: string
}) {
  const [draft, setDraft] = useState(() => String(value))

  useEffect(() => {
    setDraft(String(value))
  }, [value])

  const commitIfCompleteInteger = (nextValue: string) => {
    if (/^-?\d+$/.test(nextValue)) onChange(Number(nextValue))
  }

  return (
    <label className={disabled ? 'field setting-disabled' : 'field'} title={disabled ? disabledReason : undefined}>
      <div className="field-label">
        <span>{label}</span>
        {info ? <InfoTip label={`${label} information`}>{disabled && disabledReason ? disabledReason : info}</InfoTip> : null}
      </div>
      <input
        aria-label={label}
        type="number"
        disabled={disabled}
        title={disabled ? disabledReason : undefined}
        value={draft}
        min={min}
        max={max}
        onChange={(event) => {
          const nextValue = event.target.value
          setDraft(nextValue)
          commitIfCompleteInteger(nextValue)
        }}
        onBlur={() => {
          if (!/^-?\d+$/.test(draft)) setDraft(String(value))
        }}
      />
    </label>
  )
}

const horizontalSearchPresets = [
  { label: '2k', value: 2_000 },
  { label: '5k', value: 5_000 },
  { label: '30k', value: 30_000 },
  { label: 'Donut SMP', value: 225_000 },
  { label: 'World Border', value: 30_000_000 },
] as const

const verticalSearchPresets = [
  { label: 'Deepslate', start: -64, end: 0 },
  { label: 'Stone', start: 0, end: 120 },
  { label: 'Underground', start: -64, end: 120 },
  { label: 'Overworld', start: -64, end: 320 },
  { label: 'Nether', start: 0, end: 128 },
] as const

function SearchAreaPresets({
  bounds,
  updateBounds,
  verticalEnabled = true,
}: {
  bounds: SearchBounds
  verticalEnabled?: boolean
  updateBounds: (patch: Partial<SearchBounds>) => void
}) {
  const [open, setOpen] = useState(false)
  const buttonRef = useRef<HTMLButtonElement>(null)
  const menuRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    const closeOnOutsidePointer = (event: PointerEvent) => {
      const target = event.target as Node
      if (
        buttonRef.current?.contains(target) ||
        menuRef.current?.contains(target)
      ) return
      setOpen(false)
    }
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setOpen(false)
        buttonRef.current?.focus()
      }
    }
    globalThis.document.addEventListener('pointerdown', closeOnOutsidePointer)
    globalThis.document.addEventListener('keydown', closeOnEscape)
    return () => {
      globalThis.document.removeEventListener('pointerdown', closeOnOutsidePointer)
      globalThis.document.removeEventListener('keydown', closeOnEscape)
    }
  }, [open])

  return (
    <div className="search-presets">
      <button
        ref={buttonRef}
        type="button"
        className={open ? 'search-presets-button active' : 'search-presets-button'}
        aria-label="Search area presets"
        aria-haspopup="dialog"
        aria-expanded={open}
        title="Search area presets"
        onClick={() => setOpen((current) => !current)}
      >
        <Settings2 size={14} />
      </button>
      {open && (
        <div
          ref={menuRef}
          className="search-presets-menu"
          role="dialog"
          aria-label="Search area presets"
        >
          <div className="search-presets-group">
            <div className="search-presets-heading">
              <span>XZ</span>
            </div>
            <div className="search-presets-grid">
              {horizontalSearchPresets.map((preset) => {
                const active =
                  bounds.xStart === -preset.value &&
                  bounds.xEnd === preset.value &&
                  bounds.zStart === -preset.value &&
                  bounds.zEnd === preset.value
                return (
                  <button
                    key={preset.label}
                    type="button"
                    className={active ? 'search-preset-option active' : 'search-preset-option'}
                    aria-pressed={active}
                    onClick={() => updateBounds({
                      xStart: -preset.value,
                      xEnd: preset.value,
                      zStart: -preset.value,
                      zEnd: preset.value,
                    })}
                  >
                    <span>{preset.label}</span>
                    <small>±{preset.value.toLocaleString('en-US')}</small>
                  </button>
                )
              })}
            </div>
          </div>
          <div className={verticalEnabled ? 'search-presets-group' : 'search-presets-group setting-disabled'}
            title={verticalEnabled ? undefined : 'This setting is only relevant when texture rotations are used.'}>
            <div className="search-presets-heading">
              <span>Y</span>
            </div>
            <div className="search-presets-grid">
              {verticalSearchPresets.map((preset) => {
                const active = bounds.yStart === preset.start && bounds.yEnd === preset.end
                return (
                  <button
                    key={preset.label}
                    type="button"
                    disabled={!verticalEnabled}
                    title={verticalEnabled ? undefined : 'This setting is only relevant when texture rotations are used.'}
                    className={active ? 'search-preset-option active' : 'search-preset-option'}
                    aria-pressed={active}
                    onClick={() => updateBounds({
                      yStart: preset.start,
                      yEnd: preset.end,
                    })}
                  >
                    <span>{preset.label}</span>
                    <small>{preset.start} to {preset.end}</small>
                  </button>
                )
              })}
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

function SectionTitle({
  icon: Icon,
  title,
  eyebrow,
}: {
  icon: typeof Grid3X3
  title: string
  eyebrow?: string
}) {
  return (
    <div className="inspector-heading">
      <div className="heading-icon"><Icon size={17} /></div>
      <div>
        {eyebrow ? <span>{eyebrow}</span> : null}
        <h2>{title}</h2>
      </div>
    </div>
  )
}

function InfoTip({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="info-tip" tabIndex={0} aria-label={label}>
      <Info size={14} aria-hidden="true" />
      <div className="info-tip-content" role="tooltip">{children}</div>
    </div>
  )
}

function TextureAlgorithmReference() {
  return (
    <div className="algorithm-reference-content">
      <table>
        <thead>
          <tr>
            <th>MC Version</th>
            <th>Algorithm</th>
          </tr>
        </thead>
        <tbody>
          <tr><td>&lt;=1.12.2</td><td>Vanilla-1</td></tr>
          <tr><td>1.13-1.21.1</td><td>Vanilla-2</td></tr>
          <tr><td>1.21.2+</td><td>Vanilla-3</td></tr>
          <tr><td>Bedrock Edition</td><td>Bedrock</td></tr>
        </tbody>
      </table>
      <table>
        <thead>
          <tr>
            <th>MC Version</th>
            <th>Sodium Version</th>
            <th>Algorithm</th>
          </tr>
        </thead>
        <tbody>
          <tr><td>1.16-1.18.2</td><td>1.0-4.1</td><td>Sodium-1</td></tr>
          <tr><td>1.19-1.19.3</td><td>4.2-4.8</td><td>Sodium-2</td></tr>
          <tr><td>Bedrock Edition</td><td>—</td><td>Bedrock</td></tr>
        </tbody>
      </table>
    </div>
  )
}

const cameraAngleDigits = 2
const cameraPositionDigits = 4

function TeleportCommand({ feetOffset, yaw, pitch }: {
  feetOffset?: Point3
  yaw?: number
  pitch?: number
}) {
  const [fields, setFields] = useState({ X: '', Y: '', Z: '' })
  const [direction, setDirection] = useState<SearchDirection>(0)
  const [copyResult, setCopyResult] = useState<{ command: string; copied: boolean }>()
  const [x, y, z] = [fields.X, fields.Y, fields.Z].map((value) => value.trim())
  const isBlockCoordinate = (value: string) => /^-?\d+$/.test(value) && Number.isSafeInteger(Number(value))
  const hasAnchorCoordinates = [x, y, z].every(isBlockCoordinate)
  // Each scanner quarter turn adds 90° to the solved Minecraft yaw.
  const scanYaw = yaw === undefined ? undefined : wrapYawDegrees(yaw + direction)
  let command = ''
  if (hasAnchorCoordinates && feetOffset && scanYaw !== undefined && pitch !== undefined) {
    // Feet offsets start at the block's minimum corner. Rotate around the
    // block center so the anchor still occupies the same world block.
    const offset = rotateXzOffset(feetOffset.x - 0.5, feetOffset.z - 0.5, direction)
    const feetX = Number(x) + (offset.x + 0.5)
    const feetY = Number(y) + feetOffset.y
    const feetZ = Number(z) + (offset.z + 0.5)
    // Decimal X/Z keep Java Edition from snapping to the block center.
    command = `/tp @s ${feetX.toFixed(cameraPositionDigits)} ${feetY.toFixed(cameraPositionDigits)} ${feetZ.toFixed(cameraPositionDigits)} ${scanYaw.toFixed(cameraAngleDigits)} ${pitch.toFixed(cameraAngleDigits)}`
  }
  const copyStatus = copyResult?.command === command ? copyResult : undefined

  const copyCommand = async () => {
    try {
      await navigator.clipboard.writeText(command)
      setCopyResult({ command, copied: true })
    } catch {
      setCopyResult({ command, copied: false })
    }
  }

  const field = (label: keyof typeof fields) => (
    <label className="field">
      <span>{label}</span>
      <input
        type="text"
        inputMode="numeric"
        value={fields[label]}
        onChange={(event) => {
          const value = event.target.value
          setFields((current) => ({ ...current, [label]: value }))
          setCopyResult(undefined)
        }}
      />
    </label>
  )

  return (
    <section className="camera-teleport" aria-label="Teleport command">
      <h3>Teleport command</h3>
      <p>Enter the anchor block coordinates and direction from your scan result.</p>
      <div className="coordinate-fields" role="group" aria-label="Anchor block coordinates">
        {field('X')}{field('Y')}{field('Z')}
      </div>
      <label className="field">
        <span>Scan result direction</span>
        <select
          value={direction / 90}
          onChange={(event) => {
            setDirection(searchDirections[Number(event.currentTarget.value)])
            setCopyResult(undefined)
          }}
        >
          {searchDirections.map((degrees, turns) => (
            <option key={degrees} value={turns}>{turns} ({degrees}°)</option>
          ))}
        </select>
      </label>
      <div className="camera-teleport-preview">
        {command ? <code>{command}</code> : (
          <span>{!feetOffset || yaw === undefined || pitch === undefined
            ? 'Solve and orient the 3D camera and select an anchor block.'
            : 'Enter whole numbers for the anchor block’s X, Y, and Z.'}</span>
        )}
      </div>
      <div className="camera-teleport-actions">
        <span role="status">
          {copyStatus && (copyStatus.copied ? 'Copied to clipboard.' : 'Copy failed. Select the command to copy it manually.')}
        </span>
        <button className="secondary-button" type="button" disabled={!command} onClick={copyCommand}>
          {copyStatus?.copied ? <Check size={14} aria-hidden="true" /> : <Copy size={14} aria-hidden="true" />}
          Copy command
        </button>
      </div>
    </section>
  )
}

function CameraInfo() {
  const document = useEditorStore((state) => state.document)
  const { scene } = document
  const metrics = useMemo(
    () => cameraInfoMetrics(scene, document.image, document.anchorFaceId),
    [document.anchorFaceId, document.image, scene],
  )
  const formatNumber = (value: number | undefined, digits: number) =>
    value !== undefined && Number.isFinite(value) ? value.toFixed(digits) : '-----'
  const formatDegrees = (value: number | undefined) =>
    value !== undefined && Number.isFinite(value)
      ? `${formatNumber(value, cameraAngleDigits)}°`
      : '-----'
  const formatCoordinate = (value: { x: number; y: number; z: number } | undefined) =>
    value
      ? [value.x, value.y, value.z].map((axis) => formatNumber(axis, cameraPositionDigits)).join(', ')
      : '-----'
  const CameraInfoRow = ({ label, value }: { label: string; value: string }) => (
    <div className="camera-info-row">
      <span>{label}</span>
      <strong className={value === '-----' ? 'unavailable' : undefined}>{value}</strong>
    </div>
  )

  return (
    <details className="camera-info">
      <summary>Camera info</summary>
      <div className="camera-info-list">
        <CameraInfoRow label="Vertical FOV" value={formatDegrees(metrics?.verticalFovDegrees)} />
        <CameraInfoRow label="Horizontal FOV" value={formatDegrees(metrics?.horizontalFovDegrees)} />
        <CameraInfoRow
          label="Effective focal length"
          value={metrics
            ? `${formatNumber(metrics.focalLengthX, 2)} × ${formatNumber(metrics.focalLengthY, 2)} px`
            : '-----'}
        />
        <CameraInfoRow label="Eye position" value={formatCoordinate(metrics?.eyePosition)} />
        <CameraInfoRow label="Feet position (Standing)" value={formatCoordinate(metrics?.feetPosition)} />
        <CameraInfoRow
          label="Yaw and pitch"
          value={metrics?.yawDegrees === undefined || metrics.pitchDegrees === undefined
            ? '-----'
            : `${formatDegrees(metrics.yawDegrees)}, ${formatDegrees(metrics.pitchDegrees)}`}
        />
        <TeleportCommand feetOffset={metrics?.feetPosition} yaw={metrics?.yawDegrees} pitch={metrics?.pitchDegrees} />
      </div>
    </details>
  )
}

function GeometryInspector() {
  const scene = useEditorStore((state) => state.document.scene)
  const orientationDraft = useEditorStore((state) => state.orientationDraft)
  const selectedEdges = useEditorStore((state) => state.selectedEdges)
  const selectedFaceCount = useEditorStore(
    (state) => state.selectedEvidenceIds.length,
  )
  const deleteSelectedFaces = useEditorStore(
    (state) => state.deleteSelectedFaces,
  )
  const setTool = useEditorStore((state) => state.setTool)
  const startUpOrientation = useEditorStore((state) => state.startUpOrientation)
  const startHorizontalOrientation = useEditorStore(
    (state) => state.startHorizontalOrientation,
  )
  const cancelOrientation = useEditorStore(
    (state) => state.cancelOrientation,
  )
  const tool = useEditorStore((state) => state.tool)
  const anchorFaceId = useEditorStore((state) => state.document.anchorFaceId)
  const anchorFace = scene.faces.find(
    (face) => face.id === anchorFaceId,
  )
  const calibration = projectionInfo(scene)
  const compassResolved = useEditorStore(
    (state) => state.document.scanner.compassResolved,
  )
  const compassSource = useEditorStore(
    (state) => state.document.scanner.compassSource,
  )
  const [orientationMethod, setOrientationMethod] = useState<'arrows' | 'texture'>(
    compassSource === 'texture' ? 'texture' : 'arrows',
  )
  useEffect(() => {
    // The canvas Orient tool must always reveal its arrow instructions.
    if (orientationDraft?.mode === 'horizontal') setOrientationMethod('arrows')
  }, [orientationDraft?.mode])
  const upResolved = isWorldUpResolved(scene.axisMapping)
  const sceneParity = sceneLatticeParity(scene)
  const mappingComplete = isAxisMappingComplete(
    scene.axisMapping,
    sceneParity,
  )

  if (!scene.projection) {
    return (
      <>
        <SectionTitle
          icon={Grid3X3}
          title="Geometry"
        />
        <section className="geometry-part">
          <div className="empty-inspector calibration-empty">
            <Grid3X3 size={28} />
            <h3>No perspective geometry</h3>
            <p>
              Mark four corners around a block-aligned surface. Confirming its
              grid size saves a resumable 2D perspective solve.
            </p>
            <button
              className="primary-button"
              type="button"
              onClick={() => setTool('plane')}
            >
              {tool === 'plane' ? 'Click four corners' : 'Start perspective solve'}
            </button>
          </div>
        </section>
      </>
    )
  }

  const orientationFace = orientationDraft?.faceId
    ? scene.faces.find((face) => face.id === orientationDraft.faceId)
    : undefined
  const planar = scene.projection.kind === 'planar'

  return (
    <>
      <SectionTitle icon={Grid3X3} title="Geometry" />
      <section className="geometry-part">
        <h3>Projection</h3>
        <div className="geometry-status-list">
          <div className="geometry-status resolved">
            <Grid3X3 size={17} />
            <div>
              <strong>{planar ? 'Planar perspective solved' : '3D perspective solved'}</strong>
              <span>
                {scene.observations.length} calibration points · {calibration.rmsError.toFixed(1)} px RMS
                {!planar && ` · ${calibration.maxError.toFixed(1)} px maximum`}
              </span>
            </div>
            <Check size={15} />
          </div>
          <div className={anchorFace ? 'geometry-status resolved' : 'geometry-status'}>
            <Crosshair size={17} />
            <div>
              <strong>{anchorFace ? 'Anchor selected' : 'Select an anchor block'}</strong>
              <span>
                {anchorFace
                  ? 'This block is the coordinate origin at 0, 0, 0.'
                  : 'Choose the Anchor tool, then click any block face.'}
              </span>
            </div>
            {anchorFace ? (
              <Check size={15} />
            ) : (
              <button
                type="button"
                className="small-button"
                onClick={() => setTool('anchor')}
              >
                {tool === 'anchor' ? 'Click a face' : 'Select'}
              </button>
            )}
          </div>
        </div>
        <div className="geometry-summary" aria-label="Geometry summary">
          <div>
            <strong>{scene.faces.length}</strong>
            <span>Faces</span>
          </div>
          <div>
            <strong>{selectedEdges.length}</strong>
            <span>Selected edges</span>
          </div>
        </div>
      </section>
      <section className="geometry-part world-orientation">
        <h3>World Orientation</h3>
        <div className="orientation-step-section">
          <h4>
            <span>1</span>
            <span className="orientation-step-label">World UP</span>
            {upResolved && orientationDraft?.mode !== 'up' && (
              <Check
                className="orientation-step-status confirmed"
                size={18}
                aria-label="World UP established"
              />
            )}
          </h4>
        {upResolved && orientationDraft?.mode !== 'up' ? (
          <div className="orientation-status">
            <p>World UP (+Y) is established.</p>
            <button
              className="secondary-button"
              type="button"
              onClick={startUpOrientation}
            >
              Change up
            </button>
          </div>
        ) : orientationDraft?.mode === 'up' ? (
          <div className="orientation-workflow">
            <div className={orientationFace ? 'setup-step complete' : 'setup-step active'}>
              <span>1</span>
              <div>
                <strong>Reference face</strong>
                <small>{orientationFace ? 'Face selected' : 'Click a face on the canvas'}</small>
              </div>
              {orientationFace && <Check size={15} />}
            </div>
            <div className={orientationDraft.surfaceKind ? 'setup-step complete' : 'setup-step active'}>
              <span>2</span>
              <div>
                <strong>Identify world UP</strong>
                <small>
                  {!orientationFace
                    ? 'Select a face first'
                    : orientationDraft.surfaceKind === 'side'
                      ? 'Click the arrow that points upward'
                      : 'Choose Top, Bottom, or Side in the face popup'}
                </small>
              </div>
              {orientationDraft.surfaceKind && <Check size={15} />}
            </div>
            <div className="inspector-actions">
              <button
                className="secondary-button"
                type="button"
                onClick={cancelOrientation}
              >
                Cancel
              </button>
            </div>
          </div>
        ) : (
          <div className="orientation-empty">
            <p>
              Select one face and tell the app which way is vertically up (+Y).
            </p>
            <button
              className="primary-button full"
              type="button"
              onClick={startUpOrientation}
            >
              <Compass size={15} /> Determine world UP
            </button>
          </div>
        )}
        </div>
        <div className="orientation-step-section">
          <h4>
            <span>2</span>
            <span className="orientation-step-label">Horizontal Orientation</span>
            {upResolved && mappingComplete && orientationDraft?.mode !== 'horizontal' && (
              compassResolved ? (
                <Check
                  className="orientation-step-status confirmed"
                  size={18}
                  aria-label="Horizontal orientation confirmed"
                />
              ) : (
                <Sparkles
                  className="orientation-step-status guessed"
                  size={18}
                  aria-label="Horizontal orientation guessed"
                />
              )
            )}
          </h4>
          <p className="orientation-help">Choose either method to set the same compass direction.</p>
          {upResolved && mappingComplete && orientationDraft?.mode !== 'horizontal' && (
            <p className="orientation-help" role="status">
              {compassResolved
                ? `Confirmed ${compassSource === 'texture' ? 'from a texture match' : 'with a horizontal arrow'}.`
                : 'Using a suggested compass direction. Confirm it with either method.'}
            </p>
          )}
          <div className="orientation-methods" role="group" aria-label="Horizontal orientation method">
            <button
              type="button"
              aria-pressed={orientationMethod === 'arrows'}
              onClick={() => setOrientationMethod('arrows')}
            >
              <Compass size={14} /> Use arrows
            </button>
            <button
              type="button"
              aria-pressed={orientationMethod === 'texture'}
              onClick={() => {
                cancelOrientation()
                setOrientationMethod('texture')
              }}
            >
              <ScanSearch size={14} /> Match texture
            </button>
          </div>
          <div className="orientation-method-panel">
          {orientationMethod === 'texture' ? (
            <>
              <h5>Texture direction</h5>
              <p className="orientation-help">
                Match a fixed top or bottom texture. Its top edge points North.
              </p>
              {!upResolved || !mappingComplete ? (
                <div className="orientation-empty">
                  <p>Determine world UP before matching texture direction.</p>
                </div>
              ) : (
                <TextureDirectionPanel />
              )}
            </>
          ) : orientationDraft?.mode === 'horizontal' ? (
            <div className="orientation-workflow">
              <div className={orientationFace ? 'setup-step complete' : 'setup-step active'}>
                <span>1</span>
                <div>
                  <strong>Reference face</strong>
                  <small>{orientationFace ? 'Face selected' : 'Click any face on the canvas'}</small>
                </div>
                {orientationFace && <Check size={15} />}
              </div>
              <div className={orientationDraft.edge ? 'setup-step complete' : 'setup-step active'}>
                <span>2</span>
                <div>
                  <strong>Horizontal arrow</strong>
                  <small>{orientationDraft.edge ? 'Choose its horizontal direction in the popup' : 'Click a gray arrow on the face'}</small>
                </div>
                {orientationDraft.edge && <Check size={15} />}
              </div>
              <button className="secondary-button" type="button" onClick={cancelOrientation}>
                Cancel
              </button>
            </div>
          ) : upResolved && mappingComplete ? (
            <div className="orientation-status">
              <p>
                Select a face, then identify a horizontal arrow as North, East, South, or West.
              </p>
              <button className="secondary-button" type="button" onClick={startHorizontalOrientation}>
                {compassResolved ? 'Change with arrows' : 'Select horizontal arrow'}
              </button>
            </div>
          ) : (
            <div className="orientation-empty">
              <p>
                {sceneParity === undefined
                  ? 'Choose world UP on a visible face before selecting a horizontal direction.'
                  : 'Select a face and click a horizontal arrow to choose its world direction.'}
              </p>
              <button
                className="secondary-button full"
                type="button"
                disabled={sceneParity === undefined || !upResolved}
                onClick={startHorizontalOrientation}
              >
                {sceneParity === undefined
                  ? 'Determine world UP first'
                  : 'Select horizontal orientation'}
              </button>
            </div>
          )}
          </div>
        </div>
      </section>
      <section className="geometry-part geometry-actions">
        <h3>Actions</h3>
      <div className="inspector-actions">
        <button
          type="button"
          className="secondary-button"
          onClick={() => setTool('anchor')}
        >
          <Crosshair size={15} /> {tool === 'anchor' ? 'Click a face' : 'Select anchor block (A)'}
        </button>
        <button
          type="button"
          className="secondary-button"
          disabled={selectedEdges.length === 0}
          onClick={() => setTool('extrude')}
        >
          <Link2 size={15} /> Extrude edges (E)
        </button>
        <button
          type="button"
          className="danger-button"
          disabled={selectedFaceCount === 0}
          onClick={deleteSelectedFaces}
        >
          <Trash2 size={15} /> Delete faces (X)
        </button>
      </div>
      </section>
      <CameraInfo />
    </>
  )
}

function FaceInspector({
  busy,
  onAutoFill,
}: Pick<InspectorProps, 'busy' | 'onAutoFill'>) {
  const document = useEditorStore((state) => state.document)
  const selectedIds = useEditorStore((state) => state.selectedEvidenceIds)
  const setBlockForSelection = useEditorStore((state) => state.setBlockForSelection)
  const updateBlockSettingsForSelection = useEditorStore(
    (state) => state.updateBlockSettingsForSelection,
  )
  const setAnimationTick = useEditorStore((state) => state.setAnimationTick)
  const setVariant = useEditorStore((state) => state.setVariant)
  const selectedEvidence = document.evidence.filter((entry) =>
    selectedIds.includes(entry.id),
  )
  const evidence = selectedEvidence[0]
  const multiple = selectedEvidence.length > 1
  const meshFace = document.scene.faces.find(
    (entry) => entry.id === evidence?.faceId,
  )
  const evidenceFace = evidence
    ? faceForLocalNormal(document.scene.axisMapping, evidence.localNormal)
    : undefined
  const possibleEvidenceFaces = evidence
    ? possibleFacesForLocalNormal(
        document.scene.axisMapping,
        evidence.localNormal,
        sceneLatticeParity(document.scene),
      )
    : []
  const evidenceCoordinate = evidence
    ? mappedAnchorOffset(
        document.scene,
        document.anchorFaceId,
        evidence.latticeCoordinate,
      )
    : undefined
  const worldOrientationKnown = meshFace
    ? faceHasWorldOrientation(document.scene, meshFace)
    : false
  const [cropUrl, setCropUrl] = useState('')
  const [cropStatus, setCropStatus] = useState<
    'loading' | 'ready' | 'unresolved' | 'error'
  >('loading')
  const [settingsOpen, setSettingsOpen] = useState(false)
  const settingsButtonRef = useRef<HTMLButtonElement>(null)
  const settingsMenuRef = useRef<HTMLDivElement>(null)
  const supportsGrassSettings =
    selectedEvidence.length > 0 &&
    selectedEvidence.every((entry) => blockProfileMap.get(entry.blockId)?.settings?.grassTint)
  const selectedAnimationCycle = evidence && selectedEvidence.every(
    (entry) => entry.blockId === evidence.blockId,
  )
    ? animationCycleTicks(
        Object.values(blockProfileMap.get(evidence.blockId)?.referenceTextures ?? {})
          .filter((source): source is string => Boolean(source)),
        document.resourcePack,
      )
    : undefined
  const supportsBlockSettings = supportsGrassSettings || selectedAnimationCycle !== undefined

  useEffect(() => {
    if (!settingsOpen) return
    const closeOnOutsidePointer = (event: PointerEvent) => {
      const target = event.target as Node
      if (
        settingsButtonRef.current?.contains(target) ||
        settingsMenuRef.current?.contains(target)
      ) return
      setSettingsOpen(false)
    }
    globalThis.document.addEventListener('pointerdown', closeOnOutsidePointer)
    return () => globalThis.document.removeEventListener('pointerdown', closeOnOutsidePointer)
  }, [settingsOpen])

  useEffect(() => {
    if (!supportsBlockSettings) setSettingsOpen(false)
  }, [supportsBlockSettings])

  useEffect(() => {
    let active = true
    if (!evidence || !meshFace || multiple) {
      setCropUrl('')
      return
    }
    if (!evidenceFace || !worldOrientationKnown) {
      // Do not guess a rotation or reflection while the local-to-world mapping
      // still admits more than one canonical crop orientation.
      setCropUrl('')
      setCropStatus('unresolved')
      return
    }
    const quad = worldAlignedFaceQuad(document.scene, meshFace)
    if (!quad) {
      setCropUrl('')
      setCropStatus('error')
      return
    }
    setCropUrl('')
    setCropStatus('loading')
    warpQuad(
      document.image.src,
      quad,
      112,
    )
      .then((crop) => {
        // Selection may change while canvas extraction is in flight.
        if (active) {
          setCropUrl(imageDataUrl(crop))
          setCropStatus('ready')
        }
      })
      .catch(() => {
        if (active) {
          setCropUrl('')
          setCropStatus('error')
        }
      })
    return () => {
      active = false
    }
  }, [
    document.image.src,
    document.scene,
    evidence,
    evidenceFace,
    meshFace,
    multiple,
    worldOrientationKnown,
  ])

  const referenceUrl = evidence
    ? multiple
      ? undefined
      : sharedReferenceTextureForFaces(
          evidence.blockId,
          possibleEvidenceFaces,
        )
    : undefined
  const grassTint = evidence?.blockSettings?.grassTint ?? defaultGrassTintSettings
  const storedAnimationTick = evidence
    ? document.animationTicks?.[evidence.blockId] ?? 1
    : 1
  const animationTick = selectedAnimationCycle
    ? ((storedAnimationTick - 1) % selectedAnimationCycle) + 1
    : storedAnimationTick
  const [displayReferenceUrl, setDisplayReferenceUrl] = useState('')

  useEffect(() => {
    let active = true
    setDisplayReferenceUrl('')
    if (!referenceUrl) return
    colorizedReferenceTexture(referenceUrl, grassTint, animationTick, document.resourcePack)
      .then((url) => {
        if (active) setDisplayReferenceUrl(url)
      })
      .catch(() => {
        if (active) setDisplayReferenceUrl(resolveTextureSource(referenceUrl, document.resourcePack))
      })
    return () => {
      active = false
    }
  }, [animationTick, grassTint, referenceUrl, document.resourcePack])

  if (!document.scene.projection) {
    return (
      <>
        <SectionTitle icon={Eye} eyebrow="Texture evidence" title="Create geometry first" />
        <div className="empty-inspector">
          <BoxSelectPlaceholder />
          <h3>No projectable faces</h3>
          <p>Open Geometry and mark a block-aligned surface before labeling evidence.</p>
        </div>
      </>
    )
  }

  if (!evidence) {
    return (
      <>
        <SectionTitle icon={Eye} eyebrow="Texture evidence" title="Select a block face" />
        <div className="empty-inspector">
          <BoxSelectPlaceholder />
          <h3>Nothing selected</h3>
          <p>Use Select and click a face. Shift-click to build a batch.</p>
        </div>
        <FaceSelectionActions
          busy={busy}
          selectedIds={selectedIds}
          multiple={false}
          autoAnalyzeIds={[]}
          proposedIds={[]}
          anySelectedHaveVariant={false}
          onAutoFill={onAutoFill}
        />
      </>
    )
  }

  const blockIds = new Set(selectedEvidence.map((entry) => entry.blockId))
  const selectedBlockId = blockIds.size === 1 ? evidence.blockId : ''
  const profile = selectedBlockId ? blockProfileMap.get(selectedBlockId) : undefined
  const grassTints = selectedEvidence.map(
    (entry) => entry.blockSettings?.grassTint ?? defaultGrassTintSettings,
  )
  const sharedGrassTint = (key: 'temperature' | 'downfall') => {
    const value = grassTints[0][key]
    return grassTints.every((tint) => tint[key] === value) ? value : undefined
  }
  const temperature = sharedGrassTint('temperature')
  const downfall = sharedGrassTint('downfall')
  const resolvedTemperature = temperature ?? defaultGrassTintSettings.temperature
  const resolvedDownfall = downfall ?? defaultGrassTintSettings.downfall
  const grassTintIsDefault =
    temperature === defaultGrassTintSettings.temperature &&
    downfall === defaultGrassTintSettings.downfall
  const renderedReferenceUrl = displayReferenceUrl || referenceUrl
  const fallbackCandidateFace = possibleEvidenceFaces.find(
    (face) =>
      variantsForFace(
        evidence.blockId,
        face,
        document.scanner.textureAlgorithm,
      ).length === evidence.stateCount,
  )
  const candidates = evidenceFace
    ? variantsForFace(
        evidence.blockId,
        evidenceFace,
        document.scanner.textureAlgorithm,
      )
    : sharedVariantsForFaces(
        evidence.blockId,
        possibleEvidenceFaces,
        document.scanner.textureAlgorithm,
      ) ??
      (fallbackCandidateFace
        ? variantsForFace(
            evidence.blockId,
            fallbackCandidateFace,
            document.scanner.textureAlgorithm,
          )
        : [])
  const selectedTransform =
    evidence.selectedVariant === undefined || !profile
      ? undefined
      : variantTransformStyle(evidence.selectedVariant)
  const statuses = new Set(selectedEvidence.map((entry) => entry.reviewStatus))
  const selectedFaces = selectedEvidence.map((entry) =>
    faceForLocalNormal(document.scene.axisMapping, entry.localNormal),
  )
  const directions = new Set(selectedFaces)
  const anySelectedHaveVariant = selectedEvidence.some(
    (entry) => entry.selectedVariant !== undefined,
  )
  const autoAnalyzeIds = selectedEvidence
    .filter(
      (entry) =>
        // Confirmed and already proposed evidence is never overwritten by a
        // bulk analysis request from the selection workspace.
        entry.reviewStatus === 'unlabeled' &&
        (() => {
          const face = faceForLocalNormal(
            document.scene.axisMapping,
            entry.localNormal,
          )
          const meshFace = document.scene.faces.find(
            (candidate) => candidate.id === entry.faceId,
          )
          return (
            face &&
            meshFace &&
            faceHasWorldOrientation(document.scene, meshFace) &&
            referenceTextureForFace(entry.blockId, face)
          )
        })(),
    )
    .map((entry) => entry.id)
  const proposedIds = selectedEvidence
    .filter((entry) => entry.reviewStatus === 'proposed')
    .map((entry) => entry.id)
  return (
    <>
      <SectionTitle
        icon={Eye}
        eyebrow={`${selectedEvidence.length} face${selectedEvidence.length === 1 ? '' : 's'} selected`}
        title={multiple
          ? 'Batch selection'
          : evidenceCoordinate
            ? `${evidenceCoordinate.x}, ${evidenceCoordinate.y}, ${evidenceCoordinate.z}`
            : `A${evidence.latticeCoordinate.x}, B${evidence.latticeCoordinate.y}, C${evidence.latticeCoordinate.z}`}
      />
      <div className="evidence-meta">
        <span>
          {directions.size === 1 && evidenceFace
            ? faceDisplayName(evidenceFace)
            : possibleEvidenceFaces.length > 0 &&
                possibleEvidenceFaces.every((face) =>
                  ['north', 'south', 'east', 'west'].includes(face),
                )
              ? 'Side face · world orientation unresolved'
            : directions.has(undefined)
              ? 'World direction unresolved'
              : 'Mixed directions'}
        </span>
        <span>{multiple ? 'Batch edit' : `${evidence.stateCount}-state`}</span>
        <span className={statuses.size === 1 ? `status-dot ${evidence.reviewStatus}` : 'status-dot'}>
          {statuses.size === 1 ? evidence.reviewStatus : 'mixed status'}
        </span>
      </div>
      {!multiple && profile && (
        <div className="face-preview-row">
          <div className="face-preview-item">
            <div className="face-preview">
              {cropStatus === 'ready' && cropUrl ? (
                <img src={cropUrl} alt="Perspective-correct selected block face" />
              ) : cropStatus === 'loading' ? (
                <LoaderCircle className="spin" />
              ) : (
                <div className="reference-unavailable" role="status">
                  {cropStatus === 'unresolved'
                    ? 'Determine world UP to align this face'
                    : 'Unable to unwarp this face'}
                </div>
              )}
            </div>
            <span className="face-preview-label">Unwarped · world-aligned</span>
          </div>
          <div className="face-preview-item">
            <div className="face-preview reference">
              {referenceUrl ? (
                <img
                  src={renderedReferenceUrl}
                  alt={`${profile.label} reference${evidence.selectedVariant === undefined ? '' : `, variant ${evidence.selectedVariant}`}`}
                  style={selectedTransform ? { transform: selectedTransform } : undefined}
                />
              ) : (
                <div className="reference-unavailable">
                  {possibleEvidenceFaces.length > 0
                    ? 'Unsupported face'
                    : 'Resolve vertical axis'}
                </div>
              )}
            </div>
            <span className="face-preview-label">
              {evidence.selectedVariant === undefined
                ? 'No variant selected'
                : `Variant ${evidence.selectedVariant}${
                    evidence.confidence === undefined
                      ? ''
                      : ` · Δ ${evidence.confidence.toFixed(2)}`
                  }`}
            </span>
          </div>
        </div>
      )}
      <div className="field block-profile-field">
        <div className="block-profile-heading">
          <label htmlFor="block-profile">Block profile</label>
          {supportsBlockSettings && (
            <button
              ref={settingsButtonRef}
              type="button"
              className={settingsOpen ? 'profile-settings-button active' : 'profile-settings-button'}
              aria-label={selectedAnimationCycle === undefined
                ? 'Grass tint settings'
                : 'Animation settings'}
              aria-expanded={settingsOpen}
              onClick={() => setSettingsOpen((open) => !open)}
            >
              <SlidersHorizontal size={15} />
            </button>
          )}
        </div>
        <select
          id="block-profile"
          value={selectedBlockId}
          onChange={(event) => setBlockForSelection(event.target.value)}
        >
          {!selectedBlockId && <option value="" disabled>Mixed</option>}
          {blockProfiles.map((candidate) => (
            <option
              key={candidate.id}
              value={candidate.id}
              disabled={selectedEvidence.every(
                (entry) => {
                  // Batch choices must be valid for every possible world face
                  // represented by the current partial axis mapping.
                  const faces = possibleFacesForLocalNormal(
                    document.scene.axisMapping,
                    entry.localNormal,
                    sceneLatticeParity(document.scene),
                  )
                  return !sharedStatesForFaces(
                    candidate.id,
                    faces,
                    document.scanner.textureAlgorithm,
                  )
                },
              )}
            >
              {candidate.label}
              {selectedEvidence.some((entry) => {
                const faces = possibleFacesForLocalNormal(
                  document.scene.axisMapping,
                  entry.localNormal,
                  sceneLatticeParity(document.scene),
                )
                return !sharedStatesForFaces(
                  candidate.id,
                  faces,
                  document.scanner.textureAlgorithm,
                )
              })
                ? ' — No side face variants'
                : ''}
            </option>
          ))}
        </select>
        {settingsOpen && supportsBlockSettings && (
          <div
            ref={settingsMenuRef}
            className="block-settings-menu"
            aria-label={selectedAnimationCycle === undefined
              ? 'Grass tint controls'
              : 'Animation controls'}
          >
            {selectedAnimationCycle !== undefined && (
              <label className="range-field">
                <span>
                  Animation time{' '}
                  <output>{animationTick} / {selectedAnimationCycle} ticks</output>
                </span>
                <input
                  type="range"
                  aria-label="Animation time"
                  min="1"
                  max={selectedAnimationCycle}
                  step="1"
                  value={animationTick}
                  onChange={(event) =>
                    setAnimationTick(evidence.blockId, Number(event.target.value))
                  }
                />
              </label>
            )}
            {profile?.settings?.grassTint && (
              <>
                <div className="block-settings-menu-header">
                  <div className="block-settings-title">Grass tint</div>
                  <button
                    type="button"
                    className="reset-tint-button"
                    disabled={grassTintIsDefault}
                    onClick={() => updateBlockSettingsForSelection({
                      grassTint: { ...defaultGrassTintSettings },
                    })}
                  >
                    <RotateCcw size={12} /> Reset
                  </button>
                </div>
                <GrassTintPicker
                  value={{ temperature: resolvedTemperature, downfall: resolvedDownfall }}
                  onChange={(grassTint) => updateBlockSettingsForSelection({ grassTint })}
                />
              </>
            )}
          </div>
        )}
      </div>
      {profile ? (
        <div className="profile-note">
          <span style={{ background: profile.accent }} />
          {profile.notes}
        </div>
      ) : (
        <div className="profile-note">
          Choose a profile to apply it to all {selectedEvidence.length} selected faces.
        </div>
      )}
      {!multiple && profile && (
        <div className="candidate-section">
          <h3>Visible variant</h3>
          <div className="candidate-grid">
            {candidates.map((variant) => {
              const score = evidence.scores?.find((entry) => entry.variant === variant)?.score
              return (
                <button
                  type="button"
                  key={variant}
                  aria-pressed={evidence.selectedVariant === variant}
                  className={evidence.selectedVariant === variant ? 'candidate active' : 'candidate'}
                  onClick={() => setVariant(evidence.id, variant)}
                >
                  <div className="candidate-image">
                    {referenceUrl ? (
                      <img
                        src={renderedReferenceUrl}
                        alt=""
                        style={{ transform: variantTransformStyle(variant) }}
                      />
                    ) : (
                      <span className="candidate-unavailable">—</span>
                    )}
                  </div>
                  <span>
                    Variant {variant} · {score === undefined ? 'Manual' : `${Math.round(score * 100)}% match`}
                  </span>
                </button>
              )
            })}
          </div>
        </div>
      )}
      <FaceSelectionActions
        busy={busy}
        selectedIds={selectedIds}
        multiple={multiple}
        autoAnalyzeIds={autoAnalyzeIds}
        proposedIds={proposedIds}
        anySelectedHaveVariant={anySelectedHaveVariant}
        onAutoFill={onAutoFill}
      />
    </>
  )
}

function FaceSelectionActions({
  busy,
  selectedIds,
  multiple,
  autoAnalyzeIds,
  proposedIds,
  anySelectedHaveVariant,
  onAutoFill,
}: {
  busy: boolean
  selectedIds: string[]
  multiple: boolean
  autoAnalyzeIds: string[]
  proposedIds: string[]
  anySelectedHaveVariant: boolean
  onAutoFill: (evidenceIds?: string[]) => void
}) {
  const setEvidenceStatus = useEditorStore((state) => state.setEvidenceStatus)
  const flipSelectedFaces = useEditorStore((state) => state.flipSelectedFaces)
  const hasSelection = selectedIds.length > 0

  return (
    <div className="face-selection-actions" aria-label="Face selection actions">
      <div className="face-selection-action-row">
        <button
          type="button"
          className="secondary-button"
          onClick={flipSelectedFaces}
          disabled={!hasSelection}
        >
          <FlipHorizontal2 size={15} /> Flip visible side
        </button>
        <button
          type="button"
          className="secondary-button"
          onClick={() => setEvidenceStatus(selectedIds, 'unlabeled')}
          disabled={!anySelectedHaveVariant}
        >
          <RotateCcw size={15} /> Clear {multiple ? 'variants' : 'variant'}
        </button>
      </div>
      <div className="face-selection-action-row primary-row">
        <button
          type="button"
          className="primary-button"
          onClick={() => onAutoFill(autoAnalyzeIds)}
          disabled={busy || autoAnalyzeIds.length === 0}
          title={!hasSelection
            ? 'Select one or more faces first'
            : autoAnalyzeIds.length === 0
              ? 'Select at least one unlabeled face with a supported block profile'
              : undefined}
        >
          {busy ? <LoaderCircle className="spin" size={16} /> : <Sparkles size={16} />}
          Auto analyze
        </button>
        <button
          type="button"
          className="secondary-button"
          onClick={() => setEvidenceStatus(proposedIds, 'confirmed')}
          disabled={proposedIds.length === 0}
        >
          <Check size={15} /> Confirm
        </button>
      </div>
    </div>
  )
}

function BoxSelectPlaceholder() {
  return <div className="selection-placeholder"><span /><span /><span /><span /></div>
}

function ReviewFacePreview({
  document,
  evidence,
  top,
  right,
}: {
  document: EditorDocument
  evidence: FaceEvidence
  top: number
  right: number
}) {
  const meshFace = document.scene.faces.find((face) => face.id === evidence.faceId)
  const evidenceFace = faceForLocalNormal(
    document.scene.axisMapping,
    evidence.localNormal,
  )
  const [cropUrl, setCropUrl] = useState('')
  const [cropStatus, setCropStatus] = useState<
    'loading' | 'ready' | 'unresolved' | 'error'
  >('loading')
  const [displayReferenceUrl, setDisplayReferenceUrl] = useState('')
  const referenceUrl = evidenceFace
    ? referenceTextureForFace(evidence.blockId, evidenceFace)
    : undefined
  const displayVariant = evidence.selectedVariant ?? evidence.scores?.[0]?.variant
  const tentativeBestMatch = evidence.selectedVariant === undefined && displayVariant !== undefined
  const selectedTransform = displayVariant === undefined
    ? undefined
    : variantTransformStyle(displayVariant)

  useEffect(() => {
    let active = true
    if (
      !meshFace ||
      !evidenceFace ||
      !faceHasWorldOrientation(document.scene, meshFace)
    ) {
      setCropUrl('')
      setCropStatus('unresolved')
      return
    }
    const quad = worldAlignedFaceQuad(document.scene, meshFace)
    if (!quad) {
      setCropUrl('')
      setCropStatus('error')
      return
    }
    setCropUrl('')
    setCropStatus('loading')
    warpQuad(document.image.src, quad, 112)
      .then((crop) => {
        if (active) {
          setCropUrl(imageDataUrl(crop))
          setCropStatus('ready')
        }
      })
      .catch(() => {
        if (active) {
          setCropUrl('')
          setCropStatus('error')
        }
      })
    return () => {
      active = false
    }
  }, [document.image.src, document.scene, evidenceFace, meshFace])

  useEffect(() => {
    let active = true
    setDisplayReferenceUrl('')
    if (!referenceUrl) return
    colorizedReferenceTexture(
      referenceUrl,
      evidence.blockSettings?.grassTint ?? defaultGrassTintSettings,
      document.animationTicks?.[evidence.blockId] ?? 1,
      document.resourcePack,
    )
      .then((url) => {
        if (active) setDisplayReferenceUrl(url)
      })
      .catch(() => {
        if (active) setDisplayReferenceUrl(resolveTextureSource(referenceUrl, document.resourcePack))
      })
    return () => {
      active = false
    }
  }, [document.animationTicks, evidence.blockId, evidence.blockSettings?.grassTint, referenceUrl, document.resourcePack])

  return createPortal(
    <aside
      className="review-face-preview"
      style={{ top, right }}
      aria-label="Hovered face preview"
    >
      <div className="face-preview-item">
        <div className="face-preview">
          {cropStatus === 'ready' && cropUrl ? (
            <img src={cropUrl} alt="Unwarped analyzed face" />
          ) : cropStatus === 'loading' ? (
            <LoaderCircle className="spin" />
          ) : (
            <div className="reference-unavailable" role="status">
              {cropStatus === 'unresolved'
                ? 'World alignment unresolved'
                : 'Unable to unwarp this face'}
            </div>
          )}
        </div>
        <span className="face-preview-label">Unwarped face</span>
      </div>
      <div className="face-preview-item">
        <div className="face-preview reference">
          {referenceUrl ? (
            <img
              src={displayReferenceUrl || referenceUrl}
              alt={tentativeBestMatch
                ? `Best matching variant ${displayVariant}, below threshold`
                : displayVariant === undefined
                  ? 'No analysis result'
                  : `Selected variant ${displayVariant}`}
              style={selectedTransform
                ? { transform: selectedTransform }
                : undefined}
            />
          ) : (
            <div className="reference-unavailable">Reference unavailable</div>
          )}
        </div>
        <span className="face-preview-label">
          {displayVariant === undefined
            ? 'No analysis result'
            : `Variant ${displayVariant}`}
        </span>
      </div>
    </aside>,
    globalThis.document.body,
  )
}

function ReviewInspector({ busy, onAutoFill }: Pick<InspectorProps, 'busy' | 'onAutoFill'>) {
  const document = useEditorStore((state) => state.document)
  const selectedIds = useEditorStore((state) => state.selectedEvidenceIds)
  const updateScanner = useEditorStore((state) => state.updateScanner)
  const acceptProposed = useEditorStore((state) => state.acceptProposed)
  const clearReviewQueue = useEditorStore((state) => state.clearReviewQueue)
  const inspectEvidence = useEditorStore((state) => state.inspectEvidence)
  const setHoveredEvidence = useEditorStore((state) => state.setHoveredEvidence)
  const toggleEvidenceConfirmation = useEditorStore(
    (state) => state.toggleEvidenceConfirmation,
  )
  const [preview, setPreview] = useState<{
    evidenceId: string
    top: number
    right: number
  } | null>(null)
  useEffect(() => () => setHoveredEvidence(null), [setHoveredEvidence])
  const reviewItems = useMemo(
    () =>
      document.evidence
        .filter(
          (entry) =>
            entry.scores !== undefined &&
            entry.scores.length > 0,
        )
        .sort(
          (a, b) => {
            const aCoordinate =
              mappedAnchorOffset(
                document.scene,
                document.anchorFaceId,
                a.latticeCoordinate,
              ) ??
              a.latticeCoordinate
            const bCoordinate =
              mappedAnchorOffset(
                document.scene,
                document.anchorFaceId,
                b.latticeCoordinate,
              ) ??
              b.latticeCoordinate
            return (
              // Put the clearest proposals first, then use stable spatial
              // ordering so equal-confidence rows do not jump around.
              (b.confidence ?? -1) - (a.confidence ?? -1) ||
              aCoordinate.y - bCoordinate.y ||
              aCoordinate.z - bCoordinate.z ||
              aCoordinate.x - bCoordinate.x
            )
          },
        ),
    [document.anchorFaceId, document.evidence, document.scene],
  )
  const counts = useMemo(
    () =>
      reviewItems.reduce(
        (result, entry) => {
          result[entry.reviewStatus] += 1
          return result
        },
        { unlabeled: 0, proposed: 0, confirmed: 0 },
      ),
    [reviewItems],
  )
  const proposedCount = reviewItems.filter(
    (entry) => entry.reviewStatus === 'proposed',
  ).length
  const previewEvidence = preview
    ? reviewItems.find((entry) => entry.id === preview.evidenceId)
    : undefined

  const showPreview = (evidenceId: string, element: HTMLElement) => {
    const rect = element.getBoundingClientRect()
    const previewHeight = 168
    setHoveredEvidence(evidenceId)
    setPreview({
      evidenceId,
      top: Math.min(
        Math.max(72, rect.top + rect.height / 2 - previewHeight / 2),
        Math.max(72, window.innerHeight - previewHeight - 8),
      ),
      right: window.innerWidth - rect.left + 10,
    })
  }

  return (
    <>
      <SectionTitle icon={ScanSearch} eyebrow="Automatic proposals" title="Analyzed faces" />
      <div className="review-metrics">
        <div><strong>{counts.unlabeled}</strong><span>Unlabeled</span></div>
        <div><strong>{counts.proposed}</strong><span>Proposed</span></div>
        <div><strong>{counts.confirmed}</strong><span>Confirmed</span></div>
      </div>
      <label className="range-field">
        <span>
          Proposal threshold
          <b>{document.scanner.confidenceThreshold.toFixed(2)}</b>
        </span>
        <input
          type="range"
          aria-label="Proposal threshold"
          min="0.05"
          max="0.35"
          step="0.01"
          value={document.scanner.confidenceThreshold}
          onChange={(event) => updateScanner({ confidenceThreshold: Number(event.target.value) })}
        />
      </label>
      <p className="review-help">
        Accept proposed variants in bulk, or select a row to inspect and correct that face.
      </p>
      <div className="review-actions" aria-label="Auto Analyze actions">
        <button className="secondary-button" type="button" onClick={() => onAutoFill(selectedIds)} disabled={busy || selectedIds.length === 0}>
          <Sparkles size={15} /> Re-analyze selection
        </button>
        <button className="secondary-button" type="button" onClick={clearReviewQueue} disabled={reviewItems.length === 0}>
          <Trash2 size={15} /> Clear queue
        </button>
        <button className="primary-button" type="button" onClick={acceptProposed} disabled={proposedCount === 0}>
          <Check size={15} /> Accept proposed ({proposedCount})
        </button>
      </div>
      <div
        className="review-list"
        onMouseLeave={() => {
          setHoveredEvidence(null)
          setPreview(null)
        }}
      >
        {reviewItems.length === 0 ? (
          <div className="list-empty">
            No analyzed faces yet. Select faces and use Auto analyze.
          </div>
        ) : (
          reviewItems.map((entry) => {
            const bestVariant = entry.scores?.[0]?.variant
            const tentativeBestMatch =
              entry.selectedVariant === undefined && bestVariant !== undefined
            const coordinate =
              mappedAnchorOffset(
                document.scene,
                document.anchorFaceId,
                entry.latticeCoordinate,
              ) ?? entry.latticeCoordinate
            return (
              <div
                key={entry.id}
                className={`review-item ${entry.reviewStatus}`}
                onClick={() => inspectEvidence(entry.id)}
                onKeyDown={(event) => {
                  if (event.key !== 'Enter' && event.key !== ' ') return
                  event.preventDefault()
                  inspectEvidence(entry.id)
                }}
                onMouseEnter={(event) => showPreview(entry.id, event.currentTarget)}
                tabIndex={0}
                title="Inspect this face"
              >
                <span className="review-state" />
                <div>
                <strong>{coordinate.x}, {coordinate.y}, {coordinate.z}</strong>
                <span>{blockProfileMap.get(entry.blockId)?.label} · {entry.stateCount}-state</span>
              </div>
              <div className="review-result">
                <strong>
                  {entry.confidence === undefined ? 'Δ —' : `Δ ${entry.confidence.toFixed(2)}`}
                </strong>
                <small>
                  Variant {entry.selectedVariant ?? bestVariant ?? '—'}
                </small>
              </div>
              <button
                type="button"
                className={`review-confirm-toggle${
                  entry.reviewStatus === 'confirmed' ? ' confirmed' : ''
                }`}
                aria-label={`${
                  entry.reviewStatus === 'confirmed' ? 'Unconfirm' : 'Confirm'
                } face ${coordinate.x}, ${coordinate.y}, ${coordinate.z}`}
                title={entry.reviewStatus === 'confirmed'
                  ? 'Unconfirm face'
                  : tentativeBestMatch
                    ? `Confirm best match (Variant ${bestVariant})`
                    : 'Confirm face'}
                disabled={bestVariant === undefined}
                onClick={(event) => {
                  event.stopPropagation()
                  toggleEvidenceConfirmation(entry.id)
                }}
              >
                <Check size={15} />
              </button>
            </div>
            )
          })
        )}
      </div>
      {preview && previewEvidence ? (
        <ReviewFacePreview
          document={document}
          evidence={previewEvidence}
          top={preview.top}
          right={preview.right}
        />
      ) : null}
    </>
  )
}

function FacesWorkspace(props: Pick<InspectorProps, 'busy' | 'onAutoFill'>) {
  const faceTab = useEditorStore((state) => state.faceTab)
  const setFaceTab = useEditorStore((state) => state.setFaceTab)
  const selectedCount = useEditorStore((state) => state.selectedEvidenceIds.length)
  const analyzedCount = useEditorStore(
    (state) =>
      state.document.evidence.filter(
        (entry) =>
          entry.scores !== undefined &&
          entry.scores.length > 0,
      ).length,
  )

  return (
    <div className="faces-workspace">
      <div className="faces-toolbar">
        <div className="face-tabs" role="tablist" aria-label="Face evidence">
          <button
            type="button"
            role="tab"
            aria-selected={faceTab === 'selection'}
            className={faceTab === 'selection' ? 'active' : ''}
            onClick={() => setFaceTab('selection')}
          >
            Selection <span>{selectedCount}</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={faceTab === 'review'}
            className={faceTab === 'review' ? 'active' : ''}
            onClick={() => setFaceTab('review')}
          >
            Auto Analyze <span>{analyzedCount}</span>
          </button>
        </div>
        <ResourcePackPicker busy={props.busy} />
      </div>
      {faceTab === 'selection'
        ? <FaceInspector {...props} />
        : <ReviewInspector {...props} />}
    </div>
  )
}

function ExportInspector() {
  const document = useEditorStore((state) => state.document)
  const updateScanner = useEditorStore((state) => state.updateScanner)
  const updateBounds = useEditorStore((state) => state.updateBounds)
  const [dialogOpen, setDialogOpen] = useState(false)
  const format = document.scanner.exportFormat
  const validation = validateForExport(document, 'native', format)
  const bounds = document.scanner.bounds
  const bedrockEdition = document.scanner.textureAlgorithm === 'Bedrock'
  const hasOffsets = activeBlockOffsets(document).length > 0

  const downloadConfig = () => {
    if (validation.errors.length > 0) return
    const file = exportFileFor(document, format)
    downloadBlob(new Blob([file.content], { type: file.mime }), file.filename)
  }

  return (
    <div className="export-inspector">
      <SectionTitle icon={Download} title="Export" />
      <div className="search-evidence">
        <div className="field-label search-evidence-heading">
          Search evidence
          <InfoTip label="Search evidence information">
            Enable either evidence type or combine both. Active block offsets
            must match exactly; error tolerance applies only to textures.
          </InfoTip>
        </div>
        <div className="search-evidence-options">
          <div className="search-evidence-option">
            <label className="check-field" title={[
              'Search using confirmed texture variants on labeled block faces.',
              'Choose the algorithm for your Minecraft version or renderer.',
              'Error tolerance allows texture mismatches; unconfirmed proposals are excluded.',
            ].join('\n')}>
              Texture rotations
              <input type="checkbox" checked={document.scanner.textureEnabled}
                onChange={(event) => updateScanner({ textureEnabled: event.target.checked })} />
            </label>
          </div>
          <div className={bedrockEdition ? 'search-evidence-option setting-disabled' : 'search-evidence-option'}>
            <label className="check-field" title={bedrockEdition ? blockOffsetsUnavailable : [
              'Search using the measured displacement of decorations such as grass and flowers.',
              'All Active observations are strict constraints; Ignore observations are excluded.',
              'Offsets constrain X/Z, so Y is unconstrained unless textures are also enabled.',
              'Horizontal rotations rotate both the block positions and their displacements.',
            ].join('\n')}>
              Block offsets
              <input type="checkbox" checked={blockOffsetSearchEnabled(document.scanner)} disabled={bedrockEdition}
                onChange={(event) => updateScanner({ offsetsEnabled: event.target.checked })} />
            </label>
          </div>
        </div>
      </div>

      {(() => {
        const algorithmDisabled = !document.scanner.textureEnabled || bedrockEdition
        const algorithmTitle = bedrockEdition
          ? 'Bedrock Edition uses the Bedrock texture algorithm. Switch to Java in the top bar to choose a Java or Sodium algorithm.'
          : !document.scanner.textureEnabled
            ? 'This setting is only relevant when texture rotations are used.'
            : undefined
        return (
          <div className={algorithmDisabled ? 'field setting-disabled' : 'field'}
            title={algorithmTitle}>
            <div className="field-label">
              <span>Texture algorithm</span>
              <InfoTip label="Algorithm version reference">
                {!document.scanner.textureEnabled
                  ? 'This setting is only relevant when texture rotations are used.'
                  : <TextureAlgorithmReference />}
              </InfoTip>
            </div>
            <select
              disabled={algorithmDisabled}
              title={algorithmTitle}
              aria-label="Texture algorithm"
              value={document.scanner.textureAlgorithm}
              onChange={(event) =>
                updateScanner({ textureAlgorithm: event.target.value as TextureAlgorithm })
              }
            >
              {textureAlgorithms.map((algorithm) => (
                <option
                  disabled={bedrockEdition ? algorithm !== 'Bedrock' : algorithm === 'Bedrock'}
                  key={algorithm}
                  value={algorithm}
                >
                  {algorithm}
                </option>
              ))}
            </select>
          </div>
        )
      })()}
      <label className={hasOffsets ? 'field setting-disabled' : 'field'}
        title={hasOffsets ? 'Block offsets use fanda857 & epic10l2’s fast bit lifting algorithm, which makes this setting irrelevant.' : undefined}>
        <div className="field-label">
          <span>Scan order</span>
          <InfoTip label="Scan order information">
            {hasOffsets ? 'Block offsets use fanda857 & epic10l2’s fast bit lifting algorithm, which makes this setting irrelevant.' : <>
            Active block offsets use an automatic traversal to prune candidates.
            Otherwise, the selected scan order applies.
            <br />
            "Linear" starts from -X and end in +X, then -Z to +Z.
            <br />
            "Spiral" starts from the center and spirals outward clockwise.
            <br />
            "Reverse spiral" follows the same path from the outside inward.
            </>}
          </InfoTip>
        </div>
        <select
          aria-label="Scan order"
          disabled={hasOffsets}
          title={hasOffsets ? 'Block offsets use fanda857 & epic10l2’s fast bit lifting algorithm, which makes this setting irrelevant.' : undefined}
          value={hasOffsets ? 'offsets' : document.scanner.scanOrder}
          onChange={(event) =>
            updateScanner({ scanOrder: event.target.value as ScanOrder })
          }
        >
          <option value="offsets" disabled>Fast bit lifting (block offsets)</option>
          {scanOrders.map((scanOrder) => (
            <option key={scanOrder} value={scanOrder}>{scanOrder}</option>
          ))}
        </select>
      </label>
      <div className="subsection">
        <div className="field-label subsection-label">
          Automatic horizontal rotations
          <InfoTip label="XZ rotations to search information">
            This setting is necessary when the cardinal direction of the camera is unknown.
            <br />
            The scanner searches each selected rotation around the anchor: 0°, 90°, 180°, or 270°.
            This rotates texture constraints, block positions, and measured X/Z displacements together. Vertical displacements stay unchanged.
            <br />
            If the camera is known to be facing a specific direction, uncheck the other directions to reduce search time.
            <br />
            <br />
            For stone/deepslate/bedrock/sculk textures alone, 0° and 180° are enough.
            With block offsets enabled, keep all four rotations if the compass direction is unknown.
          </InfoTip>
        </div>
        <div className="direction-list" aria-label="Directions to search">
          {searchDirections.map((direction) => {
            const checked = document.scanner.directions.includes(direction)
            return (
              <label className="check-field" key={direction}>
                <input
                  type="checkbox"
                  checked={checked}
                  onChange={(event) => {
                    const directions = searchDirections.filter(
                      (candidate) =>
                        candidate === direction
                          ? event.target.checked
                          : document.scanner.directions.includes(candidate),
                    ) as SearchDirection[]
                    updateScanner({ directions })
                  }}
                />
                {direction}°
              </label>
            )
          })}
        </div>
      </div>
      <div className="subsection">
        <div className="field-label subsection-label search-area-heading">
          <span>Search area</span>
          <SearchAreaPresets bounds={bounds} updateBounds={updateBounds} verticalEnabled={document.scanner.textureEnabled} />
        </div>
        <div className="bounds-grid">
          {(['x', 'y', 'z'] as const).map((axis) => (
            <div key={axis} className={axis === 'y' && !document.scanner.textureEnabled ? 'bounds-row setting-disabled' : 'bounds-row'}
              title={axis === 'y' && !document.scanner.textureEnabled ? 'This setting is only relevant when texture rotations are used.' : undefined}>
              <b>{axis.toUpperCase()}</b>
              <NumberField
                label="Start"
                disabled={axis === 'y' && !document.scanner.textureEnabled}
                disabledReason="This setting is only relevant when texture rotations are used."
                value={bounds[`${axis}Start`]}
                onChange={(value) =>
                  updateBounds({ [`${axis}Start`]: value } as Partial<typeof bounds>)
                }
              />
              <NumberField
                label="End"
                disabled={axis === 'y' && !document.scanner.textureEnabled}
                disabledReason="This setting is only relevant when texture rotations are used."
                value={bounds[`${axis}End`]}
                onChange={(value) =>
                  updateBounds({ [`${axis}End`]: value } as Partial<typeof bounds>)
                }
              />
            </div>
          ))}
        </div>
      </div>
      <div className="subsection">
        <NumberField
          label="Error tolerance"
          disabled={!document.scanner.textureEnabled}
          disabledReason="This setting is only relevant when texture rotations are used."
          value={document.scanner.errorTolerance}
          min={0}
          info={<>The maximum amount of texture mismatches allowed by the scanner.<br />High error tolerance increases search time.</>}
          onChange={(errorTolerance) => updateScanner({ errorTolerance })}
        />
      </div>
      <details className={document.scanner.textureEnabled ? 'advanced-settings' : 'advanced-settings setting-disabled'}
        title={document.scanner.textureEnabled ? undefined : 'These settings are only relevant when texture rotations are used.'}>
        <summary>CoordsFinder settings (advanced)</summary>
        <p className="field-help">
          These options only affect the CoordsFinder configuration.
        </p>
        <div className="field-grid two">
          <NumberField label="CPU tile size X" disabled={!document.scanner.textureEnabled} disabledReason="This setting is only relevant when texture rotations are used." value={document.scanner.cpuTileSize.x} min={1} onChange={(x) => updateScanner({ cpuTileSize: { ...document.scanner.cpuTileSize, x } })} />
          <NumberField label="CPU tile size Z" disabled={!document.scanner.textureEnabled} disabledReason="This setting is only relevant when texture rotations are used." value={document.scanner.cpuTileSize.z} min={1} onChange={(z) => updateScanner({ cpuTileSize: { ...document.scanner.cpuTileSize, z } })} />
          <NumberField label="GPU tile size X" disabled={!document.scanner.textureEnabled} disabledReason="This setting is only relevant when texture rotations are used." value={document.scanner.gpuTileSize.x} min={1} onChange={(x) => updateScanner({ gpuTileSize: { ...document.scanner.gpuTileSize, x } })} />
          <NumberField label="GPU tile size Z" disabled={!document.scanner.textureEnabled} disabledReason="This setting is only relevant when texture rotations are used." value={document.scanner.gpuTileSize.z} min={1} onChange={(z) => updateScanner({ gpuTileSize: { ...document.scanner.gpuTileSize, z } })} />
          <label className="check-field">
            <input type="checkbox" disabled={!document.scanner.textureEnabled} checked={document.scanner.verbose} onChange={(event) => updateScanner({ verbose: event.target.checked })} />
            verbose logging
          </label>
        </div>
      </details>
      <div className="export-inspector-footer">
        <button
          className="primary-button full"
          onClick={() => setDialogOpen(true)}
          type="button"
        >
          <ScanSearch size={16} /> Export / Run
        </button>
      </div>
      <ExportRunDialog
        document={document}
        onClose={() => setDialogOpen(false)}
        onDownload={downloadConfig}
        open={dialogOpen}
      />
    </div>
  )
}

export function Inspector(props: InspectorProps) {
  const step = useEditorStore((state) => state.step)

  return (
    <aside className="inspector">
      <div className="inspector-scroll">
        {step === 'grid' && <GeometryInspector />}
        {step === 'faces' && <FacesWorkspace busy={props.busy} onAutoFill={props.onAutoFill} />}
        {step === 'offsets' && <OffsetInspector busy={props.busy} />}
        {step === 'export' && <ExportInspector />}
      </div>
    </aside>
  )
}
