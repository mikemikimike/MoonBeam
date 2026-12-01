import { useEffect, useId, useState } from 'react'
import { BookOpen, Check, Moon, MoveHorizontal, Pipette, RotateCcw, ScrollText, Sun } from 'lucide-react'
import {
  ACCENT_PRESETS,
  computeAccentTokens,
  DEFAULT_APPEARANCE,
  FONT_PRESETS,
  getPaperPalette,
  PAPER_BG_PRESETS,
  resolveFontStack
} from '../../../shared/appearance'
import type { AppSettings } from '../../../shared/types'

export type AppearanceSettings = Pick<AppSettings, 'theme' | 'pdfLayoutMode' | keyof typeof DEFAULT_APPEARANCE>

interface AppearanceControlsProps {
  settings: AppearanceSettings
  onChange: (patch: Partial<AppearanceSettings>) => void
}

const rangeControls = [
  { field: 'paperWidth', label: '纸宽', min: 640, max: 1400, step: 20, decimals: 0 },
  { field: 'paperMarginX', label: '边距', min: 16, max: 96, step: 2, decimals: 0 },
  { field: 'fontSize', label: '字号', min: 14.5, max: 20, step: 0.5, decimals: 1 }
] as const

const themeOptions = [
  { value: 'light', label: '浅色', icon: Sun },
  { value: 'dark', label: '深色', icon: Moon }
] as const

const pdfLayoutOptions = [
  { value: 'scroll', label: '连续', icon: ScrollText },
  { value: 'paged', label: '单页', icon: BookOpen }
] as const

interface FontChoicesProps {
  label: string
  choices: readonly { id: string; label: string }[]
  value: string
  listId: string
  onChange: (value: string) => void
}

function FontChoices({ label, choices, value, listId, onChange }: FontChoicesProps) {
  const [draft, setDraft] = useState<string | null>(null)
  const customValue = choices.some((choice) => choice.id === value) ? '' : value

  return (
    <div className="font-group-card" role="group" aria-label={label}>
      <span className="appearance-row-label">{label}</span>
      <div className="font-tile-row">
        {choices.map((choice) => (
          <button
            key={choice.id}
            type="button"
            className={`font-tile${value === choice.id ? ' active' : ''}`}
            aria-pressed={value === choice.id}
            title={FONT_PRESETS.find((font) => font.id === choice.id)?.label}
            onClick={() => onChange(choice.id)}
          >
            <span className="font-tile-aa" style={{ fontFamily: resolveFontStack(choice.id, 'ui') }} aria-hidden="true">Aa</span>
            <span className="font-tile-name">{choice.label}</span>
          </button>
        ))}
      </div>
      <input
        className="form-input font-custom-input"
        aria-label={`自定义${label}`}
        list={listId}
        value={draft ?? customValue}
        onChange={(event) => setDraft(event.target.value)}
        onBlur={() => {
          if (draft !== null && draft !== customValue) onChange(draft)
          setDraft(null)
        }}
        onKeyDown={(event) => {
          if (event.key === 'Enter') event.currentTarget.blur()
        }}
        placeholder="其他本机字体…"
      />
    </div>
  )
}

const readerFonts = [{ id: '', label: '无衬线' }, { id: 'serif', label: '衬线' }, { id: 'kaiti', label: '楷体' }]
const interfaceFonts = [{ id: '', label: '系统' }, { id: 'serif', label: '衬线' }]

export function AppearanceControls({ settings, onChange }: AppearanceControlsProps) {
  const [localFonts, setLocalFonts] = useState<string[]>([])
  const listId = useId()
  const { theme, paperBgPreset, accentColor, uiFontFamily, readerFontFamily, pdfLayoutMode, pdfFitWidth } = settings
  const palette = getPaperPalette(theme, paperBgPreset)
  const accent = computeAccentTokens(accentColor, theme)
  const uiStack = resolveFontStack(uiFontFamily, 'ui')
  const readerStack = resolveFontStack(readerFontFamily, 'reader', uiStack)
  const customAccent = accentColor && !ACCENT_PRESETS.some((option) => option.id === accentColor)
  const previewWidth = Math.round(48 + ((settings.paperWidth - 640) / (1400 - 640)) * 46)
  const previewPadding = Math.round(8 + ((settings.paperMarginX - 16) / (96 - 16)) * 20)

  useEffect(() => {
    if (!window.queryLocalFonts) return
    let cancelled = false
    void window.queryLocalFonts().then((fonts) => {
      if (cancelled) return
      const families = new Set(fonts.map((font) => font.family).filter(Boolean))
      setLocalFonts(Array.from(families).sort((a, b) => a.localeCompare(b, 'zh-CN')))
    }).catch(() => {
      // Manual font entry remains available without font enumeration.
    })
    return () => { cancelled = true }
  }, [])

  return (
    <div className="appearance-controls">
      <div className="appearance-mini-stage" style={{ background: palette.bgApp, fontFamily: uiStack }}>
        <button
          className="appearance-reset-btn"
          type="button"
          title="恢复默认外观与排版"
          onClick={() => onChange({ ...DEFAULT_APPEARANCE, theme: 'light', pdfLayoutMode: 'scroll' })}
        >
          <RotateCcw size={12} aria-hidden="true" />
          <span>重置</span>
        </button>
        <div
          className="appearance-mini-sheet"
          style={{ width: `${previewWidth}%`, padding: `10px ${previewPadding}px`, background: palette.bgPaper, fontFamily: readerStack }}
        >
          <div className="appearance-mini-head">
            <span className="appearance-mini-pill" style={{ background: accent.accent, color: accent.accentText, fontFamily: uiStack }} aria-hidden="true">月光</span>
            <span className="appearance-mini-title" style={{ fontSize: Math.max(11.5, settings.fontSize * 0.72) }}>纸张与排版预览</span>
          </div>
          <div className="appearance-mini-line" style={{ fontSize: Math.max(10.5, settings.fontSize * 0.64) }}>
            The quick brown fox · 静心阅读每一行文字
          </div>
        </div>
      </div>

      <div className="appearance-row" role="group" aria-label="界面主题">
        <span className="appearance-row-label">主题</span>
        <div className="segmented-control">
          {themeOptions.map(({ value, label, icon: Icon }) => (
            <button key={value} type="button" className={`segmented-btn${theme === value ? ' active' : ''}`} aria-pressed={theme === value} onClick={() => onChange({ theme: value })}>
              <Icon size={13} aria-hidden="true" />
              <span>{label}</span>
            </button>
          ))}
        </div>
      </div>

      <div className="appearance-row" role="group" aria-label="纸张底色">
        <span className="appearance-row-label">底色</span>
        <div className="paper-swatch-row">
          {PAPER_BG_PRESETS.map((preset) => {
            const colors = preset[theme]
            const active = paperBgPreset === preset.id
            return (
              <button
                key={preset.id}
                type="button"
                className={`paper-swatch${active ? ' active' : ''}`}
                style={{ background: colors.bgApp }}
                aria-pressed={active}
                onClick={() => onChange({ paperBgPreset: preset.id })}
              >
                <span className="paper-swatch-card" style={{ background: colors.bgPaper }} aria-hidden="true" />
                <span>{preset.label}</span>
              </button>
            )
          })}
        </div>
      </div>

      <div className="appearance-row" role="group" aria-label="强调色">
        <span className="appearance-row-label">强调色</span>
        <div className="color-swatch-row">
          {ACCENT_PRESETS.map((preset) => {
            const active = accentColor === preset.id
            return (
              <button
                key={preset.id}
                type="button"
                className={`color-swatch${active ? ' active' : ''}`}
                style={{ background: preset.swatch }}
                title={preset.label}
                aria-label={preset.label}
                aria-pressed={active}
                onClick={() => onChange({ accentColor: preset.id })}
              >
                {active && <Check size={12} color="#fff" strokeWidth={3} aria-hidden="true" />}
              </button>
            )
          })}
          <label className={`color-picker-pill${customAccent ? ' active' : ''}`} title="自定义颜色">
            <Pipette size={12} aria-hidden="true" />
            <input
              type="color"
              className="color-picker-native"
              aria-label="自定义强调色"
              value={accentColor || accent.accent}
              onChange={(event) => onChange({ accentColor: event.target.value })}
            />
            {customAccent && <span>{accentColor.toUpperCase()}</span>}
          </label>
        </div>
      </div>

      <div className="layout-slider-grid" role="group" aria-label="正文排版">
        {rangeControls.map(({ field, label, min, max, step, decimals }) => (
          <label className="layout-slider-item" key={field}>
            <span className="layout-slider-head">
              <span>{label}</span>
              <strong aria-hidden="true">{settings[field].toFixed(decimals)} px</strong>
            </span>
            <input type="range" min={min} max={max} step={step} value={settings[field]} onChange={(event) => onChange({ [field]: Number(event.target.value) })} />
          </label>
        ))}
      </div>

      <div className="appearance-row" role="group" aria-label="PDF 排版">
        <span className="appearance-row-label">PDF</span>
        <div className="segmented-control">
          {pdfLayoutOptions.map(({ value, label, icon: Icon }) => (
            <button key={value} type="button" className={`segmented-btn${pdfLayoutMode === value ? ' active' : ''}`} aria-pressed={pdfLayoutMode === value} onClick={() => onChange({ pdfLayoutMode: value })}>
              <Icon size={13} aria-hidden="true" />
              <span>{label}</span>
            </button>
          ))}
        </div>
        <button type="button" className={`segmented-btn standalone${pdfFitWidth ? ' active' : ''}`} aria-pressed={pdfFitWidth} onClick={() => onChange({ pdfFitWidth: !pdfFitWidth })}>
          <MoveHorizontal size={13} aria-hidden="true" />
          <span>适应宽度</span>
        </button>
      </div>

      <datalist id={listId}>
        {localFonts.map((family) => <option key={family} value={family} />)}
      </datalist>
      <div className="font-group-grid">
        <FontChoices label="正文字体" listId={listId} value={readerFontFamily} choices={readerFonts} onChange={(value) => onChange({ readerFontFamily: value })} />
        <FontChoices label="界面字体" listId={listId} value={uiFontFamily} choices={interfaceFonts} onChange={(value) => onChange({ uiFontFamily: value })} />
      </div>
    </div>
  )
}
