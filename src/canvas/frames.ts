/** Package frames. They are worked out from where the blocks are, so they never have a position of their own. */
import type { UmlClass } from '../model/types'
import type { Rect } from './router'

export const FRAME_PAD = 20
export const FRAME_TAB = 24
const CHAR = 7.3
const TAB_PAD = 10

export interface Frame {
  /** The full package name. */
  name: string
  /** What the tab says: the part after the frame around it. */
  label: string
  tab: number
  rect: Rect
  /** Every block in it, also in the frames inside it. */
  ids: string[]
}

export const packagesOf = (classes: readonly UmlClass[]) => new Set(classes.map((c) => c.packageName))

/** Until the user chooses, frames show when there is something to tell apart. */
export const showsFrames = (choice: boolean | null, classes: readonly UmlClass[]) => choice ?? packagesOf(classes).size > 1

/** The closest package around `name` that has classes too. */
export function outerPackage(name: string, packages: ReadonlySet<string>): string {
  for (let at = name.lastIndexOf('.'); at > 0; at = name.lastIndexOf('.', at - 1)) {
    const outer = name.slice(0, at)
    if (packages.has(outer)) return outer
  }
  return ''
}

/** Every frame, with outer ones before the ones inside them. */
export function framesOf(classes: readonly UmlClass[], rects: ReadonlyMap<string, Rect>): Frame[] {
  const packages = packagesOf(classes)
  packages.delete('')
  const boxes = new Map<string, { x1: number; y1: number; x2: number; y2: number; ids: string[] }>()
  const include = (name: string, r: Rect, ids: string[]) => {
    const box = boxes.get(name) ?? { x1: Infinity, y1: Infinity, x2: -Infinity, y2: -Infinity, ids: [] }
    box.x1 = Math.min(box.x1, r.x)
    box.y1 = Math.min(box.y1, r.y)
    box.x2 = Math.max(box.x2, r.x + r.width)
    box.y2 = Math.max(box.y2, r.y + r.height)
    box.ids.push(...ids)
    boxes.set(name, box)
  }
  for (const c of classes) {
    const r = rects.get(c.id)
    if (c.packageName && r) include(c.packageName, r, [c.id])
  }
  const frames: Frame[] = []
  // A longer name can't be around a shorter one, so the inner frames are ready first.
  for (const name of [...packages].sort((a, b) => b.length - a.length)) {
    const box = boxes.get(name)
    if (!box) continue
    const rect = {
      x: box.x1 - FRAME_PAD, y: box.y1 - FRAME_PAD - FRAME_TAB,
      width: box.x2 - box.x1 + FRAME_PAD * 2, height: box.y2 - box.y1 + FRAME_PAD * 2 + FRAME_TAB,
    }
    const outer = outerPackage(name, packages)
    if (outer) include(outer, rect, box.ids)
    const full = outer ? name.slice(outer.length + 1) : name
    const room = Math.max(3, Math.floor((rect.width - TAB_PAD * 2) / CHAR))
    const label = full.length > room ? `${full.slice(0, room - 1)}…` : full
    frames.push({ name, label, tab: Math.min(rect.width, Math.ceil(label.length * CHAR) + TAB_PAD * 2), rect, ids: box.ids })
  }
  return frames.reverse()
}
