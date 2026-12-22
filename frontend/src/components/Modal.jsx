import { useEffect } from 'react'

/** Dialog shell: closes on Escape, on a click outside, or with the × button. */
export default function Modal({ title, label, onClose, wide = false, bodyClassName = '', bodyRef, children }) {
  useEffect(() => {
    const onKeyDown = (e) => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [onClose])

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div
        className={wide ? 'modal modal--wide' : 'modal'}
        role="dialog"
        aria-modal="true"
        aria-label={label}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="modal__header">
          <h2 className="modal__title">{title}</h2>
          <button type="button" className="modal__close" onClick={onClose} aria-label="Close">
            ×
          </button>
        </div>
        <div className={`modal__body${bodyClassName}`} ref={bodyRef}>
          {children}
        </div>
      </div>
    </div>
  )
}
