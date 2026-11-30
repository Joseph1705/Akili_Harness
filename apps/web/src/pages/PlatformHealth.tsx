/** Operator console › Santé de la plateforme: what depends on us (models, background work, database), totals only. */
import { useCallback, useEffect, useState, type ReactNode } from 'react'
import { ago, api } from '../api'

type Level = 'ok' | 'warning' | 'error' | 'off'
interface Provider { id: string; label: string; configured: boolean; level: Level; models: { light: string; heavy: string } | null; external: boolean | null; calls_24h: number; errors_24h: number; last_at: string | null; last_error: string | null }
interface Overview {
  checked_at: string
  database: { level: Level; ms: number | null }
  ai: { level: Level; providers: Provider[] }
  jobs: { level: Level; pending: number; failed_24h: number; oldest_pending_at: string | null; worker_seen_at: string | null }
  connectors: { whatsapp: { connected: number; pending: number; error: number }; gmail: { enabled: number; error: number } }
  organizations: number
}

export const LEVEL: Record<Level, [string, string]> = { ok: ['Fonctionne', 'green'], warning: ['À surveiller', 'alert'], error: ['En panne', 'reject'], off: ['Non activé', 'neutral'] }

export function Light({ level }: { level: Level }) {
  const [label, tone] = LEVEL[level]
  return <span className={`badge ${tone}`}><span className={`health-dot ${level}`} aria-hidden="true" />{label}</span>
}

export function Part({ title, level, children, action }: { title: string; level: Level; children: ReactNode; action?: ReactNode }) {
  return (
    <div className={`card card-pad stack health-part ${level}`} style={{ gap: 10 }}>
      <div className="spread"><b>{title}</b><Light level={level} /></div>
      {children}
      {action}
    </div>
  )
}

export function PlatformHealth() {
  const [h, setH] = useState<Overview | null>(null)
  const [failed, setFailed] = useState(false)
  const load = useCallback(() => api.get<Overview>('/api/platform/health').then(r => { setH(r); setFailed(false) }).catch(() => setFailed(true)), [])
  useEffect(() => { void load(); const t = window.setInterval(() => void load(), 15000); return () => window.clearInterval(t) }, [load])
  if (failed && !h) return <div className="card card-pad"><span className="error-text">Le serveur ne répond pas.</span></div>
  if (!h) return <div className="card empty"><span className="spinner" /></div>
  const parts = [h.ai.level, h.jobs.level, h.database.level]
  const worst: Level = parts.includes('error') ? 'error' : parts.includes('warning') ? 'warning' : 'ok'
  const wa = h.connectors.whatsapp
  return (
    <div className="stack" style={{ gap: 14 }}>
      <div className={`health-summary ${worst}`}>
        <span className={`health-dot ${worst} big`} aria-hidden="true" />
        <div className="grow">
          <b>{worst === 'ok' ? 'La plateforme fonctionne.' : worst === 'warning' ? 'Un point de notre côté demande votre attention.' : 'Une partie de la plateforme est en panne.'}</b>
          <div className="tiny muted">Ce qui dépend de nous. Les clients voient seulement leur WhatsApp et leur Gmail · vérifié {ago(h.checked_at)}</div>
        </div>
        <button className="btn small" onClick={() => void load()}>Actualiser</button>
      </div>
      <div className="health-grid">
        <div className="stack" style={{ gap: 14 }}>
          <Part title="Intelligence artificielle" level={h.ai.level}>
            {h.ai.providers.every(p => !p.configured) && <span className="small muted">Aucun fournisseur réglé : les messages et documents sont lus sans IA. Réglez une clé dans « Clés API et services ».</span>}
            <table className="table health-table">
              <thead><tr><th>Fournisseur</th><th>Modèles</th><th className="right">Appels 24 h</th><th /></tr></thead>
              <tbody>{h.ai.providers.map(p => (
                <tr key={p.id}>
                  <td><b>{p.label}</b>{p.configured && <div className="tiny muted">{p.external ? 'externe' : 'chez nous'}{p.last_at ? ` · dernier appel ${ago(p.last_at)}` : ''}</div>}</td>
                  <td className="tiny mono">{p.models ? (p.models.light === p.models.heavy ? p.models.heavy : `${p.models.light} / ${p.models.heavy}`) : <span className="muted">non configuré</span>}</td>
                  <td className="right mono small">{p.calls_24h}{p.errors_24h ? <span className="error-text"> ({p.errors_24h} en échec)</span> : ''}</td>
                  <td className="right">{p.configured ? <Light level={p.level} /> : <span className="badge neutral">—</span>}</td>
                </tr>
              ))}</tbody>
            </table>
            {h.ai.providers.filter(p => p.last_error && p.errors_24h).map(p => <span key={p.id} className="tiny error-text">{p.label} : {p.last_error}</span>)}
          </Part>
          <Part title="Liaisons des entreprises" level={wa.error || h.connectors.gmail.error ? 'warning' : 'ok'}>
            <div className="health-numbers">
              <div><span className="big">{h.organizations}</span><span className="tiny muted">entreprises</span></div>
              <div><span className="big">{wa.connected}</span><span className="tiny muted">WhatsApp reliés</span></div>
              <div><span className="big">{wa.error}</span><span className="tiny muted">WhatsApp en erreur</span></div>
              <div><span className="big">{h.connectors.gmail.enabled}</span><span className="tiny muted">lectures Gmail{h.connectors.gmail.error ? ` · ${h.connectors.gmail.error} en erreur` : ''}</span></div>
            </div>
            <span className="tiny muted">Totaux seulement : chaque entreprise voit et répare ses propres liaisons dans son écran Santé.</span>
          </Part>
        </div>
        <div className="stack" style={{ gap: 14 }}>
          <Part title="Travaux en arrière-plan" level={h.jobs.level}>
            <dl className="kv small">
              <dt>En attente</dt><dd>{h.jobs.pending}{h.jobs.oldest_pending_at ? ` · le plus ancien ${ago(h.jobs.oldest_pending_at)}` : ''}</dd>
              <dt>Échecs (24 h)</dt><dd>{h.jobs.failed_24h}</dd>
              <dt>Dernier passage</dt><dd>{h.jobs.worker_seen_at ? ago(h.jobs.worker_seen_at) : '—'}</dd>
            </dl>
          </Part>
          <Part title="Base de données" level={h.database.level}>
            <span className="small muted">{h.database.ms !== null ? `Répond en ${h.database.ms} ms.` : 'Ne répond pas.'}</span>
          </Part>
        </div>
      </div>
    </div>
  )
}
