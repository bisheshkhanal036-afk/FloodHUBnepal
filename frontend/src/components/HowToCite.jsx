// How to cite Khola. The first DOI always leads to the newest version on Zenodo.
import { useState } from 'react'

const DOI_URL = 'https://doi.org/10.5281/zenodo.25592972'
const VERSION_DOI_URL = 'https://doi.org/10.5281/zenodo.25592973'
const [BEFORE, TITLE, AFTER] = [
  'Khanal, B., Roka, A., & Thapa, A. (2026). ',
  'Khola: flood susceptibility mapping for Nepal in the browser',
  ' [Computer software]. Zenodo. ',
]

export default function HowToCite() {
  const [message, setMessage] = useState('')

  async function copy() {
    try {
      await navigator.clipboard.writeText(BEFORE + TITLE + AFTER + DOI_URL)
      setMessage('Copied')
    } catch {
      setMessage('Could not copy. Select the text instead.')
    }
  }

  return (
    <section className="cite" aria-labelledby="cite-heading">
      <h3 id="cite-heading">How to cite Khola</h3>
      <p className="cite__text">
        {BEFORE}<em>{TITLE}</em>{AFTER}
        <a href={DOI_URL} target="_blank" rel="noreferrer">{DOI_URL}</a>
      </p>
      <p className="cite__more">
        <button type="button" className="link-button" onClick={copy}>Copy citation</button>
        <span role="status">{message}</span>
        <span>
          For version 1.0.0 exactly, use{' '}
          <a href={VERSION_DOI_URL} target="_blank" rel="noreferrer">10.5281/zenodo.25592973</a>.
        </span>
      </p>
    </section>
  )
}
