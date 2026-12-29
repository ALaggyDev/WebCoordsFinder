import type {
  AutoAnalyzeJob,
  AutoAnalyzeRequest,
  AutoAnalyzeResponse,
} from '../domain/analysisProtocol'
import {
  applyGrassTint,
  grassColorMapCoordinates,
  isGrassTexture,
  normalizedGradientVector,
  scoreNormalizedGradientCandidates,
  transformPixels,
  warpQuadPixels,
  type NormalizedGradientVector,
  type RgbColor,
} from '../domain/imageAnalysis'
import { defaultGrassTintSettings, type ResourcePackSettings } from '../domain/types'
import { textureAnimationFrame, textureFrameRect } from '../domain/textureAnimation'
import { grassColorMapSource, resolveTextureSource } from '../domain/resourcePacks'

let resourcePack: ResourcePackSettings | undefined
const referencePixelsCache = new Map<string, Promise<ImageData>>()
const referenceGradientCache = new Map<
  string,
  Promise<NormalizedGradientVector>
>()
let grassColorMapPromise: Promise<ImageData> | undefined

async function decodedPixels(source: string, size?: number): Promise<ImageData> {
  const response = await fetch(source)
  if (!response.ok) {
    throw new Error(`Unable to load analysis image (${response.status}).`)
  }
  const bitmap = await createImageBitmap(await response.blob())
  try {
    const width = size ?? bitmap.width
    const height = size ?? bitmap.height
    const canvas = new OffscreenCanvas(width, height)
    const context = canvas.getContext('2d', { willReadFrequently: true })
    if (!context) throw new Error('Off-thread image extraction is unavailable.')
    context.imageSmoothingEnabled = size === undefined
    context.drawImage(bitmap, 0, 0, width, height)
    return context.getImageData(0, 0, width, height)
  } finally {
    bitmap.close()
  }
}

async function grassTintColor(
  settings = defaultGrassTintSettings,
): Promise<RgbColor> {
  grassColorMapPromise ??= decodedPixels(resolveTextureSource(grassColorMapSource, resourcePack))
  const colorMap = await grassColorMapPromise
  const [x, y] = grassColorMapCoordinates(
    settings,
    colorMap.width,
    colorMap.height,
  )
  const offset = (y * colorMap.width + x) * 4
  return {
    red: colorMap.data[offset],
    green: colorMap.data[offset + 1],
    blue: colorMap.data[offset + 2],
  }
}

function referenceCacheKey(job: AutoAnalyzeJob, size: number): string {
  const tint = job.grassTint ?? defaultGrassTintSettings
  return `${job.referenceUrl}:${size}:${tint.temperature}:${tint.downfall}:${job.animationTick ?? 1}`
}

async function decodedReferencePixels(job: AutoAnalyzeJob, size: number): Promise<ImageData> {
  const response = await fetch(resolveTextureSource(job.referenceUrl, resourcePack))
  if (!response.ok) throw new Error(`Unable to load analysis image (${response.status}).`)
  const bitmap = await createImageBitmap(await response.blob())
  try {
    const canvas = new OffscreenCanvas(size, size)
    const context = canvas.getContext('2d', { willReadFrequently: true })
    if (!context) throw new Error('Off-thread image extraction is unavailable.')
    context.imageSmoothingEnabled = false
    const frame = textureAnimationFrame(job.referenceUrl, job.animationTick ?? 1, resourcePack)
    if (frame) {
      const frameSize = bitmap.width
      context.drawImage(bitmap, ...textureFrameRect(job.referenceUrl, frameSize, frame.current, resourcePack), 0, 0, size, size)
      if (frame.blend > 0) {
        context.globalAlpha = frame.blend
        context.drawImage(bitmap, ...textureFrameRect(job.referenceUrl, frameSize, frame.next, resourcePack), 0, 0, size, size)
      }
    } else {
      context.drawImage(bitmap, 0, 0, size, size)
    }
    return context.getImageData(0, 0, size, size)
  } finally {
    bitmap.close()
  }
}

function referencePixels(job: AutoAnalyzeJob, size: number): Promise<ImageData> {
  const key = referenceCacheKey(job, size)
  const cached = referencePixelsCache.get(key)
  if (cached) return cached
  const promise = decodedReferencePixels(job, size).then(async (pixels) => {
    if (!isGrassTexture(job.referenceUrl)) return pixels
    const copy = new ImageData(
      new Uint8ClampedArray(pixels.data),
      pixels.width,
      pixels.height,
    )
    return applyGrassTint(copy, await grassTintColor(job.grassTint))
  })
  referencePixelsCache.set(key, promise)
  return promise
}

function referenceGradient(
  job: AutoAnalyzeJob,
  size: number,
  variant: AutoAnalyzeJob['variants'][number],
): Promise<NormalizedGradientVector> {
  const key = `${referenceCacheKey(job, size)}:${variant}`
  const cached = referenceGradientCache.get(key)
  if (cached) return cached
  const promise = referencePixels(job, size).then((pixels) =>
    normalizedGradientVector(
      transformPixels(pixels.data, size, variant),
      size,
    ),
  )
  referenceGradientCache.set(key, promise)
  return promise
}

async function analyzeJob(
  sourcePixels: ImageData,
  job: AutoAnalyzeJob,
  size: number,
) {
  const sample = normalizedGradientVector(
    warpQuadPixels(sourcePixels, job.quad, size).data,
    size,
  )
  const references = await Promise.all(
    job.variants.map(async (variant) => ({
      variant,
      vector: await referenceGradient(job, size, variant),
    })),
  )
  const { scores, confidence } = scoreNormalizedGradientCandidates(
    sample,
    references,
  )
  return {
    evidenceId: job.evidenceId,
    scores,
    confidence,
  }
}

self.onmessage = async (event: MessageEvent<AutoAnalyzeRequest>) => {
  const request = event.data
  if (request.type !== 'analyze') return
  resourcePack = request.resourcePack
  referencePixelsCache.clear()
  referenceGradientCache.clear()
  grassColorMapPromise = undefined
  try {
    // The full screenshot is decoded, drawn, and read exactly once per batch.
    const sourcePixels = await decodedPixels(request.sourceUrl)
    const results = []
    for (const job of request.jobs) {
      results.push(await analyzeJob(sourcePixels, job, request.size))
    }
    const response: AutoAnalyzeResponse = {
      type: 'result',
      requestId: request.requestId,
      results,
    }
    self.postMessage(response)
  } catch (error) {
    const response: AutoAnalyzeResponse = {
      type: 'error',
      requestId: request.requestId,
      results: [],
      error:
        error instanceof Error ? error.message : 'Automatic analysis failed.',
    }
    self.postMessage(response)
  }
}

export {}
