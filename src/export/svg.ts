import type { Position, Relation, UmlClass } from '../model/types'
import { blockOf, FONT, NAME_SIZE, PAD_X, PAD_Y, ROW, STEREO_SIZE, TEXT_SIZE, type Row } from '../canvas/block'
import { FRAME_TAB, framesOf } from '../canvas/frames'
import { draw } from '../canvas/notation'
import { routeRelations, type Rect } from '../canvas/router'
import { PALETTE, type ThemeName } from '../ui/palette'

/** `none` is transparent, and `white` is meant for paper and documents. */
export type ImageBackground = 'theme' | 'white' | 'none'

const escape = (s: string) =>
  s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '')

/** The whole diagram as plain SVG shapes and text, so any viewer or editor can open it. */
export function diagramSvg(
  classes: readonly UmlClass[],
  relations: readonly Relation[],
  layout: Readonly<Record<string, Position>>,
  theme: ThemeName,
  background: ImageBackground = 'theme',
  frames = false,
): { svg: string; width: number; height: number } {
  // Dark ink on a white page. Hollow symbols are filled, so that lines don't show through them.
  const colors = background === 'white' ? { ...PALETTE.light, canvas: '#ffffff' } : background === 'none' ? { ...PALETTE[theme], canvas: PALETTE[theme].block } : PALETTE[theme]
  const halo = background === 'none' ? '' : ` stroke="${colors.canvas}" stroke-width="4" paint-order="stroke"`
  const rects = new Map<string, Rect>()
  for (const c of classes) {
    const { width, height } = blockOf(c)
    rects.set(c.id, { ...(layout[c.id] ?? { x: 0, y: 0 }), width, height })
  }
  const routes = routeRelations(relations, rects)

  let [x1, y1, x2, y2] = [Infinity, Infinity, -Infinity, -Infinity]
  const include = (x: number, y: number) => {
    x1 = Math.min(x1, x)
    y1 = Math.min(y1, y)
    x2 = Math.max(x2, x)
    y2 = Math.max(y2, y)
  }
  for (const r of rects.values()) {
    include(r.x, r.y)
    include(r.x + r.width, r.y + r.height)
  }
  const out: string[] = []

  for (const { rect: r, label, tab } of frames ? framesOf(classes, rects) : []) {
    include(r.x, r.y)
    include(r.x + r.width, r.y + r.height)
    out.push(
      `<g fill="${colors.muted}"><path d="M ${r.x} ${r.y + FRAME_TAB} v ${-FRAME_TAB} h ${tab} v ${FRAME_TAB} h ${r.width - tab} v ${r.height - FRAME_TAB} h ${-r.width} Z M ${r.x} ${r.y + FRAME_TAB} h ${tab}"` +
        ` fill-opacity="0.07" stroke="${colors.muted}" stroke-opacity="0.6"/>` +
        `<text x="${r.x + 10}" y="${r.y + 16}" font-size="${TEXT_SIZE}" font-weight="600">${escape(label)}</text></g>`,
    )
  }

  for (const relation of relations) {
    const route = routes.get(relation.id)
    if (!route) continue
    route.points.forEach((p) => include(p.x, p.y))
    const d = draw(relation, route)
    const fill = { none: 'none', hollow: colors.canvas, solid: colors.line }[d.symbol.fill]
    out.push(
      `<g stroke="${colors.line}" stroke-width="1.4" stroke-linejoin="round" stroke-linecap="round" fill="none">` +
        `<path d="${d.line}"${d.dashed ? ' stroke-dasharray="6 5"' : ''}/><path d="${d.symbol.d}" fill="${fill}"/></g>`,
    )
    for (const l of d.labels) {
      const width = l.text.length * 7
      include(l.anchor === 'start' ? l.x + width : l.x - width, l.y)
      out.push(
        `<text x="${l.x}" y="${l.y}" font-size="11.5" text-anchor="${l.anchor}" fill="${colors.muted}"${halo}>${escape(l.text)}</text>`,
      )
    }
  }

  for (const c of classes) {
    const b = blockOf(c)
    const { x, y } = rects.get(c.id)!
    const middle = x + b.width / 2
    const parts = [
      `<rect x="${x}" y="${y}" width="${b.width}" height="${b.height}" rx="3" fill="${colors.block}" stroke="${colors.border}" stroke-width="1.2"/>`,
    ]
    let nameY = y + PAD_Y + 15
    if (b.stereotype) {
      parts.push(`<text x="${middle}" y="${y + PAD_Y + 11}" font-size="${STEREO_SIZE}" text-anchor="middle" fill="${colors.muted}">${b.stereotype}</text>`)
      nameY += 16
    }
    parts.push(
      `<text x="${middle}" y="${nameY}" font-size="${NAME_SIZE}" font-weight="700" text-anchor="middle"` +
        `${b.italicTitle ? ' font-style="italic"' : ''} fill="${colors.ink}">${escape(b.title)}</text>`,
    )
    const rows = (list: Row[], top: number) => {
      parts.push(`<path d="M ${x} ${top} h ${b.width}" stroke="${colors.border}" stroke-width="1.2"/>`)
      list.forEach((r, i) => {
        parts.push(
          `<text x="${x + PAD_X}" y="${top + PAD_Y + i * ROW + 14}" font-size="${TEXT_SIZE}" fill="${colors.ink}"` +
            `${r.isStatic ? ' text-decoration="underline"' : ''}${r.isAbstract ? ' font-style="italic"' : ''}>${escape(r.text)}</text>`,
        )
      })
    }
    if (b.shows.fields) rows(b.fields, y + b.headerHeight)
    if (b.shows.methods) rows(b.methods, y + b.headerHeight + b.fieldsHeight)
    out.push(`<g>${parts.join('')}</g>`)
  }

  if (x1 === Infinity) [x1, y1, x2, y2] = [0, 0, 200, 100]
  const pad = 32
  const [width, height] = [Math.ceil(x2 - x1 + pad * 2), Math.ceil(y2 - y1 + pad * 2)]
  const [left, top] = [Math.floor(x1 - pad), Math.floor(y1 - pad)]
  return {
    width,
    height,
    svg:
      `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="${left} ${top} ${width} ${height}" ` +
      `font-family="${escape(FONT)}">${background === 'none' ? '' : `<rect x="${left}" y="${top}" width="${width}" height="${height}" fill="${colors.canvas}"/>`}${out.join('')}</svg>`,
  }
}
