// Top-bar tests protect the distinction between opening a new image and opening
// the local project library.
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createEmptyDocument, useEditorStore } from '../store/editorStore'
import { TopBar } from './TopBar'

const projects = [
  {
    id: 'project-a',
    createdAt: 2,
    name: 'Nether ceiling',
    imageName: 'nether.png',
    imageKey: 'image-a',
    imageWidth: 1920,
    imageHeight: 1080,
    faceCount: 24,
    evidenceCount: 24,
    confirmedCount: 12,
    proposedCount: 12,
    anchorSet: true,
    compassResolved: true,
    textureAlgorithm: 'Vanilla-3' as const,
    updatedAt: 2,
  },
]

beforeEach(() => {
  useEditorStore.setState({ step: 'grid' })
})

afterEach(cleanup)

describe('top bar project actions', () => {
  it('keeps Faces and Export accessible for a planar perspective solve', () => {
    useEditorStore.setState({ document: createEmptyDocument(), step: 'grid' })
    useEditorStore.getState().addBaseFaces([
      { x: 40, y: 100 },
      { x: 360, y: 100 },
      { x: 300, y: 300 },
      { x: 100, y: 300 },
    ])

    render(
      <TopBar
        activeProjectId="project-a"
        projects={projects}
        onOpenImage={vi.fn()}
        onOpenProjects={vi.fn()}
      />,
    )

    expect(screen.getByRole('button', { name: /Faces/ })).toBeEnabled()
    expect(screen.getByRole('button', { name: /Export/ })).toBeEnabled()
    expect(screen.getByRole('button', { name: /Geometry/ })).toBeEnabled()

    fireEvent.click(screen.getByRole('button', { name: /Faces/ }))
    expect(useEditorStore.getState().step).toBe('faces')
  })

  it('toggles Java and Bedrock editions from the top bar', () => {
    const document = createEmptyDocument()
    document.scanner.textureAlgorithm = 'Sodium-2'
    document.scanner.javaTextureAlgorithm = 'Sodium-2'
    document.scanner.gameVersion = '1.19.3'
    useEditorStore.setState({ document, step: 'grid' })
    render(
      <TopBar
        activeProjectId="project-a"
        projects={projects}
        onOpenImage={vi.fn()}
        onOpenProjects={vi.fn()}
      />,
    )
    const group = screen.getByRole('group', { name: 'Java / Bedrock' })
    const java = within(group).getByRole('button', { name: 'Java' })
    const bedrock = within(group).getByRole('button', { name: 'Bedrock' })
    const offsets = screen.getByRole('button', { name: /Offsets/ })
    expect(java).toHaveAttribute('aria-pressed', 'true')
    expect(bedrock).toHaveAttribute('aria-pressed', 'false')
    fireEvent.click(offsets)
    expect(useEditorStore.getState().step).toBe('offsets')

    fireEvent.click(bedrock)
    expect(useEditorStore.getState().document.scanner).toMatchObject({
      textureAlgorithm: 'Bedrock',
      javaTextureAlgorithm: 'Sodium-2',
      gameVersion: '26.71',
    })
    expect(bedrock).toHaveAttribute('aria-pressed', 'true')
    expect(offsets).toBeDisabled()
    expect(useEditorStore.getState().step).toBe('faces')

    fireEvent.click(java)
    expect(useEditorStore.getState().document.scanner).toMatchObject({
      textureAlgorithm: 'Sodium-2',
      javaTextureAlgorithm: 'Sodium-2',
      gameVersion: '1.19.3',
    })
    expect(java).toHaveAttribute('aria-pressed', 'true')
    expect(offsets).toBeEnabled()
  })

  it('disables the edition toggle without an active project', () => {
    render(
      <TopBar
        activeProjectId={null}
        projects={[]}
        onOpenImage={vi.fn()}
        onOpenProjects={vi.fn()}
      />,
    )
    expect(screen.getByRole('group', { name: 'Java / Bedrock' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Java' })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Bedrock' })).toBeDisabled()
  })

  it('opens an image from the former privacy-badge position', () => {
    const onOpenImage = vi.fn()
    render(
      <TopBar
        activeProjectId="project-a"
        projects={projects}
        onOpenImage={onOpenImage}
        onOpenProjects={vi.fn()}
      />,
    )

    const openImageButton = screen.getByRole('button', { name: 'Open image' })
    expect(openImageButton).toHaveClass('primary-button')

    fireEvent.click(openImageButton)

    expect(onOpenImage).toHaveBeenCalledOnce()
  })

  it('opens the separate project dialog from the project control', () => {
    const onOpenProjects = vi.fn()
    render(
      <TopBar
        activeProjectId="project-a"
        projects={projects}
        onOpenImage={vi.fn()}
        onOpenProjects={onOpenProjects}
      />,
    )

    fireEvent.click(
      screen.getByRole('button', { name: /Project.*Nether ceiling/i }),
    )

    expect(onOpenProjects).toHaveBeenCalledOnce()
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('opens a read-only keybindings popup', () => {
    render(
      <TopBar
        activeProjectId="project-a"
        projects={projects}
        onOpenImage={vi.fn()}
        onOpenProjects={vi.fn()}
      />,
    )

    fireEvent.click(screen.getByRole('button', { name: 'Keybindings' }))

    expect(screen.getByRole('dialog', { name: 'Keybindings' })).toBeInTheDocument()
    expect(screen.getByText('Delete selected faces')).toBeInTheDocument()
    expect(screen.getByText('Delete white calibration point')).toBeInTheDocument()
    expect(screen.getByText('Toggle visualizations')).toBeInTheDocument()
    expect(screen.getAllByText('Ctrl')).not.toHaveLength(0)
  })

  it('opens the information menu and navigates to a page', () => {
    const onNavigate = vi.fn()
    render(
      <TopBar
        activeProjectId="project-a"
        projects={projects}
        onNavigate={onNavigate}
        onOpenImage={vi.fn()}
        onOpenProjects={vi.fn()}
      />,
    )

    fireEvent.click(screen.getByRole('button', { name: 'Information pages' }))
    fireEvent.click(screen.getByRole('menuitem', { name: 'How to use' }))

    expect(onNavigate).toHaveBeenCalledWith('/info/how-to-use')
  })

  it('shows site navigation instead of editor controls on an information page', () => {
    render(
      <TopBar
        activeProjectId="project-a"
        currentPath="/info/faq"
        projects={projects}
        onOpenImage={vi.fn()}
        onOpenProjects={vi.fn()}
      />,
    )

    expect(screen.getByRole('button', { name: 'Back to editor' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'FAQ' })).toHaveClass('active')
    expect(screen.queryByRole('button', { name: 'Open image' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Keybindings' })).not.toBeInTheDocument()
  })
})
