import { useCallback, useEffect, useEffectEvent, useRef, useState, type DragEvent } from 'react'
import {
  LuTriangleAlert as AlertTriangle,
  LuCircleCheck as CheckCircle2,
  LuCrosshair as Crosshair,
  LuFolderOpen as FolderOpen,
  LuImagePlus as ImagePlus,
  LuInfo as Info,
  LuLoaderCircle as LoaderCircle,
  LuShieldCheck as ShieldCheck,
  LuX as X,
} from 'react-icons/lu'
import './App.css'
import { EditorCanvas } from './components/EditorCanvas'
import { Inspector } from './components/Inspector'
import {
  ProjectDialog,
  type ExampleProjectState,
  type ProjectDialogTab,
} from './components/ProjectDialog'
import { ToolRail } from './components/ToolRail'
import { TopBar } from './components/TopBar'
import { V2DemoDialog } from './components/V2DemoDialog'
import { convertV2Project, receiveV2Project, transferId } from './domain/v2Transfer'
import { InfoPage } from './components/InfoPages'
import { appPathFromLocation, type AppPath } from './domain/appRoutes'
import type {
  AutoAnalyzeJob,
  AutoAnalyzeRequest,
  AutoAnalyzeResponse,
} from './domain/analysisProtocol'
import {
  exampleProjects,
  loadExampleProject,
  type ExampleProjectId,
} from './domain/examples'
import {
  faceHasWorldOrientation,
  faceForLocalNormal,
  isWorldUpResolved,
  sceneLatticeParity,
  worldAlignedFaceQuad,
} from './domain/geometry'
import {
  buildProjectBundle,
  downloadBlob,
  readProjectBundle,
} from './domain/projectBundle'
import {
  blockProfileMap,
  referenceTextureForFace,
  variantsForFace,
} from './domain/references'
import type { EditorDocument } from './domain/types'
import {
  clearAllData,
  deleteProject,
  getActiveProjectId,
  listProjects,
  loadProject,
  persistImage,
  persistProject,
  setActiveProjectId as rememberActiveProject,
  type ProjectSummary,
  type StoredProject,
} from './storage/db'
import {
  createEmptyDocument,
  normalizeEditorDocument,
  useEditorStore,
} from './store/editorStore'

/*
 * App coordinates browser-owned resources around the editor store: project
 * hydration/autosave, object URL lifetimes, global shortcuts, imports/exports,
 * and background texture analysis.
 */
type ToastKind = 'success' | 'warning' | 'info'

interface ToastState {
  message: string
  kind: ToastKind
}

function restoreStoredDocument(saved: StoredProject) {
  const restored = normalizeEditorDocument(saved.document)
  if (saved.imageBlob) {
    // Persisted documents omit session-scoped blob URLs, so opening a project
    // creates a fresh URL from its separately stored image asset.
    restored.image.src = URL.createObjectURL(saved.imageBlob)
    restored.image.mime = saved.imageBlob.type || restored.image.mime
  } else if (!restored.image.src) {
    throw new Error('This project is missing its source image.')
  }
  return restored
}

function revokeObjectUrl(source: string): void {
  if (source.startsWith('blob:')) URL.revokeObjectURL(source)
}

function projectNameFromFile(file: File): string {
  return file.name.replace(/\.[^.]+$/, '').trim() || 'Untitled project'
}

function uniqueProjectName(base: string, projects: ProjectSummary[]): string {
  const names = new Set(projects.map((project) => project.name.toLowerCase()))
  if (!names.has(base.toLowerCase())) return base
  let suffix = 2
  while (names.has(`${base} ${suffix}`.toLowerCase())) suffix += 1
  return `${base} ${suffix}`
}

function App() {
  const imageInputRef = useRef<HTMLInputElement>(null)
  const projectInputRef = useRef<HTMLInputElement>(null)
  const examplePreviewUrlsRef = useRef<string[]>([])
  const requestedExampleIdsRef = useRef(new Set<ExampleProjectId>())
  const deletingProjectIdsRef = useRef(new Set<string>())
  const [busy, setBusy] = useState(false)
  const [hydrated, setHydrated] = useState(false)
  const [incomingV2Id] = useState(() => transferId(window.location.hash))
  const [activeProjectId, setActiveProjectId] = useState<string | null>(null)
  const [projects, setProjects] = useState<ProjectSummary[]>([])
  const [projectPreviews, setProjectPreviews] = useState<
    Record<string, string | undefined>
  >({})
  const [projectDialogOpen, setProjectDialogOpen] = useState(false)
  const [projectDialogInitialTab, setProjectDialogInitialTab] =
    useState<ProjectDialogTab>('projects')
  const [exampleStates, setExampleStates] = useState<
    Partial<Record<ExampleProjectId, ExampleProjectState>>
  >({})
  const [clearDialogOpen, setClearDialogOpen] = useState(false)
  const [pendingDeleteProjectId, setPendingDeleteProjectId] =
    useState<string | null>(null)
  const [toast, setToast] = useState<ToastState>()
  const [currentPath, setCurrentPath] = useState<AppPath>(() =>
    appPathFromLocation(window.location.pathname),
  )
  const document = useEditorStore((state) => state.document)
  const selectedEvidenceIds = useEditorStore((state) => state.selectedEvidenceIds)
  const loadDocument = useEditorStore((state) => state.loadDocument)
  const applyAnalysisResults = useEditorStore((state) => state.applyAnalysisResults)
  const setFaceTab = useEditorStore((state) => state.setFaceTab)
  const setProjectName = useEditorStore((state) => state.setProjectName)
  const setTool = useEditorStore((state) => state.setTool)
  const startUpOrientation = useEditorStore((state) => state.startUpOrientation)
  const startHorizontalOrientation = useEditorStore(
    (state) => state.startHorizontalOrientation,
  )
  const selectAllFaces = useEditorStore((state) => state.selectAllFaces)
  const deleteSelectedFaces = useEditorStore(
    (state) => state.deleteSelectedFaces,
  )
  const setVariant = useEditorStore((state) => state.setVariant)
  const undo = useEditorStore((state) => state.undo)
  const redo = useEditorStore((state) => state.redo)
  const resetProject = useEditorStore((state) => state.resetProject)

  const notify = useCallback((message: string, kind: ToastKind = 'info') => {
    setToast({ message, kind })
  }, [])

  useEffect(() => {
    const updatePath = () => setCurrentPath(appPathFromLocation(window.location.pathname))
    window.addEventListener('popstate', updatePath)
    return () => window.removeEventListener('popstate', updatePath)
  }, [])

  useEffect(() => {
    if (!toast) return

    const timeout = window.setTimeout(() => setToast(undefined), 5000)
    return () => window.clearTimeout(timeout)
  }, [toast])

  const projectPreviewSignature = JSON.stringify(
    projects
      .map((project) => [project.id, project.imageKey] as const)
      .sort(([left], [right]) => left.localeCompare(right)),
  )

  useEffect(() => {
    let active = true
    const hydrate = async () => {
      try {
        const savedProjects = await listProjects()
        if (!active) return
        setProjects(savedProjects)
        const rememberedId = getActiveProjectId()
        // Prefer the remembered project, then fall back to the most recently
        // updated project returned by listProjects.
        const projectToOpen =
          savedProjects.find((project) => project.id === rememberedId) ??
          savedProjects[0]
        if (projectToOpen) {
          const saved = await loadProject(projectToOpen.id)
          if (!active || !saved) return
          const restored = restoreStoredDocument(saved)
          loadDocument(restored)
          setActiveProjectId(projectToOpen.id)
          rememberActiveProject(projectToOpen.id)
        }
      } catch {
        notify('Local autosave could not be restored. The editor still works normally.', 'warning')
      } finally {
        if (active) setHydrated(true)
      }
    }
    void hydrate()
    return () => {
      active = false
    }
  }, [loadDocument, notify])

  useEffect(() => {
    if (!hydrated || !activeProjectId) return
    // Debounce document writes so rapid form edits collapse into one IndexedDB
    // update.
    const timeout = window.setTimeout(() => {
      if (deletingProjectIdsRef.current.has(activeProjectId)) return
      persistProject(activeProjectId, document)
        .then((summary) =>
          setProjects((current) =>
            [summary, ...current.filter((project) => project.id !== summary.id)]
              .sort((left, right) => right.createdAt - left.createdAt),
          ),
        )
        .catch(() => notify('Autosave is temporarily unavailable.', 'warning'))
    }, 500)
    return () => window.clearTimeout(timeout)
  }, [activeProjectId, document, hydrated, notify])

  useEffect(() => {
    let active = true
    const generatedUrls: string[] = []
    const loadPreviews = async () => {
      const previewProjects = JSON.parse(projectPreviewSignature) as Array<
        readonly [string, string]
      >
      const entries = await Promise.all(
        previewProjects.map(async ([projectId]) => {
          try {
            const saved = await loadProject(projectId)
            if (!saved) return [projectId, undefined] as const
            if (saved.imageBlob) {
              const source = URL.createObjectURL(saved.imageBlob)
              // Track each preview URL within this effect generation so a
              // project-list refresh can revoke it safely.
              generatedUrls.push(source)
              return [projectId, source] as const
            }
            const storedDocument = saved.document as Partial<EditorDocument>
            return [projectId, storedDocument.image?.src || undefined] as const
          } catch {
            return [projectId, undefined] as const
          }
        }),
      )
      if (!active) {
        generatedUrls.forEach((source) => URL.revokeObjectURL(source))
        return
      }
      setProjectPreviews(Object.fromEntries(entries))
    }
    void loadPreviews()
    return () => {
      active = false
      generatedUrls.forEach((source) => URL.revokeObjectURL(source))
    }
  }, [projectPreviewSignature])

  useEffect(() => {
    if (!projectDialogOpen) return
    exampleProjects.forEach((example) => {
      if (requestedExampleIdsRef.current.has(example.id)) return
      requestedExampleIdsRef.current.add(example.id)
      setExampleStates((current) => ({
        ...current,
        [example.id]: { status: 'loading' },
      }))
      loadExampleProject(example.id)
        .then(({ document: importedDocument, imageBlob }) => {
          const restored = normalizeEditorDocument(importedDocument)
          const preview = imageBlob
            ? URL.createObjectURL(imageBlob)
            : restored.image.src || undefined
          if (preview?.startsWith('blob:')) {
            examplePreviewUrlsRef.current.push(preview)
          }
          setExampleStates((current) => ({
            ...current,
            [example.id]: {
              status: 'ready',
              document: restored,
              imageBlob,
              preview,
            },
          }))
        })
        .catch(() => {
          setExampleStates((current) => ({
            ...current,
            [example.id]: { status: 'error' },
          }))
        })
    })
  }, [projectDialogOpen])

  useEffect(
    () => () => {
      examplePreviewUrlsRef.current.forEach((source) =>
        URL.revokeObjectURL(source),
      )
    },
    [],
  )

  useEffect(() => {
    if (currentPath !== '/') return
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target
      // Preserve native selection and editing shortcuts inside form controls.
      if (
        target instanceof HTMLInputElement ||
        target instanceof HTMLSelectElement ||
        target instanceof HTMLTextAreaElement
      ) {
        return
      }
      if (event.ctrlKey && event.key.toLowerCase() === 'z') {
        event.preventDefault()
        if (event.shiftKey) redo()
        else undo()
        return
      }
      if (event.ctrlKey && event.key.toLowerCase() === 'y') {
        event.preventDefault()
        redo()
        return
      }
      const offsetState = useEditorStore.getState()
      if (event.key === 'Escape' && offsetState.selectedOffsetId) {
        offsetState.selectOffset(null)
        return
      }

      if (event.ctrlKey && event.key.toLowerCase() === 'a') {
        event.preventDefault()
        selectAllFaces()
        return
      }
      if (
        !event.ctrlKey &&
        !event.metaKey &&
        !event.altKey &&
        ['x', 'backspace', 'delete'].includes(event.key.toLowerCase())
      ) {
        event.preventDefault()
        if (offsetState.selectedOffsetId) offsetState.deleteOffset(offsetState.selectedOffsetId)
        else deleteSelectedFaces()
        return
      }
      if (event.key.toLowerCase() === 'g') {
        if (useEditorStore.getState().document.scene.faces.length === 0) {
          setTool('plane')
        }
        return
      }
      if (
        !event.ctrlKey &&
        !event.metaKey &&
        !event.altKey &&
        event.key.toLowerCase() === 'd'
      ) {
        const scene = useEditorStore.getState().document.scene
        if (
          isWorldUpResolved(scene.axisMapping) &&
          sceneLatticeParity(scene) !== undefined
        ) {
          startHorizontalOrientation()
        } else {
          startUpOrientation()
        }
        return
      }
      const toolShortcut = {
        a: 'anchor',
        e: 'extrude',
      } as const
      const shortcut = toolShortcut[event.key.toLowerCase() as keyof typeof toolShortcut]
      if (shortcut) setTool(shortcut)
      if (/^[0-3]$/.test(event.key) && selectedEvidenceIds[0]) {
        const currentDocument = useEditorStore.getState().document
        const evidence = currentDocument.evidence.find(
          (entry) => entry.id === selectedEvidenceIds[0],
        )
        const face = evidence
          ? faceForLocalNormal(currentDocument.scene.axisMapping, evidence.localNormal)
          : undefined
        const variant = evidence && face
          ? variantsForFace(
              evidence.blockId,
              face,
              currentDocument.scanner.textureAlgorithm,
            )[Number(event.key)]
          : undefined
        if (evidence && variant) setVariant(evidence.id, variant)
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [
    deleteSelectedFaces,
    redo,
    selectAllFaces,
    selectedEvidenceIds,
    setTool,
    setVariant,
    startHorizontalOrientation,
    startUpOrientation,
    undo,
    currentPath,
  ])

  const importV2Project = useEffectEvent(async (project: Parameters<typeof convertV2Project>[0]) => {
    const source = URL.createObjectURL(project.image)
    try {
      const image = new Image()
      image.src = source
      await image.decode()
      const { document: converted, skipped } = convertV2Project(project, image)
      const restored = normalizeEditorDocument(converted)
      restored.projectName = uniqueProjectName(restored.projectName, projects)
      const projectId = crypto.randomUUID()
      const summary = await persistProject(projectId, restored, project.image)
      revokeObjectUrl(document.image.src)
      loadDocument(restored)
      setActiveProjectId(projectId)
      rememberActiveProject(projectId)
      setProjects((current) => [summary, ...current])
      notify(
        skipped
          ? `Project opened from v2. ${skipped} ${skipped === 1 ? 'observation was' : 'observations were'} left out.`
          : 'Project opened from v2 and saved on this device.',
        skipped ? 'info' : 'success',
      )
    } catch (error) {
      URL.revokeObjectURL(source)
      throw error
    }
  })

  useEffect(() => {
    if (hydrated && incomingV2Id) {
      return receiveV2Project(incomingV2Id, importV2Project, () =>
        notify('Could not import the project from v2.', 'warning'),
      )
    }
  }, [hydrated, incomingV2Id, notify])

  const openImagePicker = () => {
    imageInputRef.current?.click()
  }

  const importImage = useCallback(async (file: File) => {
    if (!file.type.startsWith('image/')) {
      notify('Choose a PNG, JPEG, or WebP image.', 'warning')
      return
    }
    const source = URL.createObjectURL(file)
    const image = new Image()
    image.src = source
    try {
      await image.decode()
      // Save the outgoing project before creating the independent project and
      // image records for this screenshot.
      const currentSummary = activeProjectId
        ? await persistProject(activeProjectId, document)
        : undefined
      const key = crypto.randomUUID()
      await persistImage(key, file)
      const importedImage = {
        key,
        name: file.name,
        src: source,
        width: image.naturalWidth,
        height: image.naturalHeight,
        mime: file.type,
      }
      const projectId = crypto.randomUUID()
      const nextDocument = createEmptyDocument()
      nextDocument.projectName = uniqueProjectName(projectNameFromFile(file), [
        ...projects,
        ...(currentSummary ? [currentSummary] : []),
      ])
      nextDocument.image = importedImage
      const summary = await persistProject(projectId, nextDocument)
      revokeObjectUrl(document.image.src)
      loadDocument(nextDocument)
      setActiveProjectId(projectId)
      rememberActiveProject(projectId)
      setProjects((current) => [
        summary,
        ...(currentSummary ? [currentSummary] : []),
        ...current.filter(
          (project) =>
            project.id !== projectId && project.id !== activeProjectId,
        ),
      ])
      notify('Project created. Click four corners to create the base faces.', 'success')
    } catch {
      URL.revokeObjectURL(source)
      notify('The selected image could not be decoded.', 'warning')
    }
  }, [activeProjectId, document, loadDocument, notify, projects])

  useEffect(() => {
    if (currentPath !== '/') return

    const onPaste = (event: ClipboardEvent) => {
      const target = event.target
      if (
        target instanceof HTMLInputElement ||
        target instanceof HTMLTextAreaElement ||
        (target instanceof HTMLElement && target.isContentEditable)
      ) {
        return
      }

      const clipboard = event.clipboardData
      const item = Array.from(clipboard?.items ?? []).find(
        (candidate) =>
          candidate.kind === 'file' && candidate.type.startsWith('image/'),
      )
      const file = item?.getAsFile() ?? Array.from(clipboard?.files ?? []).find(
        (candidate) => candidate.type.startsWith('image/'),
      )
      if (!file) return

      // Paste is user-initiated, so this avoids proactive clipboard access and
      // its browser permission prompt while sharing the normal import path.
      event.preventDefault()
      void importImage(file)
    }

    window.addEventListener('paste', onPaste)
    return () => window.removeEventListener('paste', onPaste)
  }, [currentPath, importImage])

  const handleImageDrop = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault()
    const file = Array.from(event.dataTransfer.files).find((candidate) =>
      candidate.type.startsWith('image/'),
    )
    if (file) {
      void importImage(file)
    } else if (event.dataTransfer.files.length) {
      notify('Drop a PNG, JPEG, or WebP image to open it.', 'warning')
    }
  }

  const exportProject = async (projectId: string) => {
    try {
      let exportDocument: EditorDocument
      let imageBlob: Blob | undefined
      if (projectId === activeProjectId) {
        exportDocument = document
        imageBlob = await fetch(document.image.src).then((response) =>
          response.blob(),
        )
      } else {
        const saved = await loadProject(projectId)
        if (!saved) throw new Error('This project is no longer available.')
        exportDocument = normalizeEditorDocument(saved.document)
        imageBlob = saved.imageBlob
      }
      const bundle = await buildProjectBundle(exportDocument, imageBlob)
      downloadBlob(bundle, `${exportDocument.projectName.replace(/[^\w-]+/g, '-').toLowerCase() || 'webcoordsfinder'}.wcf`)
      notify('Project bundle saved.', 'success')
    } catch {
      notify('The project bundle could not be created.', 'warning')
    }
  }

  const importProject = async (file: File) => {
    try {
      const imported = await readProjectBundle(file)
      const restored = normalizeEditorDocument(imported.document)
      restored.projectName = uniqueProjectName(restored.projectName, projects)
      if (imported.imageBlob) {
        const key = crypto.randomUUID()
        await persistImage(key, imported.imageBlob)
        restored.image.key = key
        restored.image.src = URL.createObjectURL(imported.imageBlob)
        restored.image.mime = imported.imageBlob.type
      } else if (!restored.image.src) {
        throw new Error('The project does not contain its source image.')
      }
      const projectId = crypto.randomUUID()
      const summary = await persistProject(projectId, restored)
      revokeObjectUrl(document.image.src)
      loadDocument(restored)
      setActiveProjectId(projectId)
      rememberActiveProject(projectId)
      setProjects((current) => [
        summary,
        ...current.filter((project) => project.id !== projectId),
      ])
      notify('Project loaded and saved on this device.', 'success')
    } catch (error) {
      notify(
        error instanceof Error ? error.message : 'The project bundle is invalid.',
        'warning',
      )
    }
  }

  const importExampleProject = async (
    exampleId: ExampleProjectId,
    includeAnnotations: boolean,
  ) => {
    try {
      const example = exampleProjects.find((candidate) => candidate.id === exampleId)
      if (!example) throw new Error('Example project unavailable.')
      const loaded = exampleStates[exampleId]
      if (loaded?.status !== 'ready') {
        throw new Error('Example project unavailable.')
      }
      const exampleDocument = normalizeEditorDocument(loaded.document)
      const imageBlob = loaded.imageBlob
      if (!imageBlob && !exampleDocument.image.src) {
        throw new Error('The example does not contain its source image.')
      }
      const key = crypto.randomUUID()
      const projectId = crypto.randomUUID()
      const source = imageBlob
        ? URL.createObjectURL(imageBlob)
        : exampleDocument.image.src
      const restored = includeAnnotations
        ? exampleDocument
        : createEmptyDocument()
      restored.projectName = uniqueProjectName(exampleDocument.projectName, projects)
      restored.image = {
        ...exampleDocument.image,
        key,
        src: source,
      }
      if (imageBlob) {
        restored.image.mime = imageBlob.type || restored.image.mime
        await persistImage(key, imageBlob)
      }
      const summary = await persistProject(projectId, restored)
      revokeObjectUrl(document.image.src)
      loadDocument(restored)
      setActiveProjectId(projectId)
      rememberActiveProject(projectId)
      setProjects((current) => [
        summary,
        ...current.filter((project) => project.id !== projectId),
      ])
      notify(
        includeAnnotations
          ? 'Example imported and saved as a project.'
          : 'Example image imported and saved as a new project.',
        'success',
      )
    } catch {
      notify('The example project could not be imported.', 'warning')
    }
  }

  const selectProject = async (projectId: string) => {
    if (projectId === activeProjectId) return
    try {
      if (activeProjectId) {
        // Flush pending edits before changing which project the active marker
        // and autosave effect refer to.
        const currentSummary = await persistProject(activeProjectId, document)
        setProjects((current) => [
          currentSummary,
          ...current.filter((project) => project.id !== activeProjectId),
        ])
      }
      const saved = await loadProject(projectId)
      if (!saved) throw new Error('This project is no longer available.')
      const restored = restoreStoredDocument(saved)
      const selectedSummary = await persistProject(projectId, restored)
      revokeObjectUrl(document.image.src)
      loadDocument(restored)
      setActiveProjectId(projectId)
      rememberActiveProject(projectId)
      setProjects((current) =>
        [
          selectedSummary,
          ...current.filter((project) => project.id !== projectId),
        ].sort((left, right) => right.createdAt - left.createdAt),
      )
      notify(`Opened ${restored.projectName}.`, 'success')
    } catch (error) {
      notify(
        error instanceof Error ? error.message : 'The project could not be opened.',
        'warning',
      )
    }
  }

  const autoFill = async (requestedEvidenceIds?: string[]) => {
    const state = useEditorStore.getState()
    const targetIds = requestedEvidenceIds ?? state.selectedEvidenceIds
    const targets = state.document.evidence.filter((entry) =>
      targetIds.includes(entry.id),
    )
    if (targets.length === 0) {
      notify('Select one or more faces first.', 'warning')
      return
    }
    const analyzable = targets.filter((entry) =>
      {
        const meshFace = state.document.scene.faces.find(
          (candidate) => candidate.id === entry.faceId,
        )
        const face = faceForLocalNormal(
          state.document.scene.axisMapping,
          entry.localNormal,
        )
        return (
          // Canonical crop ordering requires a resolved world orientation; a
          // supported reference alone is not enough.
          meshFace &&
          faceHasWorldOrientation(state.document.scene, meshFace) &&
          face &&
          referenceTextureForFace(entry.blockId, face)
        )
      },
    )
    if (analyzable.length === 0) {
      notify(
        'Resolve the selected surface axes and choose a supported block profile first.',
        'warning',
      )
      return
    }

    setBusy(true)
    try {
      const worker = new Worker(new URL('./workers/analyze.worker.ts', import.meta.url), {
        type: 'module',
      })
      const jobs: AutoAnalyzeJob[] = analyzable.flatMap((entry) => {
        const meshFace = state.document.scene.faces.find(
          (item) => item.id === entry.faceId,
        )
        const face = faceForLocalNormal(
          state.document.scene.axisMapping,
          entry.localNormal,
        )
        const profile = blockProfileMap.get(entry.blockId)
        const referenceUrl = face
          ? referenceTextureForFace(entry.blockId, face)
          : undefined
        const quad = meshFace
          ? worldAlignedFaceQuad(state.document.scene, meshFace)
          : undefined
        if (!meshFace || !profile || !referenceUrl || !quad) return []
        return [{
          evidenceId: entry.id,
          quad,
          referenceUrl,
          animationTick: state.document.animationTicks?.[entry.blockId] ?? 1,
          grassTint: entry.blockSettings?.grassTint,
          variants: variantsForFace(
            entry.blockId,
            face,
            state.document.scanner.textureAlgorithm,
          ),
        }]
      })
      const requestId = crypto.randomUUID()
      const request: AutoAnalyzeRequest = {
        type: 'analyze',
        requestId,
        sourceUrl: new URL(
          state.document.image.src,
          globalThis.location.href,
        ).href,
        size: 96,
        jobs,
        resourcePack: state.document.resourcePack,
      }
      let response: AutoAnalyzeResponse
      try {
        response = await new Promise<AutoAnalyzeResponse>((resolve, reject) => {
          worker.onmessage = (event: MessageEvent<AutoAnalyzeResponse>) => {
            if (event.data.requestId === requestId) resolve(event.data)
          }
          worker.onerror = () => reject(new Error('Auto Analyze worker failed.'))
          worker.postMessage(request)
        })
      } finally {
        worker.terminate()
      }
      if (response.type === 'error') {
        throw new Error(response.error ?? 'Automatic analysis failed.')
      }
      const results = response.results
      // Pack switches and undo can happen while the worker is running.
      if (useEditorStore.getState().document.resourcePack !== state.document.resourcePack) return
      applyAnalysisResults(results)
      setFaceTab('review')
      notify(
        `${results.length} face${results.length === 1 ? '' : 's'} added to Auto Analyze.`,
        'success',
      )
      if (analyzable.length < targets.length) {
        notify(
          `${targets.length - analyzable.length} selected face${targets.length - analyzable.length === 1 ? '' : 's'} used an unsupported block profile.`,
          'warning',
        )
      }
    } catch {
      notify('Automatic analysis failed; manual variant selection is still available.', 'warning')
    } finally {
      setBusy(false)
    }
  }

  const confirmClearAllData = async () => {
    try {
      await clearAllData()
      revokeObjectUrl(document.image.src)
      resetProject()
      setActiveProjectId(null)
      setProjects([])
      setClearDialogOpen(false)
      notify('All local projects and images were cleared.', 'info')
    } catch {
      notify('Local data could not be cleared.', 'warning')
    }
  }

  const renameProject = async (projectId: string, name: string) => {
    const nextName = name.trim()
    if (!nextName) return
    try {
      let renamedDocument: EditorDocument
      if (projectId === activeProjectId) {
        setProjectName(nextName)
        renamedDocument = useEditorStore.getState().document
      } else {
        const saved = await loadProject(projectId)
        if (!saved) throw new Error('This project is no longer available.')
        renamedDocument = normalizeEditorDocument(saved.document)
        renamedDocument.projectName = nextName
      }
      const summary = await persistProject(projectId, renamedDocument)
      setProjects((current) =>
        [summary, ...current.filter((project) => project.id !== projectId)]
          .sort((left, right) => right.createdAt - left.createdAt),
      )
      notify(`Renamed project to ${nextName}.`, 'success')
    } catch (error) {
      notify(
        error instanceof Error ? error.message : 'The project could not be renamed.',
        'warning',
      )
    }
  }

  const confirmDeleteProject = async () => {
    if (!pendingDeleteProjectId) return
    const projectId = pendingDeleteProjectId
    const project = projects.find((candidate) => candidate.id === projectId)
    deletingProjectIdsRef.current.add(projectId)
    try {
      await deleteProject(projectId)
      if (projectId === activeProjectId) {
        revokeObjectUrl(document.image.src)
        resetProject()
        setActiveProjectId(null)
        rememberActiveProject(null)
      }
      setProjects((current) =>
        current.filter((candidate) => candidate.id !== projectId),
      )
      setPendingDeleteProjectId(null)
      notify(`${project?.name ?? 'Project'} deleted.`, 'info')
    } catch {
      notify('The project could not be deleted.', 'warning')
    } finally {
      deletingProjectIdsRef.current.delete(projectId)
    }
  }

  const openProjectDialog = (tab: ProjectDialogTab = 'projects') => {
    setProjectDialogInitialTab(tab)
    setProjectDialogOpen(true)
  }

  const navigate = (path: AppPath) => {
    if (path === currentPath) return
    window.history.pushState({}, '', path)
    setCurrentPath(path)
  }

  return (
    <div
      className="app"
      onDragOver={(event) => event.preventDefault()}
      onDrop={handleImageDrop}
    >
      <TopBar
        activeProjectId={activeProjectId}
        currentPath={currentPath}
        projects={projects}
        onNavigate={navigate}
        onOpenImage={openImagePicker}
        onOpenProjects={() => openProjectDialog('projects')}
      />
      {currentPath === '/' ? <main className={activeProjectId ? 'workspace' : 'workspace no-project'}>
        {hydrated && activeProjectId ? (
          <>
            <ToolRail />
            <EditorCanvas />
            <Inspector
              key={activeProjectId}
              busy={busy}
              onAutoFill={autoFill}
            />
          </>
        ) : (
          <>
            <div className="project-empty-rail" aria-hidden="true" />
            <section className="canvas-shell empty-project-canvas">
              <div className="project-start-card">
                {hydrated ? (
                  <>
                    <div className="project-start-mark" aria-hidden="true">
                      <Crosshair size={23} />
                    </div>
                    <h1>Start a project</h1>
                    <p>
                      Choose or paste a Minecraft screenshot to begin, or open
                      one of the example projects.
                    </p>
                    <button
                      className="primary-button project-start-action"
                      type="button"
                      onClick={openImagePicker}
                    >
                      <ImagePlus size={17} />
                      Upload an image
                    </button>
                    <button
                      className="secondary-button project-start-action"
                      type="button"
                      onClick={() => openProjectDialog('examples')}
                    >
                      <FolderOpen size={17} />
                      Browse examples
                    </button>
                    <small>
                      <ShieldCheck size={13} />
                      Nothing is uploaded. Projects stay in this browser.
                    </small>
                  </>
                ) : (
                  <div className="project-start-loading">
                    <LoaderCircle className="spin" size={22} />
                    <span>Loading local projects…</span>
                  </div>
                )}
              </div>
            </section>
            <aside className="inspector empty-project-inspector">
              <div className="empty-inspector">
                <Crosshair size={28} />
                <h3>No project open</h3>
                <p>
                  Open a screenshot or choose a saved project.
                </p>
              </div>
            </aside>
          </>
        )}
      </main> : <InfoPage path={currentPath} onNavigate={navigate} />}
      <input
        ref={imageInputRef}
        className="visually-hidden"
        type="file"
        accept="image/png,image/jpeg,image/webp"
        onChange={(event) => {
          const file = event.target.files?.[0]
          if (file) void importImage(file)
          event.currentTarget.value = ''
        }}
      />
      {currentPath === '/' && !incomingV2Id && <V2DemoDialog />}
      <ProjectDialog
        activeProjectId={activeProjectId}
        exampleStates={exampleStates}
        initialTab={projectDialogInitialTab}
        open={projectDialogOpen}
        previews={projectPreviews}
        projects={projects}
        onClose={() => setProjectDialogOpen(false)}
        onSelectProject={(projectId) => void selectProject(projectId)}
        onNewProject={openImagePicker}
        onImportProject={() => projectInputRef.current?.click()}
        onImportExample={(exampleId, includeAnnotations) =>
          void importExampleProject(exampleId, includeAnnotations)
        }
        onExportProject={(projectId) => void exportProject(projectId)}
        onRenameProject={(projectId, name) => void renameProject(projectId, name)}
        onRequestDeleteProject={setPendingDeleteProjectId}
        onRequestClearData={() => setClearDialogOpen(true)}
      />
      {pendingDeleteProjectId && (
        <div className="modal-backdrop">
          <section
            className="warning-dialog"
            role="dialog"
            aria-modal="true"
            aria-labelledby="delete-project-title"
          >
            <div className="warning-dialog-icon danger" aria-hidden="true">
              <AlertTriangle size={22} />
            </div>
            <div>
              <span className="warning-dialog-eyebrow danger">Permanent action</span>
              <h2 id="delete-project-title">Delete {projects.find((project) => project.id === pendingDeleteProjectId)?.name ?? 'this project'}?</h2>
            </div>
            <p>
              This permanently removes the project and its source image from
              this browser. This action cannot be undone.
            </p>
            <div className="warning-dialog-actions">
              <button
                className="secondary-button"
                type="button"
                autoFocus
                onClick={() => setPendingDeleteProjectId(null)}
              >
                Cancel
              </button>
              <button
                className="danger-button"
                type="button"
                onClick={() => void confirmDeleteProject()}
              >
                Delete project
              </button>
            </div>
          </section>
        </div>
      )}
      {clearDialogOpen && (
        <div className="modal-backdrop">
          <section
            className="warning-dialog"
            role="dialog"
            aria-modal="true"
            aria-labelledby="clear-data-title"
          >
            <div className="warning-dialog-icon" aria-hidden="true">
              <AlertTriangle size={22} />
            </div>
            <div>
              <span className="warning-dialog-eyebrow">Permanent action</span>
              <h2 id="clear-data-title">Clear all local data?</h2>
            </div>
            <p>
              This permanently removes every saved project and source image
              from this browser. Export anything you want to keep first.
            </p>
            <div className="warning-dialog-actions">
              <button
                className="secondary-button"
                type="button"
                autoFocus
                onClick={() => setClearDialogOpen(false)}
              >
                Cancel
              </button>
              <button
                className="danger-button"
                type="button"
                onClick={() => void confirmClearAllData()}
              >
                Clear all data
              </button>
            </div>
          </section>
        </div>
      )}
      <input
        ref={projectInputRef}
        className="visually-hidden"
        type="file"
        accept=".wcf,application/x-webcoordsfinder,application/zip"
        onChange={(event) => {
          const file = event.target.files?.[0]
          if (file) void importProject(file)
          event.currentTarget.value = ''
        }}
      />
      {toast && (
        <div className={`toast ${toast.kind}`} role="status">
          {toast.kind === 'success' ? <CheckCircle2 size={17} /> : toast.kind === 'warning' ? <AlertTriangle size={17} /> : <Info size={17} />}
          <span>{toast.message}</span>
          <button type="button" onClick={() => setToast(undefined)} aria-label="Dismiss notification"><X size={14} /></button>
        </div>
      )}
    </div>
  )
}

export default App
