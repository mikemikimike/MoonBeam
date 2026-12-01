export type NoteMarkStyle = 'highlight' | 'underline'

export type HighlightColor =
  | 'amber'
  | 'green'
  | 'blue'
  | 'rose'
  | 'purple'
  | 'teal'
  | 'orange'
  | 'gray'

export interface HighlightColorMeta {
  id: HighlightColor
  label: string
  swatch: string
}

export const HIGHLIGHT_COLORS: HighlightColorMeta[] = [
  { id: 'amber', label: '琥珀黄', swatch: '#e9b938' },
  { id: 'green', label: '竹叶青', swatch: '#4ca381' },
  { id: 'blue', label: '晴空蓝', swatch: '#5898de' },
  { id: 'rose', label: '珊瑚红', swatch: '#dd6d7e' },
  { id: 'purple', label: '丁香紫', swatch: '#9b7bd8' },
  { id: 'teal', label: '松石青', swatch: '#38a3a5' },
  { id: 'orange', label: '落日橙', swatch: '#e88c4a' },
  { id: 'gray', label: '水墨灰', swatch: '#8e8a80' }
]

export const HIGHLIGHT_COLOR_MAP: Record<HighlightColor, HighlightColorMeta> = Object.fromEntries(
  HIGHLIGHT_COLORS.map((c) => [c.id, c])
) as Record<HighlightColor, HighlightColorMeta>
