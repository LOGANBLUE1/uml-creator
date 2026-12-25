/** Orthogonal routing for all lines at once, so that lines sharing a side are spread out along it. */
import type { Position, Relation } from '../model/types'

export interface Rect extends Position {
  width: number
  height: number
}
export type Side = 'top' | 'right' | 'bottom' | 'left'
export interface Route {
  points: Position[]
  /** Unit vectors pointing out of the block at each end. */
  startDir: Position
  endDir: Position
}

const SIDES: Side[] = ['top', 'right', 'bottom', 'left']
const DIR: Record<Side, Position> = {
  top: { x: 0, y: -1 }, right: { x: 1, y: 0 }, bottom: { x: 0, y: 1 }, left: { x: -1, y: 0 },
}
const STUB = 28
const MIN_GAP = 40
/** Room between lines on one side, enough for the text next to each. */
const SPACING = { vertical: 64, horizontal: 32 }

const isVertical = (s: Side) => s === 'top' || s === 'bottom'
const center = (r: Rect): Position => ({ x: r.x + r.width / 2, y: r.y + r.height / 2 })
const anchorAt = (r: Rect, side: Side, along: number): Position =>
  isVertical(side)
    ? { x: along, y: side === 'top' ? r.y : r.y + r.height }
    : { x: side === 'left' ? r.x : r.x + r.width, y: along }

/** Join two anchors with right angles, or return null when these sides can't face each other. */
function connect(a: Position, sa: Side, b: Position, sb: Side, middle = 0.5, shift = 0): Position[] | null {
  const da = DIR[sa]
  const db = DIR[sb]
  if (isVertical(sa) === isVertical(sb)) {
    const v = isVertical(sa)
    const [a1, a2, b1, b2] = v ? [a.x, a.y, b.x, b.y] : [a.y, a.x, b.y, b.x]
    const out = v ? da.y : da.x
    const point = (along: number, across: number): Position => (v ? { x: along, y: across } : { x: across, y: along })
    if (sa === sb) {
      const far = (out > 0 ? Math.max(a2, b2) : Math.min(a2, b2)) + out * (STUB + Math.abs(shift))
      return [a, point(a1, far), point(b1, far), b]
    }
    const gap = (b2 - a2) * out
    if (Math.abs(a1 - b1) < 1) return gap >= 20 ? [a, b] : null
    if (gap < MIN_GAP) return null
    const limit = gap / 2 - 18
    const mid = a2 + out * (gap * middle + Math.max(-limit, Math.min(limit, shift)))
    return [a, point(a1, mid), point(b1, mid), b]
  }
  const corner = isVertical(sa) ? { x: a.x, y: b.y } : { x: b.x, y: a.y }
  const reachA = (corner.x - a.x) * da.x + (corner.y - a.y) * da.y
  const reachB = (corner.x - b.x) * db.x + (corner.y - b.y) * db.y
  return reachA >= STUB && reachB >= STUB ? [a, corner, b] : null
}

function crossings(points: Position[], blocks: { id: string; rect: Rect }[], from: string, to: string): number {
  let hits = 0
  for (const { id, rect: r } of blocks) {
    // The ends may touch their own block, but must not run through it.
    const inset = id === from || id === to ? 1 : -4
    const [x1, x2, y1, y2] = [r.x + inset, r.x + r.width - inset, r.y + inset, r.y + r.height - inset]
    for (let i = 1; i < points.length; i++) {
      const p = points[i - 1]
      const q = points[i]
      if (Math.max(p.x, q.x) > x1 && Math.min(p.x, q.x) < x2 && Math.max(p.y, q.y) > y1 && Math.min(p.y, q.y) < y2) hits++
    }
  }
  return hits
}

const lengthOf = (points: Position[]) =>
  points.slice(1).reduce((sum, p, i) => sum + Math.abs(p.x - points[i].x) + Math.abs(p.y - points[i].y), 0)

function selfLoop(r: Rect, index: number): Route {
  const right = r.x + r.width
  const out = right + 36 + index * 18
  const top = r.y - 28 - index * 14
  const start = { x: right, y: r.y + Math.min(20 + index * 16, r.height - 6) }
  const end = { x: right - 24 - index * 18, y: r.y }
  return {
    points: [start, { x: out, y: start.y }, { x: out, y: top }, { x: end.x, y: top }, end],
    startDir: DIR.right, endDir: DIR.top,
  }
}

/** Overlapping blocks have no sensible right-angled path, so fall back to a straight line. */
function straight(a: Rect, b: Rect): Route {
  const [ca, cb] = [center(a), center(b)]
  const dx = cb.x - ca.x
  const dy = cb.y - ca.y
  const distance = Math.hypot(dx, dy) || 1
  const clip = (r: Rect, c: Position, sign: number): Position => {
    const t = Math.min(dx ? r.width / 2 / Math.abs(dx) : Infinity, dy ? r.height / 2 / Math.abs(dy) : Infinity, 1)
    return { x: c.x + sign * dx * t, y: c.y + sign * dy * t }
  }
  const dir = { x: dx / distance, y: dy / distance }
  return { points: [clip(a, ca, 1), clip(b, cb, -1)], startDir: dir, endDir: { x: -dir.x, y: -dir.y } }
}

interface End {
  edge: number
  wanted: number
  along: number
}

export function routeRelations(
  relations: readonly Pick<Relation, 'id' | 'from' | 'to' | 'type'>[],
  rects: ReadonlyMap<string, Rect>,
): Map<string, Route> {
  const routes = new Map<string, Route>()
  const blocks = [...rects].map(([id, rect]) => ({ id, rect }))
  const loops = new Map<string, number>()
  const planned: { rel: (typeof relations)[number]; a: Rect; b: Rect; sa: Side; sb: Side; start: End; end: End }[] = []
  const sides = new Map<string, { rect: Rect; side: Side; ends: End[] }>()

  const attach = (id: string, rect: Rect, side: Side, end: End) => {
    const key = `${id}:${side}`
    const group = sides.get(key)
    if (group) group.ends.push(end)
    else sides.set(key, { rect, side, ends: [end] })
  }

  for (const rel of relations) {
    const a = rects.get(rel.from)
    const b = rects.get(rel.to)
    if (!a || !b) continue
    if (rel.from === rel.to) {
      const index = loops.get(rel.from) ?? 0
      loops.set(rel.from, index + 1)
      routes.set(rel.id, selfLoop(a, index))
      continue
    }
    const [ca, cb] = [center(a), center(b)]
    // Where the blocks face each other, aim for the middle of the shared stretch to get a straight line.
    const shared = (lowA: number, highA: number, lowB: number, highB: number): number | null => {
      const low = Math.max(lowA, lowB)
      const high = Math.min(highA, highB)
      return high - low > 24 ? (low + high) / 2 : null
    }
    const sharedX = shared(a.x, a.x + a.width, b.x, b.x + b.width)
    const sharedY = shared(a.y, a.y + a.height, b.y, b.y + b.height)
    let best: { cost: number; sa: Side; sb: Side; alongA: number; alongB: number } | null = null
    for (const sa of SIDES) {
      for (const sb of SIDES) {
        const facing = sa !== sb && isVertical(sa) === isVertical(sb)
        const common = facing ? (isVertical(sa) ? sharedX : sharedY) : null
        const alongA = common ?? (isVertical(sa) ? ca.x : ca.y)
        const alongB = common ?? (isVertical(sb) ? cb.x : cb.y)
        const points = connect(anchorAt(a, sa, alongA), sa, anchorAt(b, sb, alongB), sb)
        if (!points) continue
        const hierarchy = rel.type === 'inheritance' || rel.type === 'realization'
        const cost =
          lengthOf(points) + points.length * 30 + crossings(points, blocks, rel.from, rel.to) * 600 +
          (hierarchy && !(isVertical(sa) && isVertical(sb)) ? 80 : 0)
        if (!best || cost < best.cost) best = { cost, sa, sb, alongA, alongB }
      }
    }
    if (!best) {
      routes.set(rel.id, straight(a, b))
      continue
    }
    const edge = planned.length
    const start = { edge, wanted: best.alongA, along: best.alongA }
    const end = { edge, wanted: best.alongB, along: best.alongB }
    planned.push({ rel, a, b, sa: best.sa, sb: best.sb, start, end })
    attach(rel.from, a, best.sa, start)
    attach(rel.to, b, best.sb, end)
  }

  for (const { rect, side, ends } of sides.values()) {
    const low = (isVertical(side) ? rect.x : rect.y) + 12
    const high = (isVertical(side) ? rect.x + rect.width : rect.y + rect.height) - 12
    // Order by where each line comes from, so lines leaving the same side don't cross.
    const origin = (e: End) => {
      const plan = planned[e.edge]
      const other = center(e === plan.start ? plan.b : plan.a)
      return isVertical(side) ? other.x : other.y
    }
    ends.sort((p, q) => p.wanted - q.wanted || origin(p) - origin(q) || p.edge - q.edge)
    const gap = ends.length > 1 ? Math.min(isVertical(side) ? SPACING.vertical : SPACING.horizontal, (high - low) / (ends.length - 1)) : 0
    // Equal wishes are centred around the wish instead of all being pushed one way.
    for (let i = 0; i < ends.length; ) {
      let j = i
      while (j < ends.length && ends[j].wanted === ends[i].wanted) j++
      for (let k = i; k < j; k++) ends[k].along = ends[k].wanted + (k - (i + j - 1) / 2) * gap
      i = j
    }
    for (let i = 0; i < ends.length; i++) {
      ends[i].along = Math.max(ends[i].along, i ? ends[i - 1].along + gap : low)
    }
    for (let i = ends.length - 1; i >= 0; i--) {
      ends[i].along = Math.min(ends[i].along, i < ends.length - 1 ? ends[i + 1].along - gap : high)
    }
  }

  const lanes: { vertical: boolean; at: number; low: number; high: number }[] = []
  for (const { rel, a, b, sa, sb, start, end } of planned) {
    const pa = anchorAt(a, sa, start.along)
    const pb = anchorAt(b, sb, end.along)
    let best: { points: Position[]; cost: number } | null = null
    for (const middle of [0.5, 0.3, 0.7]) {
      for (const shift of [0, 12, -12, 24, -24]) {
        const points = connect(pa, sa, pb, sb, middle, shift)
        if (!points) continue
        let cost = crossings(points, blocks, rel.from, rel.to) * 600 + Math.abs(shift) + Math.abs(middle - 0.5) * 100
        if (points.length === 4) cost += lanes.some((l) => overlaps(l, points)) ? 200 : 0
        if (!best || cost < best.cost) best = { points, cost }
        if (cost === 0 || points.length < 4) break
      }
      if (best && (best.cost === 0 || best.points.length < 4)) break
    }
    if (!best) {
      routes.set(rel.id, straight(a, b))
      continue
    }
    if (best.points.length === 4) {
      const [, p, q] = best.points
      const vertical = p.x === q.x
      lanes.push(
        vertical
          ? { vertical, at: p.x, low: Math.min(p.y, q.y), high: Math.max(p.y, q.y) }
          : { vertical, at: p.y, low: Math.min(p.x, q.x), high: Math.max(p.x, q.x) },
      )
    }
    routes.set(rel.id, { points: best.points, startDir: DIR[sa], endDir: DIR[sb] })
  }
  return routes
}

function overlaps(lane: { vertical: boolean; at: number; low: number; high: number }, points: Position[]): boolean {
  const [, p, q] = points
  const vertical = p.x === q.x
  if (vertical !== lane.vertical) return false
  const [at, low, high] = vertical
    ? [p.x, Math.min(p.y, q.y), Math.max(p.y, q.y)]
    : [p.y, Math.min(p.x, q.x), Math.max(p.x, q.x)]
  return Math.abs(at - lane.at) < 9 && low < lane.high && high > lane.low
}
