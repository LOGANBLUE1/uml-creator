import { inferRelations } from '../java/infer'
import type { Position, Project } from '../model/types'
import { blockOf } from './block'
import type { Rect } from './router'

const GAP = 60
const GRID = 20
const snap = (v: number) => Math.round(v / GRID) * GRID

/** Free spot for a block of this size, as close as possible to `near`. */
export function freeSpot(size: { width: number; height: number }, taken: readonly Rect[], near: Position): Position {
  const fits = (p: Position) =>
    !taken.some(
      (r) => p.x < r.x + r.width + GAP && p.x + size.width + GAP > r.x && p.y < r.y + r.height + GAP && p.y + size.height + GAP > r.y,
    )
  const start = { x: snap(near.x), y: snap(near.y) }
  if (fits(start)) return start
  for (let ring = 1; ring < 400; ring++) {
    const distance = ring * GRID * 2
    let best: Position | null = null
    for (let i = -ring; i <= ring; i++) {
      const along = i * GRID * 2
      for (const p of [
        { x: start.x + distance, y: start.y + along }, { x: start.x + along, y: start.y + distance },
        { x: start.x - distance, y: start.y + along }, { x: start.x + along, y: start.y - distance },
      ]) {
        if (fits(p) && (!best || Math.hypot(p.x - start.x, p.y - start.y) < Math.hypot(best.x - start.x, best.y - start.y))) best = p
      }
    }
    if (best) return best
  }
  return start
}

/** Give every block without a position a free spot, next to something it is linked to. Nothing else moves. */
export function placeNewBlocks(project: Project, near?: Position): Project {
  const missing = project.classes.filter((c) => !project.layout[c.id])
  if (!missing.length) return project
  const layout = { ...project.layout }
  const rects = new Map<string, Rect>()
  for (const c of project.classes) if (layout[c.id]) rects.set(c.id, { ...layout[c.id], ...sizeOf(c) })
  const relations = inferRelations(project.classes, project.links, project.overrides)
  for (const c of missing) {
    const size = sizeOf(c)
    const link = relations.find((r) => (r.from === c.id && rects.has(r.to)) || (r.to === c.id && rects.has(r.from)))
    const neighbour = link && rects.get(link.from === c.id ? link.to : link.from)
    const all = [...rects.values()]
    const start =
      near ?? (neighbour
        ? { x: neighbour.x + neighbour.width + GAP + GRID, y: neighbour.y }
        : all.length ? { x: Math.max(...all.map((r) => r.x + r.width)) + GAP, y: Math.min(...all.map((r) => r.y)) } : { x: 0, y: 0 })
    layout[c.id] = freeSpot(size, all, start)
    rects.set(c.id, { ...layout[c.id], ...size })
  }
  return { ...project, layout }
}

const sizeOf = (c: Parameters<typeof blockOf>[0]) => {
  const { width, height } = blockOf(c)
  return { width, height }
}
