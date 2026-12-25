import { useState } from 'react'
import { openPanel, updateSettings, useStore, type ImageOptions } from '../store'
import { exportAs } from './commands'
import { score } from './match'
import { Modal } from './Modal'
import { Finder } from './Finder'
import { SHORTCUTS } from './shortcuts'

export function Panels() {
  const panel = useStore((s) => s.panel)
  if (!panel) return null
  if (panel.kind === 'keys') return <Shortcuts />
  if (panel.kind === 'image') return <ImageExport />
  return <Finder key={panel.kind} from={panel.kind === 'connect' ? panel.from : undefined} />
}

const close = () => openPanel(null)

function Shortcuts() {
  const [query, setQuery] = useState('')
  const groups = SHORTCUTS.map(([title, list]) => [title, list.filter(([keys, what]) => score(query, what) > 1 || !query.trim() || score(query, keys) > 1)] as const)
    .filter(([, list]) => list.length)
  return (
    <Modal label="Keyboard shortcuts" title="Keyboard shortcuts" className="keys" onClose={close}>
      <input autoFocus aria-label="Search shortcuts" placeholder="Search shortcuts" value={query} onChange={(e) => setQuery(e.target.value)} />
      <div className="keys-list" tabIndex={0} role="region" aria-label="Shortcuts">
        {groups.map(([title, list]) => (
          <section key={title}>
            <h3>{title}</h3>
            <dl>{list.map(([keys, what]) => <div key={what}><dt>{what}</dt><dd><kbd>{keys}</kbd></dd></div>)}</dl>
          </section>
        ))}
        {!groups.length && <p className="hint">Nothing matches "{query}".</p>}
      </div>
      <p className="about">UML Creator uses open-source software. <a href="./licenses.txt" target="_blank" rel="noreferrer">Licences and source</a></p>
    </Modal>
  )
}

const BACKGROUNDS: [ImageOptions['background'], string][] = [['theme', 'Like the app'], ['white', 'White, for documents'], ['none', 'Transparent']]

function ImageExport() {
  const image = useStore((s) => s.settings.image)
  const change = (part: Partial<ImageOptions>) => updateSettings({ image: { ...image, ...part } })
  return (
    <Modal label="Export diagram image" title="Export diagram image" className="image-options" onClose={close}>
      <form
        onSubmit={(e) => {
          e.preventDefault()
          close()
          void exportAs('image')
        }}
      >
        <label>
          Format
          <select autoFocus value={image.format} onChange={(e) => change({ format: e.target.value as ImageOptions['format'] })}>
            <option value="png">PNG</option>
            <option value="svg">SVG, always sharp</option>
          </select>
        </label>
        <label>
          Background
          <select value={image.background} onChange={(e) => change({ background: e.target.value as ImageOptions['background'] })}>
            {BACKGROUNDS.map(([id, label]) => <option key={id} value={id}>{label}</option>)}
          </select>
        </label>
        <label>
          Size
          <select value={image.scale} disabled={image.format === 'svg'} onChange={(e) => change({ scale: Number(e.target.value) })}>
            {[1, 2, 3, 4].map((n) => <option key={n} value={n}>{n}×{n === 2 ? ', good for most uses' : ''}</option>)}
          </select>
        </label>
        <p className="hint">The image shows the whole diagram, with the parts of blocks that are visible now. Very large diagrams get a smaller size.</p>
        <div className="dialog-actions">
          <button type="button" onClick={close}>Cancel</button>
          <button className="primary" type="submit">Export</button>
        </div>
      </form>
    </Modal>
  )
}
