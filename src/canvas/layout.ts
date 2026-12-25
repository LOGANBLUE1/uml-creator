import ELK, { type ELK as Elk } from 'elkjs/lib/elk-api'
import workerUrl from 'elkjs/lib/elk-worker.min.js?url'
import type { Position, Relation, UmlClass } from '../model/types'
import { blockOf } from './block'
import { FRAME_PAD, FRAME_TAB, outerPackage, packagesOf } from './frames'

let elk: Elk | null = null

const OPTIONS = {
  'elk.algorithm': 'layered',
  'elk.direction': 'DOWN',
  'elk.edgeRouting': 'ORTHOGONAL',
  'elk.padding': '[top=0,left=0,bottom=0,right=0]',
  'elk.spacing.nodeNode': '60',
  'elk.layered.spacing.nodeNodeBetweenLayers': '90',
  'elk.spacing.componentComponent': '80',
  'elk.layered.nodePlacement.strategy': 'NETWORK_SIMPLEX',
  'elk.aspectRatio': '1.5',
}

interface Box { id: string; width: number; height: number }
interface Placed { at: Map<string, Position>; width: number; height: number }
type Pair = [from: string, to: string]

const snap = (v = 0) => Math.round(v / 20) * 20

/** Arrange boxes that belong together. */
async function arrange(children: Box[], pairs: Pair[]): Promise<Placed> {
  const edges = pairs.map(([from, to], i) => ({ id: `e${i}`, sources: [from], targets: [to] }))
  const place = async (more: Record<string, string> = {}): Promise<Placed> => {
    const result = await elk!.layout({ id: 'root', layoutOptions: { ...OPTIONS, ...more }, children: children.map((c) => ({ ...c })), edges })
    const at = new Map((result.children ?? []).map((n) => [n.id, { x: snap(n.x), y: snap(n.y) }]))
    const reach = (axis: 'x' | 'y', size: 'width' | 'height') => Math.max(0, ...children.map((c) => (at.get(c.id)?.[axis] ?? 0) + c[size]))
    return { at, width: reach('x', 'width'), height: reach('y', 'height') }
  }
  const first = await place()
  // Many blocks on one level, such as 40 classes behind one interface, would make a row that no screen can show.
  if (children.length <= 12 || first.width <= first.height * 3) return first
  return place({
    'elk.layered.layering.strategy': 'COFFMAN_GRAHAM',
    'elk.layered.layering.coffmanGraham.layerBound': String(Math.ceil(Math.sqrt(children.length) * 1.2)),
  })
}

/**
 * Positions for all blocks, with parents above children and owners above parts. Runs in a worker.
 * With frames, each package is arranged by itself and then takes part as one box, so frames never overlap.
 */
export async function autoLayout(classes: readonly UmlClass[], relations: readonly Relation[], frames = false): Promise<Record<string, Position>> {
  elk ??= new ELK({ workerUrl })
  const packages = frames ? packagesOf(classes) : new Set<string>()
  packages.delete('')
  /** The packages around a block, from the outside in. The diagram itself is ''. */
  const chain = new Map(classes.map((c) => {
    const names: string[] = []
    if (frames) for (let name = c.packageName; name; name = outerPackage(name, packages)) names.unshift(name)
    return [c.id, ['', ...names]]
  }))
  const pairsIn = new Map<string, Map<string, Pair>>()
  for (const r of relations) {
    if (r.from === r.to) continue
    const up = r.type === 'inheritance' || r.type === 'realization'
    const [from, to] = up ? [r.to, r.from] : [r.from, r.to]
    const [a, b] = [chain.get(from), chain.get(to)]
    if (!a || !b) continue
    let depth = 0
    while (a[depth + 1] !== undefined && a[depth + 1] === b[depth + 1]) depth++
    // The line runs between the two boxes that hold its ends in the smallest package around both.
    const pair: Pair = [a[depth + 1] === undefined ? from : `package ${a[depth + 1]}`, b[depth + 1] === undefined ? to : `package ${b[depth + 1]}`]
    if (!pairsIn.has(a[depth])) pairsIn.set(a[depth], new Map())
    pairsIn.get(a[depth])!.set(pair.join(' '), pair)
  }
  const layout: Record<string, Position> = {}
  const inside = async (name: string): Promise<{ width: number; height: number; move: (x: number, y: number) => void }> => {
    const own = classes.filter((c) => chain.get(c.id)!.at(-1) === name)
    const inner = [...packages].filter((p) => outerPackage(p, packages) === name)
    const groups = await Promise.all(inner.map(inside))
    const { at, width, height } = await arrange(
      [
        ...own.map((c) => ({ id: c.id, width: blockOf(c).width, height: blockOf(c).height })),
        ...inner.map((p, i) => ({ id: `package ${p}`, width: groups[i].width, height: groups[i].height })),
      ],
      [...(pairsIn.get(name)?.values() ?? [])],
    )
    // The frame needs room around its blocks. The outer 40 and 20 keep positions on the grid.
    const [left, top] = name ? [FRAME_PAD, FRAME_PAD * 2] : [0, 0]
    return {
      width: name ? width + FRAME_PAD * 2 : width,
      height: name ? height + top + FRAME_PAD + (FRAME_TAB - FRAME_PAD) : height,
      move: (x, y) => {
        for (const c of own) layout[c.id] = { x: x + left + at.get(c.id)!.x, y: y + top + at.get(c.id)!.y }
        inner.forEach((p, i) => groups[i].move(x + left + at.get(`package ${p}`)!.x, y + top + at.get(`package ${p}`)!.y))
      },
    }
  }
  const all = await inside('')
  all.move(0, 0)
  return layout
}
