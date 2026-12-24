// How to tell the team about a mistake: e-mail (no account needed), if addresses are
// configured, or an issue on GitHub.
import { TEAM_CREDITS } from '../config/attribution'

export const ISSUES_URL = 'https://github.com/bisheshkhanal036-afk/FloodHUBnepal/issues/new'

const TEXT = {
  en: { ask: 'Found a mistake or unclear wording?', email: 'Email the team', issue: 'Report it on GitHub' },
  ne: { ask: 'कुनै गल्ती वा नबुझिने शब्द भेट्नुभयो?', email: 'टोलीलाई इमेल गर्नुहोस्', issue: 'GitHub मा जानकारी दिनुहोस्' },
}

export default function Feedback({ lang = 'en' }) {
  const t = TEXT[lang]
  const emails = TEAM_CREDITS.map((person) => person.email).filter(Boolean)
  return (
    <p className="feedback">
      {t.ask}{' '}
      {emails.length > 0 && (
        <>
          <a href={`mailto:${emails.join(',')}?subject=${encodeURIComponent('Khola: feedback')}`}>{t.email}</a>
          {' · '}
        </>
      )}
      <a href={ISSUES_URL} target="_blank" rel="noreferrer">{t.issue}</a>
    </p>
  )
}
