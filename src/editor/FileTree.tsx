import { useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { isInside, joinFolder, lastPart, parentOf } from '../java/folders'
import { EditError } from '../model/uml'
import {
  addFile, addFolder, changeFolder, deleteFiles, deleteFolder, foldersOf, moveFolder, moveToFolder, newItemFolder, renameFile,
  selectFolder, toast, updateSettings, useStore, type TreeFile,
} from '../store'
import { Icon } from '../ui/Icon'

interface Row {
  key: string
  kind: 'folder' | 'file'
  /** The folder itself, or the folder a file is in. */
  folder: string
  name: string
  fileId: string | null
  level: number
  open: boolean
  position: number
  size: number
}
type Naming = { kind: Row['kind']; parent: string; key: null } | { kind: Row['kind']; parent: string; key: string }

const folderKey = (folder: string) => `folder:${folder}`
const fileKey = (id: string) => `file:${id}`
const shortName = (f: TreeFile) => (f.folder ? f.name.slice(f.name.lastIndexOf('/') + 1) : f.name)

/** The rows that are visible: folders first, then files, each in order. */
function rowsOf(tree: TreeFile[], folders: string[], closed: string[]): Row[] {
  const rows: Row[] = []
  const add = (parent: string, level: number) => {
    const inner = folders.filter((f) => parentOf(f) === parent)
    const files = tree.filter((f) => f.folder === parent).map((f) => ({ id: f.id, name: shortName(f) })).sort((a, b) => a.name.localeCompare(b.name))
    const size = inner.length + files.length
    inner.forEach((folder, i) => {
      const open = !closed.includes(folder)
      rows.push({ key: folderKey(folder), kind: 'folder', folder, name: lastPart(folder), fileId: null, level, open, position: i + 1, size })
      if (open) add(folder, level + 1)
    })
    files.forEach(({ id, name }, i) => rows.push(
      { key: fileKey(id), kind: 'file', folder: parent, name, fileId: id, level, open: false, position: inner.length + i + 1, size },
    ))
  }
  add('', 1)
  return rows
}

export function FileTree() {
  const tree = useStore((s) => s.tree)
  const explicit = useStore((s) => s.project.folders)
  const closed = useStore((s) => s.settings.closed)
  const active = useStore((s) => s.activeFileId)
  const selectedFolder = useStore((s) => s.folder)
  const folders = useMemo(() => foldersOf(tree, explicit), [tree, explicit])
  const rows = useMemo(() => rowsOf(tree, folders, closed), [tree, folders, closed])
  /** Files that were picked together. A selected folder is in the store, because new blocks go there. */
  const [picked, setPicked] = useState<string[]>([])
  const [focused, setFocused] = useState<string | null>(null)
  const [naming, setNaming] = useState<Naming | null>(null)
  const [menu, setMenu] = useState<{ row: Row; x: number; y: number } | null>(null)
  const [drop, setDrop] = useState<string | null>(null)
  const dragged = useRef<Row | null>(null)
  const list = useRef<HTMLDivElement>(null)
  const pane = useRef<HTMLDivElement>(null)
  const width = useStore((s) => s.settings.treeWidth)
  /** The row that gets the focus with the next drawing. */
  const goal = useRef<string | null>(null)
  const [, redraw] = useState({})

  const current = rows.find((r) => r.key === focused) ?? rows.find((r) => r.fileId !== null && r.fileId === active) ?? rows[0]
  const isSelected = (r: Row) => (r.kind === 'file' ? picked.includes(r.key) : !picked.length && r.folder === selectedFolder)

  /** Move the keyboard to a row, once it is there. */
  const focusRow = (key: string) => {
    setFocused(key)
    goal.current = key
    redraw({})
  }
  // Not a frame later: by then the next key press may have opened a menu, which would lose the focus again.
  useLayoutEffect(() => {
    if (goal.current === null) return
    const row = list.current!.querySelector<HTMLElement>(`[data-key="${CSS.escape(goal.current)}"]`)
    if (!row) return
    goal.current = null
    row.focus()
  })
  const setOpen = (folder: string, open: boolean) =>
    updateSettings({ closed: open ? closed.filter((f) => f !== folder) : [...closed, folder] })

  const select = (row: Row, how: 'only' | 'toggle' | 'range' = 'only') => {
    if (row.kind === 'folder' || how === 'only') setPicked(row.kind === 'file' ? [row.key] : [])
    else if (how === 'toggle') setPicked(picked.includes(row.key) ? picked.filter((k) => k !== row.key) : [...picked, row.key])
    else {
      const [a, b] = [rows.findIndex((r) => r.key === (picked[0] ?? current?.key)), rows.indexOf(row)]
      const range = rows.slice(Math.min(a, b), Math.max(a, b) + 1).filter((r) => r.kind === 'file').map((r) => r.key)
      // The first one stays first, because the next range starts there.
      setPicked(a > b ? range.reverse() : range)
    }
    selectFolder(row.folder)
  }
  const activate = (row: Row) => {
    select(row)
    if (row.fileId) useStore.setState({ activeFileId: row.fileId })
    else setOpen(row.folder, !row.open)
  }

  /** The files an action on this row is about. */
  const filesFor = (row: Row): string[] => {
    const keys = picked.includes(row.key) ? picked : [row.key]
    return rows.flatMap((r) => (r.fileId && keys.includes(r.key) ? [r.fileId] : []))
  }
  const move = (row: Row, to: string) => {
    if (row.kind === 'folder') {
      const moved = moveFolder(row.folder, to)
      if (moved) focusRow(folderKey(moved))
    } else if (moveToFolder(filesFor(row), to)) focusRow(row.key)
  }
  const remove = (row: Row) => (row.kind === 'folder' ? deleteFolder(row.folder) : deleteFiles(filesFor(row)))
  const create = (kind: Row['kind'], parent: string) => {
    updateSettings({ closed: closed.filter((f) => !isInside(parent, f)) })
    setNaming({ kind, parent, key: null })
  }

  /** Returns whether the name was accepted. */
  const finishNaming = (name: string): boolean => {
    if (!naming) return true
    const { kind, parent, key } = naming
    if (key === null && kind === 'folder') {
      if (!addFolder(parent, name)) return false
      setPicked([])
      focusRow(folderKey(joinFolder(parent, name.trim().replaceAll('/', '.'))))
    } else if (key === null) {
      try {
        const id = addFile(parent, name)
        setPicked([fileKey(id)])
        focusRow(fileKey(id))
      } catch (error) {
        if (!(error instanceof EditError)) throw error
        toast(error.message, 'error')
        return false
      }
    } else if (kind === 'folder') {
      const renamed = changeFolder(key.slice(folderKey('').length), joinFolder(parent, name))
      if (!renamed) return false
      focusRow(folderKey(renamed))
    } else {
      const id = key.slice(fileKey('').length)
      const old = tree.find((f) => f.id === id)
      const path = old?.folder ? old.name.slice(0, old.name.lastIndexOf('/') + 1) : ''
      if (!renameFile(id, path + name)) return false
      focusRow(key)
    }
    setNaming(null)
    return true
  }

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.ctrlKey || e.metaKey || e.altKey || !current || (e.target as HTMLElement).closest('input')) return
    // The diagram has shortcuts on the same keys.
    if (e.key !== 'Tab' && e.key !== 'Escape') e.stopPropagation()
    const at = rows.indexOf(current)
    const go = (row: Row | undefined) => {
      if (!row) return
      if (e.shiftKey) select(row, 'range')
      focusRow(row.key)
    }
    const actions: Record<string, () => void> = {
      ArrowDown: () => go(rows[at + 1]),
      ArrowUp: () => go(rows[at - 1]),
      Home: () => go(rows[0]),
      End: () => go(rows.at(-1)),
      ArrowRight: () => {
        if (current.kind !== 'folder') return
        if (!current.open) setOpen(current.folder, true)
        else if (rows[at + 1]?.level > current.level) focusRow(rows[at + 1].key)
      },
      ArrowLeft: () => {
        if (current.kind === 'folder' && current.open) setOpen(current.folder, false)
        else {
          const parent = current.kind === 'folder' ? parentOf(current.folder) : current.folder
          if (parent) focusRow(folderKey(parent))
        }
      },
      Enter: () => activate(current),
      ' ': () => select(current, current.kind === 'file' && picked.length ? 'toggle' : 'only'),
      F2: () => rename(current),
      Delete: () => remove(current),
      Backspace: () => remove(current),
      ContextMenu: () => openMenu(current),
      ...(e.shiftKey ? { F10: () => openMenu(current) } : {}),
    }
    const action = actions[e.key]
    if (action) {
      e.preventDefault()
      action()
    } else if (e.key.length === 1) {
      const letter = e.key.toLowerCase()
      const found = [...rows.slice(at + 1), ...rows.slice(0, at + 1)].find((r) => r.name.toLowerCase().startsWith(letter))
      if (found) focusRow(found.key)
    }
  }

  const rename = (row: Row) => setNaming({ kind: row.kind, parent: row.kind === 'folder' ? parentOf(row.folder) : row.folder, key: row.key })
  const openMenu = (row: Row, point?: { x: number; y: number }) => {
    goal.current = null
    if (!picked.includes(row.key)) select(row)
    setFocused(row.key)
    const box = list.current!.querySelector(`[data-key="${CSS.escape(row.key)}"]`)!.getBoundingClientRect()
    setMenu({ row, ...(point ?? { x: box.left + 24, y: box.bottom }) })
  }

  const input = (level: number) => naming && (
    <NameInput
      key={`naming:${naming.key}`} naming={naming} level={level} start={rows.find((r) => r.key === naming.key)?.name ?? ''}
      onDone={finishNaming}
      onCancel={(refocus) => {
        setNaming(null)
        if (refocus && current) focusRow(current.key)
      }}
    />
  )
  const inputBelow = (row: Row) => naming?.key === null && row.kind === 'folder' && row.folder === naming.parent
  const resize = (to: number) => updateSettings({ treeWidth: Math.round(Math.max(120, Math.min(600, to))) })
  const target = newItemFolder()
  const place = (folder: string) => (folder ? `in ${folder}` : 'at the top')

  return (
    <div className="files" ref={pane} style={width ? { width: `min(${width}px, 60%)` } : undefined}>
      <div className="files-head">
        <span>Files</span>
        <button className="icon-button" aria-label="New file" title={`New file ${place(target)}`} onClick={() => create('file', target)}><Icon name="filePlus" /></button>
        <button className="icon-button" aria-label="New folder" title={`New folder ${place(selectedFolder ?? '')}`} onClick={() => create('folder', selectedFolder ?? '')}><Icon name="folderPlus" /></button>
      </div>
      <div
        className={`file-tree${drop === '' ? ' is-drop' : ''}`} ref={list} role="tree" aria-label="Java files by package" aria-multiselectable="true"
        onKeyDown={onKeyDown}
        onClick={(e) => {
          if (e.target !== e.currentTarget) return
          setPicked([])
          selectFolder('')
        }}
        onDragOver={(e) => {
          if (!dragged.current) return
          e.preventDefault()
          e.dataTransfer.dropEffect = 'move'
          setDrop((e.target as HTMLElement).closest<HTMLElement>('[data-folder]')?.dataset.folder ?? '')
        }}
        onDragLeave={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDrop(null)
        }}
        onDrop={(e) => {
          if (!dragged.current || drop === null) return
          e.preventDefault()
          const row = dragged.current
          dragged.current = null
          setDrop(null)
          move(row, drop)
        }}
      >
        {naming?.key === null && !naming.parent && input(1)}
        {rows.map((row) => (
          naming?.key === row.key ? input(row.level) : (
            <TreeRow
              key={row.key} row={row} isActive={row.fileId !== null && row.fileId === active} isSelected={isSelected(row)}
              isDrop={!!drop && row.kind === 'folder' && row.folder === drop} canFocus={row === current}
              onPick={(e) => {
                setFocused(row.key)
                if (e.metaKey || e.ctrlKey) select(row, 'toggle')
                else if (e.shiftKey) select(row, 'range')
                else activate(row)
              }}
              onMenu={(point) => openMenu(row, point)}
              onDragStart={() => {
                dragged.current = row
                if (!picked.includes(row.key)) setPicked(row.kind === 'file' ? [row.key] : [])
              }}
              onDragEnd={() => {
                dragged.current = null
                setDrop(null)
              }}
            >
              {inputBelow(row) && input(row.level + 1)}
            </TreeRow>
          )
        ))}
        {!rows.length && !naming && <p className="hint">Folders are Java packages. Add one with the button above.</p>}
      </div>
      <div
        className="files-divider" role="separator" aria-orientation="vertical" aria-label="Resize the file tree" tabIndex={0}
        aria-valuenow={width || 200} aria-valuemin={120} aria-valuemax={600} title="Drag to resize. Double-click to reset."
        onPointerDown={(e) => {
          e.preventDefault()
          e.currentTarget.setPointerCapture(e.pointerId)
        }}
        onPointerMove={(e) => {
          if (e.currentTarget.hasPointerCapture(e.pointerId)) resize(e.clientX - pane.current!.getBoundingClientRect().left)
        }}
        onDoubleClick={() => updateSettings({ treeWidth: 0 })}
        onKeyDown={(e) => {
          const step = e.key === 'ArrowLeft' ? -16 : e.key === 'ArrowRight' ? 16 : 0
          if (!step) return
          e.stopPropagation()
          resize(pane.current!.offsetWidth + step)
        }}
      />
      {menu && (
        <RowMenu
          {...menu} count={filesFor(menu.row).length} folders={folders} onClose={() => setMenu(null)}
          onNew={(kind) => create(kind, menu.row.folder)} onRename={() => rename(menu.row)} onDelete={() => remove(menu.row)}
          onMove={(to) => move(menu.row, to)}
        />
      )}
    </div>
  )
}

function TreeRow({ row, isActive, isSelected, isDrop, canFocus, onPick, onMenu, onDragStart, onDragEnd, children }: {
  row: Row; isActive: boolean; isSelected: boolean; isDrop: boolean; canFocus: boolean
  onPick: (e: React.MouseEvent) => void; onMenu: (point: { x: number; y: number }) => void
  onDragStart: () => void; onDragEnd: () => void; children: ReactNode
}) {
  const broken = useStore((s) => row.fileId !== null && s.project.classes.some((c) => c.fileId === row.fileId && c.stale))
  return (
    <>
      <div
        className={`file-row${isActive ? ' is-active' : ''}${isDrop ? ' is-drop' : ''}`} style={{ paddingLeft: row.level * 12 - 6 }}
        role="treeitem" aria-label={row.name} aria-level={row.level} aria-posinset={row.position} aria-setsize={row.size}
        aria-selected={isSelected} aria-expanded={row.kind === 'folder' ? row.open : undefined} aria-current={isActive || undefined}
        tabIndex={canFocus ? 0 : -1} data-key={row.key} data-folder={row.folder} title={row.kind === 'folder' ? row.folder : row.name}
        draggable onClick={onPick}
        onContextMenu={(e) => {
          e.preventDefault()
          onMenu({ x: e.clientX, y: e.clientY })
        }}
        onDragStart={(e) => {
          e.dataTransfer.setData('text/plain', row.name)
          e.dataTransfer.effectAllowed = 'move'
          onDragStart()
        }}
        onDragEnd={onDragEnd}
      >
        <span className={`twist${row.open ? ' is-open' : ''}`}>{row.kind === 'folder' && <Icon name="chevron" />}</span>
        <Icon name={row.kind} />
        <span className="file-name">{row.name}</span>
        {broken && <span className="tab-broken" title="Syntax error" />}
        <button
          className="row-menu" tabIndex={-1} aria-label={`Actions for ${row.name}`} title="Actions"
          onClick={(e) => {
            e.stopPropagation()
            onMenu({ x: e.currentTarget.getBoundingClientRect().left, y: e.currentTarget.getBoundingClientRect().bottom })
          }}
        >
          <Icon name="more" />
        </button>
      </div>
      {children}
    </>
  )
}

function NameInput({ naming, level, start, onDone, onCancel }: {
  naming: Naming; level: number; start: string; onDone: (name: string) => boolean; onCancel: (refocus: boolean) => void
}) {
  const label = `${naming.key === null ? 'New ' : ''}${naming.kind} name`
  return (
    <div className="file-row" style={{ paddingLeft: level * 12 - 6 }}>
      <span className="twist" />
      <Icon name={naming.kind} />
      <input
        autoFocus defaultValue={start} aria-label={label} spellCheck={false}
        placeholder={naming.kind === 'file' ? 'Order.java' : 'model'}
        onFocus={(e) => e.target.setSelectionRange(0, start.replace(/\.java$/, '').length)}
        onKeyDown={(e) => {
          e.stopPropagation()
          if (e.key === 'Enter') {
            e.preventDefault()
            onDone(e.currentTarget.value)
          }
          if (e.key === 'Escape') onCancel(true)
        }}
        onBlur={() => onCancel(false)}
      />
    </div>
  )
}

function RowMenu({ row, x, y, count, folders, onClose, onNew, onRename, onDelete, onMove }: {
  row: Row; x: number; y: number; count: number; folders: string[]; onClose: () => void
  onNew: (kind: Row['kind']) => void; onRename: () => void; onDelete: () => void; onMove: (to: string) => void
}) {
  const panel = useRef<HTMLDivElement>(null)
  const [moving, setMoving] = useState(false)
  // Before the next key press, which would otherwise go to a button that is gone.
  useLayoutEffect(() => {
    const el = panel.current!
    if (!el.matches(':popover-open')) el.showPopover()
    el.style.left = `${Math.max(8, Math.min(x, innerWidth - el.offsetWidth - 8))}px`
    el.style.top = `${Math.max(8, Math.min(y, innerHeight - el.offsetHeight - 8))}px`
    el.querySelector('button')?.focus()
  }, [x, y, moving])

  const item = (label: string, action: () => void, className = '') => (
    <button
      key={label} role="menuitem" className={className}
      onClick={() => {
        // Closing gives the focus back to the row. An action that wants it elsewhere comes after that.
        panel.current!.hidePopover()
        action()
      }}
    >
      {label}
    </button>
  )
  const here = row.kind === 'folder' ? parentOf(row.folder) : row.folder
  const goals = ['', ...folders].filter((f) => (count > 1 || f !== here) && !(row.kind === 'folder' && isInside(f, row.folder)))
  return (
    <div
      ref={panel} popover="auto" role="menu" className="menu-panel is-tall" aria-label={moving ? 'Move to' : `Actions for ${row.name}`}
      onToggle={(e) => {
        if (e.newState === 'closed') onClose()
      }}
      onKeyDown={(e) => {
        e.stopPropagation()
        const step = e.key === 'ArrowDown' ? 1 : e.key === 'ArrowUp' ? -1 : 0
        if (!step) return
        e.preventDefault()
        const items = [...panel.current!.querySelectorAll('button')]
        items.at((items.indexOf(document.activeElement as HTMLButtonElement) + step) % items.length)?.focus()
      }}
    >
      {moving ? (
        goals.length ? goals.map((f) => item(f || 'Top (no package)', () => onMove(f))) : <p className="hint">Make another folder first.</p>
      ) : (
        <>
          {row.kind === 'folder' && item('New file', () => onNew('file'))}
          {row.kind === 'folder' && item('New folder', () => onNew('folder'))}
          {count < 2 && item('Rename', onRename)}
          <button role="menuitem" aria-haspopup="menu" onClick={() => setMoving(true)}>{count > 1 ? `Move ${count} files to…` : 'Move to…'}</button>
          {item(count > 1 ? `Delete ${count} files` : 'Delete', onDelete, 'danger')}
        </>
      )}
    </div>
  )
}
