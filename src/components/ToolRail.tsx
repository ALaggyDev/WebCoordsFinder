import {
  LuBox as Box,
  LuCompass as Compass,
  LuCrosshair as Crosshair,
  LuEraser as Eraser,
  LuMove3D as Move3d,
  LuRedo2 as Redo2,
  LuUndo2 as Undo2,
} from 'react-icons/lu'
import { SiDiscord, SiGithub, SiYoutube } from 'react-icons/si'
import type { EditorTool } from '../domain/types'
import {
  isWorldUpResolved,
  sceneLatticeParity,
} from '../domain/geometry'
import { useEditorStore } from '../store/editorStore'

// Tool definitions share the visible shortcut labels; global key handling
// lives in App so shortcuts also work when the canvas lacks focus.
const tools: Array<{ id: EditorTool; label: string; icon: typeof Crosshair; shortcut: string }> = [
  { id: 'anchor', label: 'Select anchor block', icon: Crosshair, shortcut: 'A' },
  { id: 'plane', label: 'Draw initial grid', icon: Box, shortcut: 'G' },
  { id: 'extrude', label: 'Extrude selected edges', icon: Move3d, shortcut: 'E' },
]

export function ToolRail() {
  const selectedOffsetId = useEditorStore((state) => state.selectedOffsetId)
  const deleteOffset = useEditorStore((state) => state.deleteOffset)
  const tool = useEditorStore((state) => state.tool)
  const scene = useEditorStore((state) => state.document.scene)
  const setTool = useEditorStore((state) => state.setTool)
  const startUpOrientation = useEditorStore((state) => state.startUpOrientation)
  const startHorizontalOrientation = useEditorStore(
    (state) => state.startHorizontalOrientation,
  )
  const undo = useEditorStore((state) => state.undo)
  const redo = useEditorStore((state) => state.redo)
  const deleteSelectedFaces = useEditorStore((state) => state.deleteSelectedFaces)
  const canUndo = useEditorStore((state) => state.past.length > 0)
  const canRedo = useEditorStore((state) => state.future.length > 0)
  const hasGeometry = useEditorStore(
    (state) => state.document.scene.projection !== null,
  )
  const hasSelectedEdges = useEditorStore((state) => state.selectedEdges.length > 0)
  const hasSelectedFaces = useEditorStore(
    (state) => state.selectedEvidenceIds.length > 0,
  )

  return (
    <aside className="tool-rail" aria-label="Canvas tools">
      <div className="tool-group">
        {tools.map(({ id, label, icon: Icon, shortcut }) => (
          <button
            key={id}
            type="button"
            className={tool === id ? 'tool-button active' : 'tool-button'}
            onClick={() => setTool(id)}
            disabled={
              // Only one base grid is allowed, and extrusion needs an explicit
              // connected edge selection.
              (id === 'plane' && hasGeometry) ||
              (id === 'anchor' && !hasGeometry) ||
              (id === 'extrude' && !hasSelectedEdges)
            }
            title={`${label} (${shortcut})`}
            aria-label={label}
          >
            <Icon size={19} />
            <span>{shortcut}</span>
          </button>
        ))}
        {scene.projection && (
          <button
            type="button"
            className={tool === 'orient' ? 'tool-button active' : 'tool-button'}
            onClick={() => {
              if (
                isWorldUpResolved(scene.axisMapping) &&
                sceneLatticeParity(scene) !== undefined
              ) {
                startHorizontalOrientation()
              } else {
                startUpOrientation()
              }
            }}
            title="Set World Orientation (D)"
            aria-label="Set World Orientation"
          >
            <Compass size={19} />
            <span>D</span>
          </button>
        )}
        <button
          type="button"
          className="tool-button"
          onClick={selectedOffsetId ? () => deleteOffset(selectedOffsetId) : deleteSelectedFaces}
          disabled={selectedOffsetId ? false : !hasSelectedFaces}
          title={selectedOffsetId ? 'Delete selected decoration (X / Backspace / Delete)' : 'Delete selected faces (X / Backspace / Delete)'}
          aria-label={selectedOffsetId ? 'Delete selected decoration' : 'Delete selected faces'}
        >
          <Eraser size={19} />
          <span>X</span>
        </button>
      </div>
      <div className="tool-group bottom">
        <button
          type="button"
          className="tool-button"
          onClick={undo}
          disabled={!canUndo}
          title="Undo (Ctrl+Z)"
          aria-label="Undo"
        >
          <Undo2 size={19} />
        </button>
        <button
          type="button"
          className="tool-button"
          onClick={redo}
          disabled={!canRedo}
          title="Redo (Ctrl+Y)"
          aria-label="Redo"
        >
          <Redo2 size={19} />
        </button>
        <a
          className="tool-button social-link"
          href="https://github.com/ALaggyDev/WebCoordsFinder"
          target="_blank"
          rel="noreferrer"
          title="WebCoordsFinder on GitHub"
          aria-label="Open Github"
        >
          <SiGithub size={19} aria-hidden="true" />
        </a>
        <a
          className="tool-button social-link"
          href="https://discord.gg/jSpsqjyXYM"
          target="_blank"
          rel="noreferrer"
          title="Discord"
          aria-label="Open Discord invite"
        >
          <SiDiscord size={19} aria-hidden="true" />
        </a>
        <a
          className="tool-button social-link"
          href="https://www.youtube.com/watch?v=gXTN9DD_Cp0"
          target="_blank"
          rel="noreferrer"
          title="YouTube"
          aria-label="Open YouTube Video"
        >
          <SiYoutube size={19} aria-hidden="true" />
        </a>
      </div>
    </aside>
  )
}
