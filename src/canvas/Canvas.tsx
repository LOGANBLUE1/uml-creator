import {
  Background, BackgroundVariant, ConnectionMode, Controls, MiniMap, ReactFlow, ReactFlowProvider,
  SelectionMode, useReactFlow, type EdgeTypes, type FinalConnectionState, type NodeChangeset, type NodeTypes,
} from '@xyflow/react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { moveBlocks, revealClass, setEditing, useStore } from '../store'
import { deleteRelation, viewport } from './actions'
import { blockOf } from './block'
import { ClassNode, type ClassNodeType } from './ClassNode'
import { draw } from './notation'
import { RelationEdge, type RelationEdgeType } from './RelationEdge'
import { ConnectMenu, RelationMenu, type Pending } from './RelationMenus'
import { routeRelations, type Rect } from './router'

const nodeTypes: NodeTypes = { class: ClassNode }
const edgeTypes: EdgeTypes = { relation: RelationEdge }
const GRID: [number, number] = [20, 20]

export function Canvas() {
  return (
    <ReactFlowProvider>
      <Flow />
    </ReactFlowProvider>
  )
}

function Flow() {
  const classes = useStore((s) => s.project.classes)
  const layout = useStore((s) => s.project.layout)
  const relations = useStore((s) => s.relations)
  const selected = useStore((s) => s.selected)
  const fitSeq = useStore((s) => s.fitSeq)
  const { theme, snap } = useStore((s) => s.settings)
  const flow = useReactFlow<ClassNodeType, RelationEdgeType>()
  const area = useRef<HTMLDivElement>(null)
  const [pending, setPending] = useState<Pending | null>(null)
  const [openLine, setOpenLine] = useState<{ id: string; x: number; y: number } | null>(null)
  const [nodes, setNodes] = useState<ClassNodeType[]>([])

  // Unchanged blocks keep their node object, so React Flow skips them.
  useEffect(() => {
    setNodes((before) => {
      const known = new Map(before.map((n) => [n.id, n]))
      const chosen = new Set(selected)
      return classes.map((cls) => {
        const node = known.get(cls.id)
        const position = layout[cls.id] ?? { x: 0, y: 0 }
        const isSelected = chosen.has(cls.id)
        const inPlace = node && node.position.x === position.x && node.position.y === position.y
        if (node && inPlace && node.data.cls === cls && !!node.selected === isSelected) return node
        return {
          ...node, id: cls.id, type: 'class' as const, position, selected: isSelected,
          data: node?.data.cls === cls ? node.data : { cls },
        }
      })
    })
  }, [classes, layout, selected])

  const edges = useMemo(() => {
    const rects = new Map<string, Rect>()
    for (const n of nodes) {
      const { width, height } = blockOf(n.data.cls)
      rects.set(n.id, { ...n.position, width, height })
    }
    const routes = routeRelations(relations, rects)
    return relations.flatMap((relation): RelationEdgeType[] => {
      const route = routes.get(relation.id)
      if (!route) return []
      return [{
        id: relation.id, type: 'relation', source: relation.from, target: relation.to, sourceHandle: 'top', targetHandle: 'top',
        selected: openLine?.id === relation.id, data: { relation, drawing: draw(relation, route) },
      }]
    })
  }, [nodes, relations, openLine?.id])

  const onNodesChange = useCallback((changes: NodeChangeset<ClassNodeType>) => {
    setNodes((now) => changes.applyTo(now))
    const picks = changes.getByType('select')
    if (!picks.length) return
    const next = new Set(useStore.getState().selected)
    for (const c of picks) {
      if (c.selected) next.add(c.id)
      else next.delete(c.id)
    }
    useStore.setState({ selected: [...next] })
  }, [])

  const commitMove = useCallback((_: unknown, __: unknown, moved: ClassNodeType[]) => {
    moveBlocks(Object.fromEntries(moved.map((n) => [n.id, n.position])))
  }, [])

  const fit = useCallback((duration = 300) => void flow.fitView({ padding: 48, maxZoom: 1.1, duration }), [flow])

  useEffect(() => {
    viewport.fit = () => fit()
    viewport.center = () => {
      const box = area.current!.getBoundingClientRect()
      const middle = flow.screenToFlowPosition({ x: box.left + box.width / 2, y: box.top + box.height / 2 })
      return { x: middle.x - 80, y: middle.y - 40 }
    }
  }, [fit, flow])

  // Wait for the new blocks to be measured before fitting them.
  useEffect(() => {
    if (!fitSeq) return
    const timer = setTimeout(() => fit(fitSeq === 1 ? 0 : 300), 80)
    return () => clearTimeout(timer)
  }, [fitSeq, fit])

  const local = (e: { clientX: number; clientY: number }) => {
    const box = area.current!.getBoundingClientRect()
    return { x: e.clientX - box.left, y: e.clientY - box.top }
  }

  const onConnectEnd = (event: MouseEvent | TouchEvent, state: FinalConnectionState) => {
    const point = 'changedTouches' in event ? event.changedTouches[0] : event
    // Anywhere on the block counts, not only its handles.
    const under = document.elementsFromPoint(point.clientX, point.clientY).map((el) => el.closest<HTMLElement>('.react-flow__node')).find(Boolean)
    const to = under?.dataset.id ?? state.toNode?.id
    const from = state.fromNode?.id
    if (!from || !to) return
    // Letting go on the handle you started from is not a connection.
    if (from === to && state.toHandle?.id === state.fromHandle?.id) return
    setOpenLine(null)
    setPending({ from, to, ...local(point) })
  }

  const closeMenus = () => {
    setPending(null)
    setOpenLine(null)
  }
  const line = openLine && relations.find((r) => r.id === openLine.id)

  return (
    <section
      className="canvas" aria-label="UML diagram" ref={area}
      onKeyDown={(e) => {
        if ((e.key === 'Delete' || e.key === 'Backspace') && openLine && !(e.target as HTMLElement).closest('input, select')) {
          e.stopPropagation()
          deleteRelation(openLine.id)
        }
        if (e.key === 'Escape') closeMenus()
      }}
    >
      <ReactFlow<ClassNodeType, RelationEdgeType>
        nodes={nodes} edges={edges} nodeTypes={nodeTypes} edgeTypes={edgeTypes} forceColorMode={theme}
        onNodesChange={onNodesChange} onNodeDragStop={commitMove}
        onSelectionDragStop={(_, moved) => moveBlocks(Object.fromEntries(moved.map((n) => [n.id, n.position])))}
        onNodeClick={(e, node) => {
          closeMenus()
          if (!e.shiftKey && !e.metaKey && !e.ctrlKey) revealClass(node.id, false)
        }}
        onEdgeClick={(e, edge) => {
          setPending(null)
          useStore.setState({ selected: [] })
          setOpenLine({ id: edge.id, ...local(e) })
        }}
        onPaneClick={() => {
          closeMenus()
          setEditing(null)
        }}
        onMoveStart={(e) => {
          if (e) closeMenus()
        }}
        onConnectEnd={onConnectEnd}
        // React Flow listens on the whole page and would swallow every space typed in the editor.
        panActivationKeyCode={null} disableKeyboardA11y
        connectionMode={ConnectionMode.Loose} connectOnClick={false} deleteKeyCode={null}
        multiSelectionKeyCode={['Shift', 'Meta', 'Control']} selectionKeyCode="Shift" selectionMode={SelectionMode.Partial}
        snapToGrid={snap} snapGrid={GRID} minZoom={0.1} maxZoom={2.5} zoomOnDoubleClick={false}
        nodeDragThreshold={3} edgesFocusable={false} edgesReconnectable={false}
      >
        <Background variant={BackgroundVariant.Dots} gap={20} size={1.2} />
        <Controls showInteractive={false} fitViewOptions={{ padding: 48, maxZoom: 1.1 }} />
        <MiniMap pannable zoomable ariaLabel="Minimap" />
      </ReactFlow>
      {!classes.length && <p className="canvas-empty">Add a block, or type a class in the editor.</p>}
      {pending && <ConnectMenu key={`${pending.from}${pending.to}`} pending={pending} onClose={closeMenus} />}
      {line && <RelationMenu relation={line} x={openLine.x} y={openLine.y} onClose={closeMenus} />}
    </section>
  )
}
