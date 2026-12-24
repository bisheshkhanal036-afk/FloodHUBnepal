// Always-visible way to reach the team. The window also lists the addresses, because an
// e-mail link does nothing on a computer without a mail app.
import { useState } from 'react'
import { createPortal } from 'react-dom'
import { TEAM_CREDITS } from '../config/attribution'
import Feedback from './Feedback'
import Modal from './Modal'

const TEXT = {
  en: { open: 'Contact', title: 'Contact the team', copy: 'Copy addresses', copied: 'Copied', failed: 'Could not copy. Select the text instead.' },
  ne: { open: 'सम्पर्क', title: 'टोलीलाई सम्पर्क गर्नुहोस्', copy: 'इमेल ठेगाना कपी गर्नुहोस्', copied: 'कपी भयो', failed: 'कपी गर्न सकिएन। ठेगाना आफैँ छान्नुहोस्।' },
}

/** iconOnly: 'always', or 'phone' to drop the word on small screens only. */
export default function ContactButton({ lang = 'en', className = '', iconOnly }) {
  const t = TEXT[lang]
  const [open, setOpen] = useState(false)
  const [message, setMessage] = useState('')
  const people = TEAM_CREDITS.filter((person) => person.email)

  async function copy() {
    try {
      await navigator.clipboard.writeText(people.map((person) => person.email).join(', '))
      setMessage(t.copied)
    } catch {
      setMessage(t.failed)
    }
  }

  return (
    <>
      <button
        type="button"
        className={`contact-button ${className}`}
        onClick={() => { setMessage(''); setOpen(true) }}
        title={t.title}
        aria-label={t.title}
        aria-haspopup="dialog"
      >
        <span aria-hidden="true">✉</span>
        {iconOnly !== 'always' && (
          <span className={iconOnly === 'phone' ? 'contact-button__label' : undefined}>{t.open}</span>
        )}
      </button>
      {open && createPortal(
        <Modal title={t.title} label={t.title} onClose={() => setOpen(false)}>
          <div className="contact" lang={lang}>
            <Feedback lang={lang} />
            {people.length > 0 && (
              <>
                <ul>
                  {people.map((person) => (
                    <li key={person.email}>
                      {person.name}<br />
                      <a href={`mailto:${person.email}`}>{person.email}</a>
                    </li>
                  ))}
                </ul>
                <p>
                  <button type="button" className="link-button" onClick={copy}>{t.copy}</button>{' '}
                  <span role="status">{message}</span>
                </p>
              </>
            )}
          </div>
        </Modal>,
        document.body,
      )}
    </>
  )
}
