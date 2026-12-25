import ELK, { type ELK as Elk } from 'elkjs/lib/elk-api'
import workerUrl from 'elkjs/lib/elk-worker.min.js?url'
import type { Position, Relation, UmlClass } from '../model/types'
import { blockOf } from './block'

let elk: Elk | null = null

/** Positions for all blocks, with parents above children and owners above parts. Runs in a worker. */
export async function autoLayout(classes: readonly UmlClass[], relations: readonly Relation[]): Promise<Record<string, Position>> {
  elk ??= new ELK({ workerUrl })
  const result = await elk.layout({
    id: 'root',
    layoutOptions: {
      'elk.algorithm': 'layered',
      'elk.direction': 'DOWN',
      'elk.edgeRouting': 'ORTHOGONAL',
      'elk.spacing.nodeNode': '60',
      'elk.layered.spacing.nodeNodeBetweenLayers': '90',
      'elk.spacing.componentComponent': '80',
      'elk.layered.nodePlacement.strategy': 'NETWORK_SIMPLEX',
      'elk.aspectRatio': '1.5',
    },
    children: classes.map((c) => {
      const { width, height } = blockOf(c)
      return { id: c.id, width, height }
    }),
    edges: relations
      .filter((r) => r.from !== r.to)
      .map((r) => {
        const up = r.type === 'inheritance' || r.type === 'realization'
        return { id: r.id, sources: [up ? r.to : r.from], targets: [up ? r.from : r.to] }
      }),
  })
  const snap = (v = 0) => Math.round(v / 20) * 20
  return Object.fromEntries((result.children ?? []).map((n) => [n.id, { x: snap(n.x), y: snap(n.y) }]))
}
