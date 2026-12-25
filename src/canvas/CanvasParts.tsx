import { NodeToolbar, Panel, useReactFlow, useViewport } from '@xyflow/react'
import { createBlock, alignSelected, deleteSelected, distributeSelected, duplicateSelected, viewport } from './actions'
import { openSample, updateSettings, useStore } from '../store'
import { pickFiles, pickFolder } from '../ui/commands'
import { Icon } from '../ui/Icon'
import { KEYS } from '../ui/shortcuts'

export const ZOOM = { min: 0.1, max: 2.5 }

/** Zoom buttons with the current level between them. */
export function Zoom() {
  const flow = useReactFlow()
  const { zoom } = useViewport()
  return (
    <Panel position="bottom-left" className="zoom">
      <button className="icon-button" aria-label="Zoom out" title="Zoom out (-)" disabled={zoom <= ZOOM.min} onClick={() => void flow.zoomOut()}><Icon name="minus" /></button>
      <button className="zoom-level" title="Zoom to 100% (0)" aria-label={`Zoom ${Math.round(zoom * 100)}%. Click for 100%`} onClick={() => viewport.zoom(1)}>{Math.round(zoom * 100)}%</button>
      <button className="icon-button" aria-label="Zoom in" title="Zoom in (+)" disabled={zoom >= ZOOM.max} onClick={() => void flow.zoomIn()}><Icon name="plus" /></button>
      <button className="icon-button" aria-label="Fit the diagram" title="Fit to screen (F)" onClick={() => viewport.fit()}><Icon name="fit" /></button>
    </Panel>
  )
}

/** Tools for several blocks at once. */
export function SelectionTools() {
  const selected = useStore((s) => s.selected)
  if (selected.length < 2) return null
  const tool = (label: string, icon: Parameters<typeof Icon>[0]['name'], act: () => void, disabled = false) => (
    <button className="icon-button" aria-label={label} title={label} disabled={disabled} onClick={act}><Icon name={icon} /></button>
  )
  return (
    <NodeToolbar nodeId={selected} isVisible offset={16} className="block-tools">
      {tool('Align left', 'alignLeft', () => alignSelected('left'))}
      {tool('Align top', 'alignTop', () => alignSelected('top'))}
      {tool('Same space across', 'spreadX', () => distributeSelected('x'), selected.length < 3)}
      {tool('Same space down', 'spreadY', () => distributeSelected('y'), selected.length < 3)}
      {tool(`Duplicate blocks (${KEYS.duplicate})`, 'copy', duplicateSelected)}
      {tool('Delete blocks', 'trash', deleteSelected)}
    </NodeToolbar>
  )
}

export function EmptyCanvas() {
  return (
    <div className="canvas-empty">
      <h2>Start your diagram</h2>
      <p>Add a class here, or type one in the code editor. Both stay in step.</p>
      <div>
        <button className="primary" onClick={() => createBlock('class')}><Icon name="plus" />Add a class</button>
        <button onClick={pickFiles}>Import files…</button>
        <button onClick={pickFolder}>Import a folder…</button>
        <button onClick={() => void openSample()}>Open the sample</button>
      </div>
    </div>
  )
}

/** One tip, until a line has been drawn or it is dismissed. */
export function LineHint() {
  const show = useStore((s) => s.settings.hint && s.project.classes.length > 1)
  if (!show) return null
  return (
    <div className="line-hint" role="note">
      <span>Drag a dot on a block's edge to another block to connect them.</span>
      <button onClick={() => updateSettings({ hint: false })}>Got it</button>
    </div>
  )
}
