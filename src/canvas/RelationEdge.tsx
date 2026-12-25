import type { Edge, EdgeProps } from '@xyflow/react'
import { memo } from 'react'
import type { Relation } from '../model/types'
import type { Drawing } from './notation'

export type RelationEdgeType = Edge<{ drawing: Drawing; relation: Relation }, 'relation'>

export const RelationEdge = memo(function RelationEdge({ id, data, selected }: EdgeProps<RelationEdgeType>) {
  if (!data) return null
  const { drawing, relation } = data
  return (
    <g className={`relation${selected ? ' is-selected' : ''}`} data-relation={id} data-type={relation.type} data-symbol={drawing.symbolName}>
      <path className="hit" d={drawing.line} />
      <path className="hit" d={drawing.symbol.d} />
      <path className="line" d={drawing.line} strokeDasharray={drawing.dashed ? '6 5' : undefined} />
      <path className={`symbol is-${drawing.symbol.fill}`} d={drawing.symbol.d} />
      {drawing.labels.map((l, i) => (
        <text key={i} x={l.x} y={l.y} textAnchor={l.anchor}>{l.text}</text>
      ))}
    </g>
  )
})
