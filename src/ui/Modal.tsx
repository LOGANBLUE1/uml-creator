import { useLayoutEffect, useRef, type ReactNode } from 'react'
import { Icon } from './Icon'

/** A window over the app. Escape or a click beside it closes it, and the focus goes back to where it was. */
export function Modal({ label, title, className = '', onClose, children }: {
  label: string; title?: string; className?: string; onClose: () => void; children: ReactNode
}) {
  const ref = useRef<HTMLDialogElement>(null)
  useLayoutEffect(() => {
    const from = document.activeElement as HTMLElement | null
    const dialog = ref.current!
    dialog.showModal()
    return () => {
      dialog.close()
      if (from?.isConnected) from.focus({ preventScroll: true })
    }
  }, [])
  return (
    <dialog
      ref={ref} aria-label={label} className={className} onCancel={(e) => { e.preventDefault(); onClose() }} onKeyDown={(e) => e.stopPropagation()}
      onPointerDown={(e) => {
        if (e.target !== ref.current) return
        const box = ref.current.getBoundingClientRect()
        if (e.clientX < box.left || e.clientX > box.right || e.clientY < box.top || e.clientY > box.bottom) onClose()
      }}
    >
      {title && (
        <div className="modal-head">
          <h2>{title}</h2>
          <button className="icon-button" aria-label="Close" title="Close (Escape)" onClick={onClose}><Icon name="close" /></button>
        </div>
      )}
      {children}
    </dialog>
  )
}
