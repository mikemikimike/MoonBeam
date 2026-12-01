export function calculateReadingPercent(position: number, total: number): number {
  if (total <= 0) return 100
  return Math.round(Math.max(0, Math.min(1, position / total)) * 100)
}

export function getScrollReadingPercent(
  stage: Pick<HTMLElement, 'scrollTop' | 'scrollHeight' | 'clientHeight'>
): number {
  return calculateReadingPercent(stage.scrollTop, stage.scrollHeight - stage.clientHeight)
}

export function getRestoredScrollTop(
  stage: Pick<HTMLElement, 'scrollHeight' | 'clientHeight'>,
  savedTop: number,
  savedPercent: number | null
): number {
  const maxScroll = Math.max(0, stage.scrollHeight - stage.clientHeight)
  const top = Math.min(maxScroll, Math.max(0, savedTop))
  if (top === 0 || savedPercent === null || calculateReadingPercent(top, maxScroll) === savedPercent) {
    return top
  }
  return Math.round(maxScroll * savedPercent / 100)
}
