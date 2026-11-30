/** Reading e-mails for tickets (Gmail): switch, filter, last check. */
import { useCallback, useEffect, useState } from 'react'
import { ago, api, ApiError } from '../api'
import { can, useSession } from '../state'

export interface Intake { gmail_enabled: boolean; gmail_query: string; gmail_since: string | null; gmail_checked_at: string | null; gmail_error: string | null }

export function GmailIntake({ canRead }: { canRead: boolean }) {
  const { me, toast } = useSession()
  const admin = can.configure(me?.org?.role)
  const [intake, setIntake] = useState<Intake | null>(null)
  const [query, setQuery] = useState('')
  const [busy, setBusy] = useState(false)
  const load = useCallback(() => api.get<{ intake: Intake }>('/api/connectors/gmail/intake').then(r => { setIntake(r.intake); setQuery(r.intake.gmail_query) }), [])
  useEffect(() => { void load() }, [load])
  if (!intake) return null

  const run = async (fn: () => Promise<void>) => {
    setBusy(true)
    try { await fn() } catch (err) { toast(err instanceof ApiError ? err.message : 'Erreur.', 'err') } finally { setBusy(false) }
  }
  const save = (enabled: boolean) => run(async () => {
    const r = await api.put<{ intake: Intake }>('/api/connectors/gmail/intake', { enabled, query: query.trim() || 'in:inbox' })
    setIntake(r.intake)
    toast(enabled ? 'Lecture des e-mails activée : les nouveaux e-mails seront lus toutes les 2 minutes.' : 'Lecture des e-mails arrêtée.')
  })
  const check = () => run(async () => {
    const r = await api.post<{ added: number; intake: Intake }>('/api/connectors/gmail/intake/check', {})
    setIntake(r.intake)
    toast(r.intake.gmail_error ? r.intake.gmail_error : r.added ? `${r.added} nouvel e-mail${r.added > 1 ? 's' : ''} lu${r.added > 1 ? 's' : ''}.` : 'Aucun nouvel e-mail.', r.intake.gmail_error ? 'err' : undefined)
  })

  return (
    <div className="stack" style={{ gap: 8, borderTop: '1px solid var(--line)', paddingTop: 12 }}>
      <div className="spread">
        <b className="small">Lire les e-mails pour en tirer des tickets</b>
        <span className={`badge ${intake.gmail_enabled ? (intake.gmail_error ? 'reject' : 'green') : 'neutral'}`}>{intake.gmail_enabled ? (intake.gmail_error ? 'À corriger' : 'Active') : 'Arrêtée'}</span>
      </div>
      {!canRead && <span className="small muted">Reconnectez Google en cochant « Lire les e-mails » pour utiliser cette fonction.</span>}
      <span className="small muted">
        Les nouveaux e-mails qui correspondent au filtre sont lus toutes les 2 minutes, à partir de l'activation (jamais l'historique).
        Seul le texte est lu, pas les pièces jointes. Rien n'est envoyé, déplacé ni marqué comme lu.
      </span>
      <div className="field">
        <label htmlFor="gmail-query">Filtre Gmail</label>
        <input id="gmail-query" className="input mono" disabled={!admin} value={query} onChange={e => setQuery(e.target.value)} placeholder="label:tickets" maxLength={200} />
        <span className="hint">Comme dans la recherche de Gmail. Exemples : <span className="mono">label:tickets</span> · <span className="mono">from:pesee@client.cd</span> · <span className="mono">subject:ticket</span></span>
      </div>
      {intake.gmail_error && <span className="small error-text">{intake.gmail_error}</span>}
      {intake.gmail_checked_at && <span className="tiny muted">Dernière lecture {ago(intake.gmail_checked_at)}</span>}
      <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
        {admin && !intake.gmail_enabled && <button className="btn primary" disabled={busy || !canRead} onClick={() => save(true)}>Activer la lecture</button>}
        {admin && intake.gmail_enabled && query.trim() !== intake.gmail_query && <button className="btn primary" disabled={busy} onClick={() => save(true)}>Enregistrer le filtre</button>}
        {intake.gmail_enabled && can.operate(me?.org?.role) && <button className="btn" disabled={busy} onClick={check}>Lire maintenant</button>}
        {admin && intake.gmail_enabled && <button className="btn danger" disabled={busy} onClick={() => save(false)}>Arrêter</button>}
      </div>
    </div>
  )
}
