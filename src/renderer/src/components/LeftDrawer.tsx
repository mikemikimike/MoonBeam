import React, { useEffect, useState } from 'react'
import { ChevronDown, ChevronRight, FileText, Heart, RefreshCw, Sparkles, Trash2, Upload } from 'lucide-react'
import type { CustomPrompts, DocChunk, DocumentRecord, TocItem } from '../../../shared/types'
import {
  buildMapOutlineSegmentMessages,
  buildReduceOutlineMessages,
  buildSinglePassOutlineMessages
} from '../engine/prompts'
import { MarkdownView } from './MarkdownView'

interface LeftDrawerProps {
  open: boolean
  activeTab: 'outline' | 'docs'
  onTabChange: (tab: 'outline' | 'docs') => void
  docs: DocumentRecord[]
  activeDoc: DocumentRecord | null
  toc: TocItem[]
  chunks: DocChunk[]
  customPrompts: CustomPrompts
  onSelectDoc: (doc: DocumentRecord) => void
  onImport: () => void
  onDeleteDoc: (docId: string) => void
  onToggleFavorite: (docId: string, nextFavorite: boolean) => void
  onJumpToToc: (item: TocItem) => void
  onOutlineSaved: (docId: string, outlineMd: string) => void
}

function formatRelativeTime(ts: number): string {
  const diff = Date.now() - ts
  const min = Math.floor(diff / 60000)
  if (min < 1) return '刚刚'
  if (min < 60) return `${min} 分钟前`
  const hour = Math.floor(min / 60)
  if (hour < 24) return `${hour} 小时前`
  const day = Math.floor(hour / 24)
  if (day < 30) return `${day} 天前`
  return new Date(ts).toLocaleDateString('zh-CN')
}

function runLlmOnce(
  requestId: string,
  messages: Array<{ role: 'system' | 'user' | 'assistant'; content: string }>,
  useFastModel: boolean,
  onDelta?: (text: string) => void
): Promise<string> {
  return new Promise((resolve, reject) => {
    let acc = ''
    const unsub = window.api.onLlmEvent((ev) => {
      if (ev.requestId !== requestId) return
      if (ev.type === 'delta') {
        acc += ev.delta
        onDelta?.(acc)
      } else if (ev.type === 'done') {
        unsub()
        resolve(ev.fullText || acc)
      } else if (ev.type === 'error') {
        unsub()
        reject(new Error(ev.error))
      }
    })
    void window.api.startLlmStream({
      requestId,
      messages,
      useFastModel
    })
  })
}

export const LeftDrawer: React.FC<LeftDrawerProps> = ({
  open,
  activeTab,
  onTabChange,
  docs,
  activeDoc,
  toc,
  chunks,
  customPrompts,
  onSelectDoc,
  onImport,
  onDeleteDoc,
  onToggleFavorite,
  onJumpToToc,
  onOutlineSaved
}) => {
  const [searchTerm, setSearchTerm] = useState('')
  const [docScope, setDocScope] = useState<'all' | 'recent' | 'favorites'>('all')
  const [generating, setGenerating] = useState(false)
  const [progressLabel, setProgressLabel] = useState('')
  const [streamingOutline, setStreamingOutline] = useState('')
  const [outlineError, setOutlineError] = useState<string | null>(null)
  const [outlineCollapsed, setOutlineCollapsed] = useState(false)

  useEffect(() => {
    setStreamingOutline('')
    setOutlineError(null)
    setGenerating(false)
    setProgressLabel('')
    setOutlineCollapsed(false)
  }, [activeDoc?.id])

  const handleGenerateOutline = async (): Promise<void> => {
    if (!activeDoc || generating) return
    if (chunks.length === 0) {
      setOutlineError('文档正在解析中，请稍候。')
      return
    }

    setGenerating(true)
    setOutlineError(null)
    setStreamingOutline('')
    setOutlineCollapsed(false)

    try {
      const totalChars = chunks.reduce((sum, c) => sum + c.content.length, 0)

      if (totalChars <= 14000) {
        setProgressLabel('正在提炼全文架构导读…')
        const reqId = `outline-${crypto.randomUUID()}`
        const result = await runLlmOnce(
          reqId,
          buildSinglePassOutlineMessages(activeDoc.title, toc, chunks, customPrompts),
          false,
          (text) => setStreamingOutline(text)
        )
        await window.api.updateOutline(activeDoc.id, result)
        onOutlineSaved(activeDoc.id, result)
      } else {
        // Map-Reduce for long documents
        const segmentCount = Math.min(5, Math.max(3, Math.ceil(totalChars / 9000)))
        const perSeg = Math.ceil(chunks.length / segmentCount)
        const segmentSummaries: string[] = []

        for (let i = 0; i < segmentCount; i++) {
          const slice = chunks.slice(i * perSeg, (i + 1) * perSeg)
          if (slice.length === 0) continue
          setProgressLabel(`长文档分段摘要中 (${i + 1}/${segmentCount})…`)
          const segText = slice
            .map((c) => (c.headingPath ? `[${c.headingPath}]\n${c.content}` : c.content))
            .join('\n\n')
          const segReq = `outline-map-${i}-${crypto.randomUUID()}`
          const segSummary = await runLlmOnce(
            segReq,
            buildMapOutlineSegmentMessages(activeDoc.title, i + 1, segmentCount, segText),
            true
          )
          segmentSummaries.push(segSummary)
        }

        setProgressLabel('正在汇总生成全文架构导读…')
        const reduceReq = `outline-reduce-${crypto.randomUUID()}`
        const finalOutline = await runLlmOnce(
          reduceReq,
          buildReduceOutlineMessages(activeDoc.title, toc, segmentSummaries, customPrompts),
          false,
          (text) => setStreamingOutline(text)
        )
        await window.api.updateOutline(activeDoc.id, finalOutline)
        onOutlineSaved(activeDoc.id, finalOutline)
      }
    } catch (err) {
      setOutlineError(err instanceof Error ? err.message : String(err))
    } finally {
      setGenerating(false)
      setProgressLabel('')
    }
  }

  const getOpenedRank = (d: DocumentRecord): number =>
    d.lastOpenedAt ?? (d.lastScrollPos > 0 || d.lastPdfPage > 1 ? d.updatedAt : -1)

  const filteredDocs = docs
    .filter((d) => {
      if (docScope === 'recent' && getOpenedRank(d) < 0) return false
      if (docScope === 'favorites' && !d.isFavorite) return false
      return d.title.toLowerCase().includes(searchTerm.trim().toLowerCase())
    })
    .sort((a, b) => {
      if (docScope === 'recent') {
        return getOpenedRank(b) - getOpenedRank(a) || b.createdAt - a.createdAt
      }
      return 0
    })

  const displayedOutline = streamingOutline || activeDoc?.outlineMd || ''

  return (
    <aside className={`drawer drawer-left ${open ? '' : 'collapsed'}`}>
      <div className="drawer-tabs">
        <button
          className={`drawer-tab-btn ${activeTab === 'outline' ? 'active' : ''}`}
          onClick={() => onTabChange('outline')}
        >
          脉络
        </button>
        <button
          className={`drawer-tab-btn ${activeTab === 'docs' ? 'active' : ''}`}
          onClick={() => onTabChange('docs')}
        >
          文档 ({docs.length})
        </button>
      </div>

      <div className="drawer-content">
        {activeTab === 'outline' ? (
          !activeDoc ? (
            <div style={{ color: 'var(--text-muted)', fontSize: 13, padding: 12 }}>
              打开文档后显示目录与导读
            </div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
              {/* Full-Document Outline Card */}
              <div
                style={{
                  background: 'var(--bg-paper)',
                  border: '1px solid var(--border-subtle)',
                  borderRadius: 10,
                  padding: 12
                }}
              >
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 6,
                    marginBottom:
                      outlineCollapsed && !generating && !progressLabel && !outlineError ? 0 : 8
                  }}
                >
                  <button
                    onClick={() => displayedOutline && setOutlineCollapsed((v) => !v)}
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: 4,
                      fontSize: 12.5,
                      fontWeight: 700,
                      color: 'var(--accent)',
                      padding: 0,
                      cursor: displayedOutline ? 'pointer' : 'default'
                    }}
                    title={displayedOutline ? (outlineCollapsed ? '展开全文导读' : '收起全文导读') : undefined}
                  >
                    {displayedOutline &&
                      (outlineCollapsed ? <ChevronRight size={14} /> : <ChevronDown size={14} />)}
                    <span>全文导读</span>
                  </button>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                    {displayedOutline && (
                      <button
                        className="icon-btn"
                        style={{ height: 26, fontSize: 11.5, padding: '0 6px' }}
                        onClick={() => setOutlineCollapsed((v) => !v)}
                        title={outlineCollapsed ? '展开导读' : '折叠导读'}
                      >
                        {outlineCollapsed ? '展开' : '折叠'}
                      </button>
                    )}
                    <button
                      className="btn-secondary btn-sm"
                      onClick={() => void handleGenerateOutline()}
                      disabled={generating}
                    >
                      {generating ? (
                        <RefreshCw size={12} />
                      ) : (
                        <Sparkles size={12} />
                      )}
                      <span>{displayedOutline ? '重新生成' : '生成脉络'}</span>
                    </button>
                  </div>
                </div>

                {progressLabel && (
                  <div style={{ fontSize: 12, color: 'var(--accent)', marginBottom: 6 }}>
                    {progressLabel}
                  </div>
                )}

                {outlineError && (
                  <div style={{ fontSize: 12.5, color: 'var(--danger)', marginBottom: 6 }}>
                    {outlineError}
                  </div>
                )}

                {!outlineCollapsed &&
                  (displayedOutline ? (
                    <MarkdownView content={displayedOutline} />
                  ) : (
                    <div style={{ fontSize: 12.5, color: 'var(--text-muted)', lineHeight: 1.6 }}>
                      提炼文档主旨与章节结构。
                    </div>
                  ))}
              </div>

              {/* Document TOC */}
              <div>
                <div
                  style={{
                    fontSize: 11.5,
                    fontWeight: 700,
                    color: 'var(--text-muted)',
                    marginBottom: 6,
                    paddingLeft: 4
                  }}
                >
                  文档目录 ({toc.length})
                </div>
                {toc.length === 0 ? (
                  <div style={{ fontSize: 12.5, color: 'var(--text-muted)', paddingLeft: 4 }}>
                    未检测到显式标题目录
                  </div>
                ) : (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                    {toc.map((item) => (
                      <button
                        key={item.id}
                        onClick={() => onJumpToToc(item)}
                        style={{
                          textAlign: 'left',
                          padding: '5px 8px',
                          paddingLeft: 8 + Math.max(0, item.level - 1) * 12,
                          borderRadius: 6,
                          fontSize: 12.5,
                          color: 'var(--text-secondary)',
                          lineHeight: 1.45,
                          display: 'flex',
                          justifyContent: 'space-between',
                          gap: 6
                        }}
                        className="toc-item-btn"
                        onMouseEnter={(e) => {
                          e.currentTarget.style.background = 'var(--bg-hover)'
                        }}
                        onMouseLeave={(e) => {
                          e.currentTarget.style.background = 'transparent'
                        }}
                      >
                        <span
                          style={{
                            overflow: 'hidden',
                            textOverflow: 'ellipsis',
                            whiteSpace: 'nowrap'
                          }}
                        >
                          {item.title}
                        </span>
                        {item.pageNumber !== undefined && (
                          <span style={{ fontSize: 11, color: 'var(--text-muted)', flexShrink: 0 }}>
                            P{item.pageNumber}
                          </span>
                        )}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            <div style={{ display: 'flex', gap: 6 }}>
              <input
                className="form-input"
                placeholder="搜索文档…"
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                style={{ padding: '6px 9px', fontSize: 12.5 }}
              />
              <button className="btn-primary btn-sm" onClick={onImport} style={{ flexShrink: 0 }}>
                <Upload size={13} />
                <span>导入</span>
              </button>
            </div>

            <div className="segmented-control" style={{ width: '100%' }}>
              <button
                className={`segmented-btn ${docScope === 'all' ? 'active' : ''}`}
                style={{ flex: 1, justifyContent: 'center' }}
                onClick={() => setDocScope('all')}
              >
                全部 ({docs.length})
              </button>
              <button
                className={`segmented-btn ${docScope === 'recent' ? 'active' : ''}`}
                style={{ flex: 1, justifyContent: 'center' }}
                onClick={() => setDocScope('recent')}
              >
                最近
              </button>
              <button
                className={`segmented-btn ${docScope === 'favorites' ? 'active' : ''}`}
                style={{ flex: 1, justifyContent: 'center' }}
                onClick={() => setDocScope('favorites')}
              >
                收藏
              </button>
            </div>

            {filteredDocs.length === 0 ? (
              <div style={{ color: 'var(--text-muted)', fontSize: 12.5, padding: 12 }}>
                {docScope === 'recent'
                  ? '暂无最近阅读记录'
                  : docScope === 'favorites'
                    ? '暂无收藏文档'
                    : '暂无文档'}
              </div>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                {filteredDocs.map((doc) => {
                  const isActive = activeDoc?.id === doc.id
                  return (
                    <div
                      key={doc.id}
                      onClick={() => onSelectDoc(doc)}
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        gap: 8,
                        padding: '9px 10px',
                        borderRadius: 9,
                        cursor: 'pointer',
                        background: isActive ? 'var(--accent-soft)' : 'var(--bg-paper)',
                        border: `1px solid ${isActive ? 'var(--accent)' : 'var(--border-subtle)'}`
                      }}
                    >
                      <div style={{ minWidth: 0, flex: 1 }}>
                        <div
                          style={{
                            display: 'flex',
                            alignItems: 'center',
                            gap: 6,
                            fontSize: 13,
                            fontWeight: isActive ? 600 : 500
                          }}
                        >
                          <FileText size={14} style={{ color: 'var(--accent)', flexShrink: 0 }} />
                          <span
                            style={{
                              overflow: 'hidden',
                              textOverflow: 'ellipsis',
                              whiteSpace: 'nowrap'
                            }}
                          >
                            {doc.title}
                          </span>
                        </div>
                        <div
                          style={{
                            display: 'flex',
                            alignItems: 'center',
                            gap: 8,
                            marginTop: 4,
                            fontSize: 11,
                            color: 'var(--text-muted)'
                          }}
                        >
                          <span className="format-pill">{doc.format}</span>
                          <span>
                            {formatRelativeTime(
                              docScope === 'recent' ? (doc.lastOpenedAt ?? doc.updatedAt) : doc.updatedAt
                            )}
                          </span>
                          {doc.readingPercent !== null && (
                            <span style={{ color: 'var(--accent)', fontWeight: 600 }}>
                              {doc.readingPercent}%
                            </span>
                          )}
                        </div>
                      </div>

                      <div style={{ display: 'flex', alignItems: 'center', gap: 2, flexShrink: 0 }}>
                        <button
                          className={`icon-btn ${doc.isFavorite ? 'active' : ''}`}
                          style={{ height: 26, padding: '0 6px' }}
                          title={doc.isFavorite ? '取消收藏' : '收藏'}
                          onClick={(e) => {
                            e.stopPropagation()
                            onToggleFavorite(doc.id, !doc.isFavorite)
                          }}
                        >
                          <Heart size={13} fill={doc.isFavorite ? 'currentColor' : 'none'} />
                        </button>
                        <button
                          className="icon-btn"
                          style={{ height: 26, padding: '0 6px' }}
                          title="从本地库删除"
                          onClick={(e) => {
                            e.stopPropagation()
                            onDeleteDoc(doc.id)
                          }}
                        >
                          <Trash2 size={13} />
                        </button>
                      </div>
                    </div>
                  )
                })}
              </div>
            )}
          </div>
        )}
      </div>
    </aside>
  )
}
