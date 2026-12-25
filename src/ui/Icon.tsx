const PATHS = {
  plus: 'M8 3v10M3 8h10',
  close: 'M4.5 4.5l7 7M11.5 4.5l-7 7',
  undo: 'M6 3.5L3 6.5l3 3M3 6.5h6.5a3.5 3.5 0 010 7H7',
  redo: 'M10 3.5l3 3-3 3M13 6.5H6.5a3.5 3.5 0 000 7H9',
  code: 'M5.5 4.5L2 8l3.5 3.5M10.5 4.5L14 8l-3.5 3.5',
  trash: 'M3 4.5h10M6 4.5V3h4v1.5M4.5 4.5l.5 8.5h6l.5-8.5',
  chevron: 'M4.5 6.5L8 10l3.5-3.5',
  sun: 'M8 5.2a2.8 2.8 0 100 5.6 2.8 2.8 0 000-5.6M8 1.5v1.6M8 12.9v1.6M1.5 8h1.6M12.9 8h1.6M3.4 3.4l1.1 1.1M11.5 11.5l1.1 1.1M3.4 12.6l1.1-1.1M11.5 4.5l1.1-1.1',
  moon: 'M13 9.6A5.5 5.5 0 116.4 3a4.4 4.4 0 006.6 6.6z',
  layout: 'M6 2.5h4v3H6zM2 10.5h4v3H2zM10 10.5h4v3h-4zM8 5.5V8M4 10.5V8h8v2.5',
  fit: 'M2.5 6V2.5H6M10 2.5h3.5V6M13.5 10v3.5H10M6 13.5H2.5V10',
  grid: 'M2.5 2.5h11v11h-11zM2.5 6.2h11M2.5 9.8h11M6.2 2.5v11M9.8 2.5v11',
  swap: 'M3 5.5h9M9.5 3L12 5.5 9.5 8M13 10.5H4M6.5 8L4 10.5 6.5 13',
  play: 'M5 3.2v9.6L12.5 8z',
  stop: 'M4.5 4.5h7v7h-7z',
  sidebar: 'M2.5 3h11v10h-11zM6.5 3v10',
  folder: 'M2 4.2h4.2l1.4 1.6H14v6.9H2z',
  folderPlus: 'M2 4.2h4.2l1.4 1.6H14v6.9H2zM8 7.4v3.6M6.2 9.2h3.6',
  file: 'M4 2.5h5l3 3v8H4zM9 2.5v3h3',
  filePlus: 'M4 2.5h5l3 3v8H4zM8 6.8v4M6 8.8h4',
  more: 'M3.5 8h.01M8 8h.01M12.5 8h.01',
  up: 'M4.5 9.5L8 6l3.5 3.5',
  check: 'M3.5 8.5l3 3 6-7',
  search: 'M7 2.8a4.2 4.2 0 100 8.4 4.2 4.2 0 000-8.4M10.2 10.2l3.3 3.3',
  help: 'M6 6.2a2 2 0 113 1.7c-.7.4-1 .8-1 1.6M8 12.2v.1',
  minus: 'M3 8h10',
  copy: 'M5.5 5.5h8v8h-8zM10.5 5.5v-3h-8v8h3',
  alignLeft: 'M2.5 2v12M5 4.5h8M5 9.5h5v2H5z',
  alignTop: 'M2 2.5h12M4.5 5v8M9.5 5v5h2V5z',
  spreadX: 'M2.5 2v12M13.5 2v12M6.5 5h3v6h-3z',
  spreadY: 'M2 2.5h12M2 13.5h12M5 6.5h6v3H5z',
  warning: 'M8 2.5l6 11H2zM8 6.5v3.2M8 11.6v.2',
} as const

export function Icon({ name }: { name: keyof typeof PATHS }) {
  return (
    <svg className="icon" viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
      <path d={PATHS[name]} fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  )
}
