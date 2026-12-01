import { getDocument } from './pdf'

const maxCachedCovers = 64
const pdfCovers = new Map<string, string | null>()
let pendingPdfCover: Promise<unknown> = Promise.resolve()

async function renderPdfCover(docId: string, signal: AbortSignal): Promise<string> {
  const data = await window.api.readDocumentBytes(docId)
  signal.throwIfAborted()
  const task = getDocument({ data, isEvalSupported: false })
  let disposed: Promise<void> | undefined
  const dispose = (): Promise<void> => {
    disposed ??= task.destroy().catch(() => undefined)
    return disposed
  }
  signal.addEventListener('abort', dispose, { once: true })
  try {
    const pdf = await task.promise
    const page = await pdf.getPage(1)
    signal.throwIfAborted()
    const size = page.getViewport({ scale: 1 })
    const viewport = page.getViewport({ scale: Math.min(360 / size.width, 510 / size.height) })
    const canvas = document.createElement('canvas')
    canvas.width = Math.ceil(viewport.width)
    canvas.height = Math.ceil(viewport.height)
    const canvasContext = canvas.getContext('2d')
    if (!canvasContext) throw new Error('Canvas unavailable')
    await page.render({ canvasContext, viewport }).promise
    return canvas.toDataURL('image/jpeg', 0.86)
  } finally {
    signal.removeEventListener('abort', dispose)
    await dispose()
  }
}

export function getPdfCover(docId: string, signal: AbortSignal): Promise<string | null> {
  // Serialize PDF work so a shelf full of large files does not start a worker per cover.
  const next = pendingPdfCover.then(async () => {
    signal.throwIfAborted()
    if (pdfCovers.has(docId)) {
      const cover = pdfCovers.get(docId) ?? null
      pdfCovers.delete(docId)
      pdfCovers.set(docId, cover)
      return cover
    }

    const cover = await renderPdfCover(docId, signal).catch(() => null)
    signal.throwIfAborted()
    pdfCovers.set(docId, cover)
    if (pdfCovers.size > maxCachedCovers) {
      const oldest = pdfCovers.keys().next().value
      if (oldest !== undefined) pdfCovers.delete(oldest)
    }
    return cover
  })
  pendingPdfCover = next.catch(() => undefined)
  return next
}
