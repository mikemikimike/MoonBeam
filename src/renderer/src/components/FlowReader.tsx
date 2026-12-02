import React, { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type {
  DocChunkInput,
  DocFormat,
  DocumentAnchor,
  NoteRecord,
  ReadingPosition,
  TocItem
} from '../../../shared/types'
import { applyFlowHighlights, buildFlowAnchor, jumpToFlowAnchor } from '../engine/anchorUtils'
import { extractSurroundingContext, parseFlowDocument } from '../engine/docParser'
import { getRestoredScrollTop, getScrollReadingPercent } from '../engine/readingPercent'
import { useScrollSave } from '../engine/useScrollSave'
import type { PopoverSelectionPayload } from './SelectionPopover'

interface FlowReaderProps {
  docId: string
  format: Exclude<DocFormat, 'pdf'>
  zoom: number
  paperWidth: number
  paperMarginX: number
  fontSize: number
  readerFontFamily: string
  captureMode: boolean
  activeCaptureBox?: { left: number; top: number; width: number; height: number } | null
  initialScrollPos: number
  initialReadingPercent: number | null
  notes: NoteRecord[]
  jumpTarget: { anchor: DocumentAnchor; noteId?: string; nonce: number } | null
  tocJumpTarget: { headingId: string; nonce: number } | null
  onParsed: (toc: TocItem[], chunks: DocChunkInput[]) => void
  onSelect: (payload: PopoverSelectionPayload) => void
  onNoteClick: (noteId: string) => void
  onNoteHoverStart: (noteId: string, rect: DOMRect) => void
  onNoteHoverEnd: () => void
  onScrollSave: (position: ReadingPosition) => void
}

interface MarqueeBox {
  x: number
  y: number
  w: number
  h: number
}

export const FlowReader: React.FC<FlowReaderProps> = ({
  docId,
  format,
  zoom,
  paperWidth,
  paperMarginX,
  fontSize,
  readerFontFamily,
  captureMode,
  activeCaptureBox,
  initialScrollPos,
  initialReadingPercent,
  notes,
  jumpTarget,
  tocJumpTarget,
  onParsed,
  onSelect,
  onNoteClick,
  onNoteHoverStart,
  onNoteHoverEnd,
  onScrollSave
}) => {
  const stageRef = useRef<HTMLDivElement>(null)
  const proseRef = useRef<HTMLDivElement>(null)
  const chunksRef = useRef<DocChunkInput[]>([])
  const hoveredNoteIdRef = useRef<string | null>(null)
  const dragStartRef = useRef<{ x: number; y: number } | null>(null)
  const [html, setHtml] = useState<string>('')
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [altHeld, setAltHeld] = useState(false)
  const [marquee, setMarquee] = useState<MarqueeBox | null>(null)
  const saveScroll = useScrollSave(onScrollSave)
  const scrollRatioRef = useRef(0)
  const hasRestoredInitialScrollRef = useRef(false)
  const initialScrollPosRef = useRef(initialScrollPos)
  const initialReadingPercentRef = useRef(initialReadingPercent)
  const saveScrollRef = useRef(saveScroll)
  const notesRef = useRef(notes)

  initialScrollPosRef.current = initialScrollPos
  initialReadingPercentRef.current = initialReadingPercent
  saveScrollRef.current = saveScroll
  notesRef.current = notes

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent): void => {
      if (e.key === 'Alt') setAltHeld(true)
    }
    const onKeyUp = (e: KeyboardEvent): void => {
      if (e.key === 'Alt') setAltHeld(false)
    }
    const onBlur = (): void => {
      setAltHeld(false)
      dragStartRef.current = null
      setMarquee(null)
    }
    window.addEventListener('keydown', onKeyDown)
    window.addEventListener('keyup', onKeyUp)
    window.addEventListener('blur', onBlur)
    return () => {
      window.removeEventListener('keydown', onKeyDown)
      window.removeEventListener('keyup', onKeyUp)
      window.removeEventListener('blur', onBlur)
    }
  }, [])

  useEffect(() => {
    let cancelled = false
    setLoading(true)
    setLoadError(null)
    setHtml('')
    scrollRatioRef.current = 0
    hasRestoredInitialScrollRef.current = false

    ;(async () => {
      try {
        const bytes = await window.api.readDocumentBytes(docId)
        if (cancelled) return
        const parsed = await parseFlowDocument(format, bytes)
        if (cancelled) return
        chunksRef.current = parsed.chunks
        setHtml(parsed.html)
        onParsed(parsed.toc, parsed.chunks)
        setLoading(false)
      } catch (err) {
        if (!cancelled) {
          setLoadError(err instanceof Error ? err.message : String(err))
          setLoading(false)
        }
      }
    })()

    return () => {
      cancelled = true
    }
  }, [docId, format])

  // Write rendered HTML once per parsed document so scroll saves never wipe injected <mark> highlights
  useLayoutEffect(() => {
    const el = proseRef.current
    const stage = stageRef.current
    if (!el || !stage || loading || loadError || !html) return
    el.innerHTML = html
    applyFlowHighlights(el, notesRef.current)
    const top = getRestoredScrollTop(
      stage,
      initialScrollPosRef.current,
      initialReadingPercentRef.current
    )
    stage.scrollTo({ top, behavior: 'instant' })
    hasRestoredInitialScrollRef.current = true
    const maxScroll = stage.scrollHeight - stage.clientHeight
    scrollRatioRef.current = maxScroll > 0 ? stage.scrollTop / maxScroll : 0
    if (initialReadingPercentRef.current === null || stage.scrollTop !== initialScrollPosRef.current) {
      saveScrollRef.current(
        { scrollPos: stage.scrollTop, readingPercent: getScrollReadingPercent(stage) },
        true
      )
    }
  }, [html, loading, loadError])

  // Re-apply persistent highlights whenever HTML or notes change
  useLayoutEffect(() => {
    const el = proseRef.current
    if (!el || loading || loadError || !html) return
    applyFlowHighlights(el, notes)
  }, [html, notes, loading, loadError])

  // Preserve reading position proportionally when paper width, margin, font, or zoom changes
  useLayoutEffect(() => {
    if (loading || loadError || !hasRestoredInitialScrollRef.current) return
    const stage = stageRef.current
    if (!stage) return
    const maxScroll = stage.scrollHeight - stage.clientHeight
    if (maxScroll > 0) {
      stage.scrollTo({ top: Math.round(scrollRatioRef.current * maxScroll), behavior: 'instant' })
    }
  }, [paperWidth, paperMarginX, fontSize, readerFontFamily, zoom, loading, loadError])

  // Handle jump-to-note anchor
  useEffect(() => {
    if (!jumpTarget || jumpTarget.anchor.kind !== 'flow' || !proseRef.current) return
    jumpToFlowAnchor(proseRef.current, jumpTarget.anchor, jumpTarget.noteId, stageRef.current)
  }, [jumpTarget])

  // Handle TOC heading jump
  useEffect(() => {
    if (!tocJumpTarget || !proseRef.current) return
    const target = proseRef.current.querySelector(`#${CSS.escape(tocJumpTarget.headingId)}`)
    if (target) {
      const stage = stageRef.current
      if (stage) {
        const stageRect = stage.getBoundingClientRect()
        const targetRect = target.getBoundingClientRect()
        const desiredTop = Math.max(0, targetRect.top - stageRect.top + stage.scrollTop - 20)
        stage.scrollTo({ top: desiredTop, behavior: 'smooth' })
      }
      target.classList.remove('bandu-flash')
      void (target as HTMLElement).offsetWidth
      target.classList.add('bandu-flash')
      window.setTimeout(() => target.classList.remove('bandu-flash'), 1600)
    }
  }, [tocJumpTarget])

  const handleScroll = (): void => {
    const stage = stageRef.current
    if (stage && !loading && !loadError) {
      const maxScroll = stage.scrollHeight - stage.clientHeight
      if (maxScroll > 0) scrollRatioRef.current = stage.scrollTop / maxScroll
      saveScroll({ scrollPos: stage.scrollTop, readingPercent: getScrollReadingPercent(stage) })
    }
  }

  const findNearestBlockAnchor = (box: MarqueeBox): { anchor: DocumentAnchor; blockText: string } => {
    const container = proseRef.current
    if (!container) {
      return {
        anchor: { kind: 'flow', blockIndex: 0, startOffset: 0, endOffset: 0, quote: '' },
        blockText: ''
      }
    }
    const cx = box.x + box.w / 2
    const cy = box.y + box.h / 2
    const blocks = Array.from(container.querySelectorAll('[data-block-index]')) as HTMLElement[]
    let bestEl: HTMLElement | null = null
    let bestDist = Number.POSITIVE_INFINITY

    for (const el of blocks) {
      const r = el.getBoundingClientRect()
      if (cy >= r.top && cy <= r.bottom && cx >= r.left && cx <= r.right) {
        bestEl = el
        break
      }
      const dy = cy < r.top ? r.top - cy : cy > r.bottom ? cy - r.bottom : 0
      const dx = cx < r.left ? r.left - cx : cx > r.right ? cx - r.right : 0
      const dist = dx + dy
      if (dist < bestDist) {
        bestDist = dist
        bestEl = el
      }
    }

    const blockIndex = bestEl ? Number(bestEl.getAttribute('data-block-index') ?? '0') : 0
    const blockText = (bestEl?.textContent ?? '').replace(/\s+/g, ' ').trim().slice(0, 120)
    return {
      anchor: { kind: 'flow', blockIndex, startOffset: 0, endOffset: 0, quote: '' },
      blockText
    }
  }

  const handleStageMouseDown = (e: React.MouseEvent<HTMLDivElement>): void => {
    if (e.button !== 0) return
    if (!captureMode && !e.altKey) return
    e.preventDefault()
    e.stopPropagation()
    dragStartRef.current = { x: e.clientX, y: e.clientY }
    setMarquee({ x: e.clientX, y: e.clientY, w: 0, h: 0 })
  }

  const handleStageMouseMove = (e: React.MouseEvent<HTMLDivElement>): void => {
    if (!dragStartRef.current) return
    const start = dragStartRef.current
    setMarquee({
      x: Math.min(start.x, e.clientX),
      y: Math.min(start.y, e.clientY),
      w: Math.abs(e.clientX - start.x),
      h: Math.abs(e.clientY - start.y)
    })
  }

  const handleStageMouseUp = async (e: React.MouseEvent<HTMLDivElement>): Promise<void> => {
    if (!dragStartRef.current) return
    const start = dragStartRef.current
    dragStartRef.current = null
    const box: MarqueeBox = {
      x: Math.min(start.x, e.clientX),
      y: Math.min(start.y, e.clientY),
      w: Math.abs(e.clientX - start.x),
      h: Math.abs(e.clientY - start.y)
    }
    setMarquee(null)
    if (box.w < 16 || box.h < 16) return

    // Wait two frames so marquee border disappears cleanly before capturing page pixels
    await new Promise<void>((resolve) =>
      requestAnimationFrame(() => requestAnimationFrame(() => resolve()))
    )

    const captured = await window.api.capturePageRegion({
      x: box.x,
      y: box.y,
      width: box.w,
      height: box.h
    })

    const { anchor, blockText } = findNearestBlockAnchor(box)
    if (anchor.kind === 'flow') {
      anchor.imagePath = captured.imagePath
    }
    const chunks = chunksRef.current
    const surrounding = blockText
      ? extractSurroundingContext(chunks, blockText, 'explain')
      : ''

    const stage = stageRef.current
    const stageRect = stage?.getBoundingClientRect()
    const flowCaptureBox = stage && stageRect
      ? {
          left: box.x - stageRect.left + stage.scrollLeft,
          top: box.y - stageRect.top + stage.scrollTop,
          width: box.w,
          height: box.h
        }
      : undefined

    onSelect({
      kind: 'capture',
      quote: '',
      imagePath: captured.imagePath,
      imageDataUrl: captured.dataUrl,
      flowCaptureBox,
      anchor,
      surroundingTranslate: surrounding,
      surroundingExplain: surrounding,
      rect: {
        left: box.x,
        top: box.y,
        right: box.x + box.w,
        bottom: box.y + box.h
      }
    })
  }

  const handleMouseUp = (): void => {
    if (dragStartRef.current || captureMode || altHeld) return
    const container = proseRef.current
    if (!container) return
    const sel = window.getSelection()
    if (!sel || sel.isCollapsed) return

    const built = buildFlowAnchor(container, sel)
    if (!built) return

    const range = sel.getRangeAt(0)
    const rect = range.getBoundingClientRect()
    if (rect.width === 0 && rect.height === 0) return

    const chunks = chunksRef.current
    onSelect({
      kind: 'text',
      quote: built.quote,
      anchor: built.anchor,
      surroundingTranslate: extractSurroundingContext(chunks, built.quote, 'translate'),
      surroundingExplain: extractSurroundingContext(chunks, built.quote, 'explain'),
      rect: { left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom }
    })
  }

  const handleClick = (e: React.MouseEvent<HTMLDivElement>): void => {
    if (captureMode || altHeld) return
    const target = e.target as HTMLElement
    const mark = target.closest('mark[data-note-id]') as HTMLElement | null
    if (mark) {
      const sel = window.getSelection()
      if (!sel || sel.isCollapsed) {
        const noteId = mark.getAttribute('data-note-id')
        if (noteId) onNoteClick(noteId)
        return
      }
    }

    const link = target.closest('a')
    if (link && link.href && /^https?:\/\//i.test(link.href)) {
      e.preventDefault()
      void window.api.openExternal(link.href)
    }
  }

  const handleMouseMove = (e: React.MouseEvent<HTMLDivElement>): void => {
    if (e.buttons !== 0 || captureMode || altHeld) return
    const mark = (e.target as HTMLElement).closest('mark[data-note-id]') as HTMLElement | null
    if (mark) {
      const noteId = mark.getAttribute('data-note-id')
      if (noteId) {
        if (hoveredNoteIdRef.current !== noteId) {
          hoveredNoteIdRef.current = noteId
          onNoteHoverStart(noteId, mark.getBoundingClientRect())
        }
        return
      }
    }
    if (hoveredNoteIdRef.current !== null) {
      hoveredNoteIdRef.current = null
      onNoteHoverEnd()
    }
  }

  const handleMouseLeave = (): void => {
    if (hoveredNoteIdRef.current !== null) {
      hoveredNoteIdRef.current = null
      onNoteHoverEnd()
    }
  }

  const isMarqueeActive = captureMode || altHeld
  const clampedWidthScale = Math.max(0.85, Math.min(1.45, zoom))

  return (
    <div
      ref={stageRef}
      className={`reader-stage flow-capture-stage ${isMarqueeActive ? 'capture-mode' : ''}`}
      onScroll={handleScroll}
      onMouseDown={handleStageMouseDown}
      onMouseMove={handleStageMouseMove}
      onMouseUp={(e) => void handleStageMouseUp(e)}
    >
      {isMarqueeActive && (
        <div className="pdf-capture-hint">
          拖拽框选区域以翻译或解释截图内容（Esc 取消）
        </div>
      )}

      <article
        className="paper-sheet"
        style={{
          '--paper-padding-x': `${paperMarginX}px`,
          maxWidth: Math.round(paperWidth * clampedWidthScale)
        } as React.CSSProperties}
      >
        {loading ? (
          <div style={{ color: 'var(--text-muted)', padding: '32px 0' }}>正在排版文档…</div>
        ) : loadError ? (
          <div style={{ color: 'var(--danger)' }}>文档加载失败：{loadError}</div>
        ) : (
          <div
            ref={proseRef}
            className="prose-paper"
            style={{ fontSize: fontSize * zoom, fontFamily: readerFontFamily }}
            onMouseUp={handleMouseUp}
            onClick={handleClick}
            onMouseMove={handleMouseMove}
            onMouseLeave={handleMouseLeave}
          />
        )}
      </article>

      {activeCaptureBox && (
        <div
          className="flow-active-capture"
          style={{
            left: activeCaptureBox.left,
            top: activeCaptureBox.top,
            width: activeCaptureBox.width,
            height: activeCaptureBox.height
          }}
        />
      )}

      {marquee && (
        <div
          className="flow-marquee"
          style={{
            left: marquee.x,
            top: marquee.y,
            width: marquee.w,
            height: marquee.h
          }}
        />
      )}
    </div>
  )
}
