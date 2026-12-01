import { useCallback, useLayoutEffect, useRef } from 'react'
import type { ReadingPosition } from '../../../shared/types'

export function useScrollSave(save: (position: ReadingPosition) => void) {
  const saveRef = useRef(save)
  const pending = useRef<{ position: ReadingPosition; timer: number } | null>(null)

  useLayoutEffect(() => {
    saveRef.current = save
  }, [save])

  useLayoutEffect(() => () => {
    if (pending.current) {
      window.clearTimeout(pending.current.timer)
      saveRef.current(pending.current.position)
      pending.current = null
    }
  }, [])

  return useCallback((position: ReadingPosition, immediate = false) => {
    if (pending.current) window.clearTimeout(pending.current.timer)
    if (immediate) {
      pending.current = null
      saveRef.current(position)
      return
    }
    const timer = window.setTimeout(() => {
      pending.current = null
      saveRef.current(position)
    }, 450)
    pending.current = { position, timer }
  }, [])
}
