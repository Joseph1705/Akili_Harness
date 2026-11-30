/**
 * A company's "Santé": what the company set up itself and can fix itself — its WhatsApp link and its Gmail reading.
 * Models, background work and the database are ours: they are watched on the platform's side.
 */
import { useCallback, useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { ago, api } from '../api'
import { GmailIntake } from '../components/GmailIntake'
import { Shell } from '../components/Shell'
import { WhatsAppLink } from '../components/WhatsAppLink'
import { Icon } from '../icons'
import { Part } from './PlatformHealth'

type Level = 'ok' | 'warning' | 'error' | 'off'
interface Overview {
  checked_at: string
  whatsapp: { level: Level; status: string; phone: string | null; last_message_at: string | null; last_error: string | null }
  gmail: { level: Level; available: boolean; connected: boolean; can_read: boolean; enabled: boolean; query: string; checked_at: string | null; error: string | null; last_message_at: string | null }
}

export function Health() {
  const [h, setH] = useState<Overview | null>(null)
  const [failed, setFailed] = useState(false)
  const load = useCallback(() => api.get<Overview>('/api/health/overview').then(r => { setH(r); setFailed(false) }).catch(() => setFailed(true)), [])
  useEffect(() => { void load(); const t = window.setInterval(() => void load(), 15000); return () => window.clearInterval(t) }, [load])

  const levels = h ? [h.whatsapp.level, h.gmail.level] : []
  const worst: Level = levels.includes('error') ? 'error' : levels.includes('warning') ? 'warning' : levels.every(l => l === 'off') ? 'off' : 'ok'
  return (
    <Shell crumb="Tickets" title="Santé de vos connexions" actions={<button className="btn small" onClick={() => void load()}><Icon name="activity" size={14} /> Actualiser</button>}>
      <div className="page stack" style={{ gap: 16 }}>
        {failed && <div className="card card-pad"><span className="error-text">Le serveur ne répond pas. Vérifiez la connexion, puis actualisez.</span></div>}
        {!h ? <div className="card empty"><span className="spinner" /></div> : (<>
          <div className={`health-summary ${worst}`}>
            <span className={`health-dot ${worst} big`} aria-hidden="true" />
            <div className="grow">
              <b>{worst === 'ok' ? 'Vos connexions fonctionnent.' : worst === 'warning' ? 'Une connexion demande votre attention.' : worst === 'error' ? 'Une connexion est à réparer.' : 'Aucune connexion encore : reliez WhatsApp ou Gmail pour recevoir des tickets.'}</b>
              <div className="tiny muted">Les messages reçus ici arrivent dans la <Link to="/tickets">file des tickets</Link> · vérifié {ago(h.checked_at)}</div>
            </div>
          </div>
          <div className="health-grid">
            <WhatsAppLink />
            <Part title="Gmail" level={h.gmail.level}>
              {!h.gmail.available ? <span className="small muted">La lecture des e-mails n'est pas encore disponible sur ce serveur.</span>
                : !h.gmail.connected ? <span className="small muted">Google n'est pas connecté. <Link to="/parametres?onglet=connecteurs">Connecter Google</Link></span>
                  : <>
                    <dl className="kv small">
                      <dt>Lecture des e-mails</dt><dd>{h.gmail.enabled ? <>Active · <span className="mono">{h.gmail.query}</span></> : 'Arrêtée'}</dd>
                      <dt>Dernière lecture</dt><dd>{h.gmail.checked_at ? ago(h.gmail.checked_at) : '—'}</dd>
                      <dt>Dernier e-mail lu</dt><dd>{h.gmail.last_message_at ? ago(h.gmail.last_message_at) : '—'}</dd>
                    </dl>
                    {h.gmail.error && <span className="small error-text">{h.gmail.error}</span>}
                    <GmailIntake canRead={h.gmail.can_read} />
                  </>}
            </Part>
          </div>
        </>)}
      </div>
    </Shell>
  )
}
