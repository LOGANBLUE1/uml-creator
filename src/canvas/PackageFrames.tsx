import { useReactFlow, ViewportPortal } from '@xyflow/react'
import { useRef } from 'react'
import { useStore } from '../store'
import type { Frame } from './frames'

/** The frames behind the blocks. Only the tab with the name takes the mouse, so everything under a frame works as before. */
export function PackageFrames({ frames, onMove, onDrop, onMenu }: {
  frames: Frame[]
  onMove: (ids: string[], dx: number, dy: number) => void
  onDrop: (ids: string[], dx: number, dy: number) => void
  onMenu: (e: React.MouseEvent) => void
}) {
  const flow = useReactFlow()
  const selected = useStore((s) => s.selected)
  const drag = useRef<{ name: string; ids: string[]; x: number; y: number; dx: number; dy: number; moved: boolean } | null>(null)
  const pick = (ids: string[], more: boolean) => useStore.setState((s) => ({ selected: more ? [...new Set([...s.selected, ...ids])] : ids }))
  const finish = (keep: boolean) => {
    const now = drag.current
    drag.current = null
    if (now?.moved) onDrop(now.ids, keep ? now.dx : 0, keep ? now.dy : 0)
  }
  return (
    <ViewportPortal>
      {frames.map(({ name, label, rect, tab, ids }) => (
        <div
          key={name} className={`frame${selected.length && selected.every((id) => ids.includes(id)) ? ' is-current' : ''}`} data-package={name}
          style={{ transform: `translate(${rect.x}px, ${rect.y}px)`, width: rect.width, height: rect.height }}
        >
          <button
            className="frame-tab nopan" style={{ width: tab }} aria-label={`Package ${name}, select its blocks`} title={`Package ${name}. Drag to move its blocks, click to select them.`}
            onPointerDown={(e) => {
              if (e.button) return
              e.stopPropagation()
              e.currentTarget.setPointerCapture(e.pointerId)
              drag.current = { name, ids, ...flow.screenToFlowPosition({ x: e.clientX, y: e.clientY }, { snapToGrid: false }), dx: 0, dy: 0, moved: false }
            }}
            onPointerMove={(e) => {
              const now = drag.current
              if (!now) return
              const at = flow.screenToFlowPosition({ x: e.clientX, y: e.clientY }, { snapToGrid: false })
              const step = useStore.getState().settings.snap ? 20 : 1
              const [dx, dy] = [at.x - now.x, at.y - now.y].map((d) => Math.round(d / step) * step)
              if (!now.moved && Math.hypot(at.x - now.x, at.y - now.y) * flow.getZoom() < 3) return
              now.moved = true
              if (dx === now.dx && dy === now.dy) return
              Object.assign(now, { dx, dy })
              onMove(now.ids, dx, dy)
            }}
            onPointerUp={(e) => {
              if (drag.current && !drag.current.moved) pick(ids, e.shiftKey || e.metaKey || e.ctrlKey)
              finish(true)
            }}
            onPointerCancel={() => finish(false)}
            onKeyDown={(e) => {
              if (e.key !== 'Enter' && e.key !== ' ') return
              e.preventDefault()
              e.stopPropagation()
              pick(ids, e.shiftKey)
            }}
            onContextMenu={(e) => {
              pick(ids, false)
              onMenu(e)
            }}
          >
            {label}
          </button>
          <div className="frame-body" />
        </div>
      ))}
    </ViewportPortal>
  )
}
