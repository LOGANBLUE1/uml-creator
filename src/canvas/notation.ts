/** Turns a routed line into standard UML shapes: a line, a symbol and the text at each end. */
import type { Position, Relation, RelationType } from '../model/types'
import type { Route } from './router'

export interface Shape {
  d: string
  fill: 'none' | 'hollow' | 'solid'
}
export interface EndLabel extends Position {
  text: string
  anchor: 'start' | 'end'
}
export interface Drawing {
  line: string
  dashed: boolean
  symbol: Shape
  symbolName: 'triangle' | 'filled-diamond' | 'hollow-diamond' | 'open-arrow'
  labels: EndLabel[]
}

const DIAMOND = 20
const TRIANGLE = 15
const at = (p: Position, dir: Position, along: number, side = 0): Position => ({
  x: p.x + dir.x * along - dir.y * side, y: p.y + dir.y * along + dir.x * side,
})
const n = (v: number) => Math.round(v * 100) / 100
const xy = (p: Position) => `${n(p.x)} ${n(p.y)}`

function roundedPath(points: Position[]): string {
  let d = `M ${xy(points[0])}`
  for (let i = 1; i < points.length - 1; i++) {
    const [p, c, q] = [points[i - 1], points[i], points[i + 1]]
    const before = Math.hypot(c.x - p.x, c.y - p.y)
    const after = Math.hypot(q.x - c.x, q.y - c.y)
    const r = Math.min(6, before / 2, after / 2)
    if (r < 0.5) {
      d += ` L ${xy(c)}`
      continue
    }
    const enter = { x: c.x + ((p.x - c.x) * r) / before, y: c.y + ((p.y - c.y) * r) / before }
    const leave = { x: c.x + ((q.x - c.x) * r) / after, y: c.y + ((q.y - c.y) * r) / after }
    d += ` L ${xy(enter)} Q ${xy(c)} ${xy(leave)}`
  }
  return `${d} L ${xy(points.at(-1)!)}`
}

export const SYMBOL_NAME: Record<RelationType, Drawing['symbolName']> = {
  inheritance: 'triangle', realization: 'triangle', composition: 'filled-diamond',
  aggregation: 'hollow-diamond', association: 'open-arrow', dependency: 'open-arrow',
}

function endLabels(p: Position, dir: Position, clear: number, role: string, multiplicity: string): EndLabel[] {
  const labels: EndLabel[] = []
  if (Math.abs(dir.x) >= Math.abs(dir.y)) {
    const x = p.x + Math.sign(dir.x || 1) * clear
    const anchor = dir.x >= 0 ? 'start' : 'end'
    if (role) labels.push({ x, y: p.y - 7, text: role, anchor })
    if (multiplicity) labels.push({ x, y: p.y + 15, text: multiplicity, anchor })
  } else {
    const y = p.y + (dir.y > 0 ? clear + 8 : -clear)
    if (role) labels.push({ x: p.x + 8, y, text: role, anchor: 'start' })
    if (multiplicity) labels.push({ x: p.x - 8, y, text: multiplicity, anchor: 'end' })
  }
  return labels
}

export function draw(
  relation: Pick<Relation, 'type' | 'sourceRole' | 'targetRole' | 'sourceMultiplicity' | 'targetMultiplicity'>,
  { points, startDir, endDir }: Route,
): Drawing {
  const start = points[0]
  const end = points.at(-1)!
  const line = [...points]
  const symbolName = SYMBOL_NAME[relation.type]
  let symbol: Shape
  if (symbolName === 'triangle') {
    const base = at(end, endDir, TRIANGLE)
    line[line.length - 1] = base
    symbol = { d: `M ${xy(end)} L ${xy(at(base, endDir, 0, 9))} L ${xy(at(base, endDir, 0, -9))} Z`, fill: 'hollow' }
  } else if (symbolName === 'open-arrow') {
    symbol = { d: `M ${xy(at(end, endDir, 12, 7))} L ${xy(end)} L ${xy(at(end, endDir, 12, -7))}`, fill: 'none' }
  } else {
    const middle = at(start, startDir, DIAMOND / 2)
    const tip = at(start, startDir, DIAMOND)
    line[0] = tip
    symbol = {
      d: `M ${xy(start)} L ${xy(at(middle, startDir, 0, 6.5))} L ${xy(tip)} L ${xy(at(middle, startDir, 0, -6.5))} Z`,
      fill: symbolName === 'filled-diamond' ? 'solid' : 'hollow',
    }
  }
  return {
    line: roundedPath(line),
    dashed: relation.type === 'realization' || relation.type === 'dependency',
    symbol,
    symbolName,
    labels: [
      ...endLabels(start, startDir, symbolName.endsWith('diamond') ? DIAMOND + 5 : 8, relation.sourceRole, relation.sourceMultiplicity),
      ...endLabels(end, endDir, symbolName === 'triangle' ? TRIANGLE + 5 : 16, relation.targetRole, relation.targetMultiplicity),
    ],
  }
}
