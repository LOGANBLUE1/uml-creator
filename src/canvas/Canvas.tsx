import {
  Background, BackgroundVariant, ConnectionMode, MiniMap, ReactFlow, ReactFlowProvider,
  SelectionMode, useReactFlow, type EdgeTypes, type FinalConnectionState, type NodeChangeset, type NodeTypes,
} from '@xyflow/react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { Relation, UmlClass } from '../model/types'
import { moveBlocks, revealClass, setEditing, updateSettings, useStore } from '../store'
import { deleteRelation, viewport } from './actions'
import { blockOf } from './block'
import { CanvasMenu, type OpenMenu } from './CanvasMenu'
import { EmptyCanvas, LineHint, SelectionTools, Zoom, ZOOM } from './CanvasParts'
import { ClassNode, type ClassNodeType } from './ClassNode'
import { framesOf, showsFrames } from './frames'
import { draw } from './notation'
import { PackageFrames } from './PackageFrames'
import { RelationEdge, type RelationEdgeType } from './RelationEdge'
import { ConnectMenu, RelationMenu, type Pending } from './RelationMenus'
import { routeRelations, type Rect } from './router'

const nodeTypes: NodeTypes = { class: ClassNode }
const edgeTypes: EdgeTypes = { relation: RelationEdge }
const GRID: [number, number] = [20, 20]
const FIT = { padding: 48, maxZoom: 1.1 }
const smooth = (duration: number) => (matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : duration)
const sizeOf = (cls: UmlClass) => {
  const { width, height } = blockOf(cls)
  return { width, height }
}
const KIND = { class: 'Class', abstract: 'Abstract class', interface: 'Interface', enum: 'Enum', record: 'Record' }

/** The selected blocks and everything that is linked to them. */
function neighbours(selected: string[], relations: Relation[]): Set<string> {
  const near = new Set(selected)
  for (const r of relations) {
    if (selected.includes(r.from)) near.add(r.to)
    if (selected.includes(r.to)) near.add(r.from)
  }
  return near
}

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
  const { theme, snap, fields, methods, spotlight, minimap, frames: frameChoice } = useStore((s) => s.settings)
  const flow = useReactFlow<ClassNodeType, RelationEdgeType>()
  const area = useRef<HTMLDivElement>(null)
  const [pending, setPending] = useState<Pending | null>(null)
  const [openLine, setOpenLine] = useState<{ id: string; x: number; y: number; keyboard?: boolean } | null>(null)
  const [menu, setMenu] = useState<OpenMenu | null>(null)
  const [nodes, setNodes] = useState<ClassNodeType[]>([])

  const near = useMemo(() => (spotlight && selected.length ? neighbours(selected, relations) : null), [spotlight, selected, relations])

  // Unchanged blocks keep their node object, so React Flow skips them.
  useEffect(() => {
    setNodes((before) => {
      const known = new Map(before.map((n) => [n.id, n]))
      const chosen = new Set(selected)
      return classes.map((cls) => {
        const node = known.get(cls.id)
        const position = layout[cls.id] ?? { x: 0, y: 0 }
        const isSelected = chosen.has(cls.id)
        const className = near && !near.has(cls.id) ? 'is-dim' : ''
        const inPlace = node && node.position.x === position.x && node.position.y === position.y
        if (node && inPlace && node.data.cls === cls && !!node.selected === isSelected && node.className === className) return node
        return {
          ...node, id: cls.id, type: 'class' as const, position, selected: isSelected, className,
          ariaLabel: `${KIND[cls.kind]} ${cls.path}`,
          data: node?.data.cls === cls ? node.data : { cls },
        }
      })
    })
  }, [classes, layout, selected, near])

  const framed = showsFrames(frameChoice, classes)
  const frames = useMemo(
    () => (framed ? framesOf(nodes.map((n) => n.data.cls), new Map(nodes.map((n) => [n.id, { ...n.position, ...sizeOf(n.data.cls) }]))) : []),
    [nodes, framed, fields, methods],
  )
  const levels = Math.max(0, ...frames.map((f) => frames.filter((g) => f.name === g.name || f.name.startsWith(`${g.name}.`)).length))
  const moveFrame = useCallback((ids: string[], dx: number, dy: number) => {
    const { layout: from } = useStore.getState().project
    setNodes((now) => now.map((n) => (ids.includes(n.id) && from[n.id] ? { ...n, position: { x: from[n.id].x + dx, y: from[n.id].y + dy } } : n)))
  }, [])
  const dropFrame = useCallback((ids: string[], dx: number, dy: number) => {
    moveFrame(ids, dx, dy)
    const { layout: from } = useStore.getState().project
    moveBlocks(Object.fromEntries(ids.filter((id) => from[id]).map((id) => [id, { x: from[id].x + dx, y: from[id].y + dy }])))
  }, [moveFrame])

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
        selected: openLine?.id === relation.id || (menu?.kind === 'line' && menu.id === relation.id),
        className: near && !selected.includes(relation.from) && !selected.includes(relation.to) ? 'is-dim' : '',
        data: { relation, drawing: draw(relation, route) },
      }]
    })
    // Hiding fields or methods changes the size of every block.
  }, [nodes, relations, openLine?.id, menu, near, selected, fields, methods])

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

  const fit = useCallback((duration = 300) => void flow.fitView({ ...FIT, padding: FIT.padding + levels * 26, duration: smooth(duration) }), [flow, levels])

  useEffect(() => {
    viewport.fit = fit
    viewport.center = () => {
      const box = area.current!.getBoundingClientRect()
      const middle = flow.screenToFlowPosition({ x: box.left + box.width / 2, y: box.top + box.height / 2 })
      return { x: middle.x - 80, y: middle.y - 40 }
    }
  }, [fit, flow])

  // Wait for the new blocks to be measured before fitting them.
  useEffect(() => {
    if (!fitSeq) return
    const timer = setTimeout(() => viewport.fit(fitSeq === 1 ? 0 : 300), 80)
    return () => clearTimeout(timer)
    // Only when asked to. The size of the frames is no reason to move the view.
  }, [fitSeq])

  const focusBlock = (id: string) => area.current?.querySelector<HTMLElement>(`.react-flow__node[data-id="${CSS.escape(id)}"]`)?.focus({ preventScroll: true })
  /** The middle of a block or of a point between two, in the canvas. */
  const between = (ids: string[]) => {
    const box = area.current!.getBoundingClientRect()
    const all = ids.flatMap((id) => {
      const r = area.current!.querySelector(`.react-flow__node[data-id="${CSS.escape(id)}"]`)?.getBoundingClientRect()
      return r ? [{ x: r.x + r.width / 2, y: r.y + r.height / 2 }] : []
    })
    const mean = (at: 'x' | 'y') => all.reduce((sum, p) => sum + p[at], 0) / Math.max(1, all.length)
    return { x: mean('x') - box.left, y: mean('y') - box.top }
  }
  useEffect(() => {
    viewport.zoom = (to) => {
      if (to === 'in') void flow.zoomIn({ duration: smooth(150) })
      else if (to === 'out') void flow.zoomOut({ duration: smooth(150) })
      else void flow.zoomTo(to, { duration: smooth(200) })
    }
    viewport.show = (id) => {
      const { project } = useStore.getState()
      const cls = project.classes.find((c) => c.id === id)
      const at = project.layout[id]
      if (!cls || !at) return
      const { width, height } = blockOf(cls)
      void flow.setCenter(at.x + width / 2, at.y + height / 2, { zoom: Math.max(0.8, flow.getZoom()), duration: smooth(300) })
      focusBlock(id)
    }
    viewport.connect = (from, to) => {
      setOpenLine(null)
      setPending({ from, to, ...between([from, to]) })
    }
    viewport.openLine = (id) => {
      const relation = useStore.getState().relations.find((r) => r.id === id)
      if (!relation) return
      if (useStore.getState().settings.view === 'code') updateSettings({ view: 'split' })
      setPending(null)
      useStore.setState({ selected: [] })
      setOpenLine({ id, keyboard: true, ...between([relation.from, relation.to]) })
    }
  }, [flow])

  /** A right click, or the menu key when `e` has no position. */
  const openMenu = (e: { clientX: number; clientY: number; preventDefault: () => void }, what: { kind: 'blocks' } | { kind: 'line'; id: string } | { kind: 'canvas' }) => {
    e.preventDefault()
    closeMenus()
    const [x, y] = [e.clientX, e.clientY]
    setMenu(what.kind === 'canvas' ? { ...what, x, y, at: flow.screenToFlowPosition({ x, y }) } : { ...what, x, y })
  }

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
    updateSettings({ hint: false })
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
      onFocus={(e) => {
        // Tab goes from block to block, and the block it reaches is the selected one.
        const el = e.target as HTMLElement
        const id = el.classList.contains('react-flow__node') && el.matches(':focus-visible') && el.dataset.id
        if (!id || useStore.getState().selected.includes(id)) return
        useStore.setState({ selected: [id] })
        const [r, box] = [el.getBoundingClientRect(), area.current!.getBoundingClientRect()]
        if (r.right < box.left + 20 || r.left > box.right - 20 || r.bottom < box.top + 20 || r.top > box.bottom - 20) viewport.show(id)
      }}
      onKeyDown={(e) => {
        if ((e.key === 'ContextMenu' || (e.key === 'F10' && e.shiftKey)) && !(e.target as HTMLElement).closest('input, select')) {
          const { selected: ids } = useStore.getState()
          const box = area.current!.getBoundingClientRect()
          const at = ids.length ? between(ids) : { x: box.width / 2, y: box.height / 2 }
          openMenu({ clientX: box.left + at.x, clientY: box.top + at.y, preventDefault: () => e.preventDefault() }, { kind: ids.length ? 'blocks' : 'canvas' })
        }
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
        onNodeContextMenu={(e, node) => {
          if ((e.target as HTMLElement).closest('input')) return
          if (!useStore.getState().selected.includes(node.id)) useStore.setState({ selected: [node.id] })
          openMenu(e, { kind: 'blocks' })
        }}
        onSelectionContextMenu={(e) => openMenu(e, { kind: 'blocks' })}
        onEdgeContextMenu={(e, edge) => openMenu(e, { kind: 'line', id: edge.id })}
        onPaneContextMenu={(e) => openMenu(e, { kind: 'canvas' })}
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
        snapToGrid={snap} snapGrid={GRID} minZoom={ZOOM.min} maxZoom={ZOOM.max} zoomOnDoubleClick={false}
        nodeDragThreshold={3} edgesFocusable={false} edgesReconnectable={false}
      >
        <Background variant={BackgroundVariant.Dots} gap={20} size={1.2} />
        {frames.length > 0 && <PackageFrames frames={frames} onMove={moveFrame} onDrop={dropFrame} onMenu={(e) => openMenu(e, { kind: 'blocks' })} />}
        <Zoom />
        <SelectionTools />
        {minimap && classes.length > 0 && <MiniMap pannable zoomable ariaLabel="Minimap" style={{ width: 150, height: 105 }} />}
      </ReactFlow>
      {!classes.length && <EmptyCanvas />}
      <LineHint />
      {menu && <CanvasMenu menu={menu} onClose={() => setMenu(null)} />}
      {pending && <ConnectMenu key={`${pending.from}${pending.to}`} pending={pending} onClose={closeMenus} />}
      {line && <RelationMenu relation={line} x={openLine.x} y={openLine.y} focus={openLine.keyboard} onClose={closeMenus} />}
    </section>
  )
}
