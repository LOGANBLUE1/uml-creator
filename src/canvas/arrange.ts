/** Lining up blocks. Works on plain rectangles, so it knows nothing about the canvas. */
import type { Position } from '../model/types'
import type { Rect } from './router'

export type Alignment = 'left' | 'center' | 'right' | 'top' | 'middle' | 'bottom'
export type Rects = Record<string, Rect>
type Positions = Record<string, Position>

const over = (rects: Rects, change: (r: Rect) => Position): Positions =>
  Object.fromEntries(Object.entries(rects).map(([id, r]) => [id, change(r)]))

/** Move blocks to a shared edge or middle of the area they cover together. */
export function align(rects: Rects, to: Alignment): Positions {
  const all = Object.values(rects)
  const [left, top] = [Math.min(...all.map((r) => r.x)), Math.min(...all.map((r) => r.y))]
  const [right, bottom] = [Math.max(...all.map((r) => r.x + r.width)), Math.max(...all.map((r) => r.y + r.height))]
  return over(rects, (r) => {
    switch (to) {
      case 'left': return { x: left, y: r.y }
      case 'right': return { x: right - r.width, y: r.y }
      case 'center': return { x: Math.round((left + right - r.width) / 2), y: r.y }
      case 'top': return { x: r.x, y: top }
      case 'bottom': return { x: r.x, y: bottom - r.height }
      case 'middle': return { x: r.x, y: Math.round((top + bottom - r.height) / 2) }
    }
  })
}

/** Give blocks equal gaps. The outer two stay, unless there is no room between them. */
export function distribute(rects: Rects, axis: 'x' | 'y'): Positions {
  const size = axis === 'x' ? 'width' : 'height'
  const sorted = Object.entries(rects).sort(([, a], [, b]) => a[axis] - b[axis])
  const [first, last] = [sorted[0][1], sorted.at(-1)![1]]
  const used = sorted.reduce((sum, [, r]) => sum + r[size], 0)
  const gap = Math.max(20, (last[axis] + last[size] - first[axis] - used) / (sorted.length - 1))
  let at = first[axis]
  const next: Positions = {}
  for (const [id, r] of sorted) {
    next[id] = { x: r.x, y: r.y, [axis]: Math.round(at) }
    at += r[size] + gap
  }
  return next
}
