/** Comptabilité: the firm's dossiers, the entries proposed by the agent, human validation, books, dashboard, exports. */
import { useCallback, useEffect, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { api, ApiError, download } from '../api'
import { AssetsView, ControlsView, JournalTable, LedgerView, StatementsView, StocksView, Tabs, TrialBalance, VatView, amt, PayrollView, STATUS, type JEntry } from '../components/Accounting'
import { Shell } from '../components/Shell'
import { useSession } from '../state'

interface Dossier { id: string; name: string; currency: string; proposed: number; pending: number; validated: number; last_batch_at: string | null }
interface Entry extends JEntry { id: string; op_ref: string; confidence: number | null; reversal_of: string | null; reject_reason: string | null }

const canValidate = (r?: string) => r === 'owner' || r === 'admin' || r === 'accountant'
const canCorrect = (r?: string) => r === 'owner' || r === 'admin' || r === 'operator' || r === 'accountant'

export function Accounting() {
  const { me } = useSession()
  const [params, setParams] = useSearchParams()
  const [dossiers, setDossiers] = useState<Dossier[] | null>(null)
  const selected = params.get('dossier') ?? dossiers?.[0]?.id ?? null
  const reloadDossiers = useCallback(() => api.get<{ dossiers: Dossier[] }>('/api/accounting/dossiers').then(r => setDossiers(r.dossiers)), [])
  useEffect(() => { void reloadDossiers() }, [reloadDossiers])
  const dossier = dossiers?.find(d => d.id === selected)

  return (
    <Shell crumb="Comptabilité" title="Comptabilité OHADA">
      <div className="page" style={{ maxWidth: 1280 }}>
        {dossiers === null ? <span className="spinner" /> : dossiers.length === 0 ? (
          <div className="card card-pad stack">
            <h2 style={{ fontSize: 18 }}>Aucun dossier pour l’instant</h2>
            <p className="small muted" style={{ margin: 0 }}>Créez un agent « Comptabilité OHADA » (Packs d’agents), ouvrez une session avec lui et collez un dossier comptable ou une opération. Les écritures proposées apparaîtront ici pour validation.</p>
          </div>
        ) : (<>
          <div className="row" style={{ marginBottom: 16, flexWrap: 'wrap' }}>
            <label className="small muted" htmlFor="dossier">Dossier</label>
            <select id="dossier" className="input" style={{ maxWidth: 420 }} value={selected ?? ''} onChange={e => setParams({ dossier: e.target.value })}>
              {dossiers.map(d => <option key={d.id} value={d.id}>{d.name} — {d.proposed} à valider{d.pending ? `, ${d.pending} en attente` : ''}</option>)}
            </select>
            {dossier && <span className="small muted">Devise de tenue : {dossier.currency} · {dossier.validated} écriture(s) validée(s)</span>}
          </div>
          {selected && <DossierView key={selected} id={selected} role={me?.org?.role} onChange={reloadDossiers} />}
        </>)}
      </div>
    </Shell>
  )
}

function DossierView({ id, role, onChange }: { id: string; role?: string; onChange: () => void }) {
  return (
    <Tabs tabs={['Tableau de bord', 'Écritures à valider', 'Livres', 'Exports']}>
      {tab => tab === 'Tableau de bord' ? <Dashboard id={id} /> : tab === 'Écritures à valider' ? <Entries id={id} role={role} onChange={onChange} /> : tab === 'Livres' ? <Books id={id} /> : <Exports id={id} />}
    </Tabs>
  )
}

function Dashboard({ id }: { id: string }) {
  const [d, setD] = useState<any>(null)
  useEffect(() => { api.get(`/api/accounting/dossiers/${id}/dashboard`).then(setD) }, [id])
  if (!d) return <span className="spinner" />
  const f = d.financial, p = d.production, c = d.control
  const card = (label: string, value: string, note?: string) => <div className="acc-kpi" key={label}><span className="tiny muted">{label}</span><b className="mono">{value}</b>{note && <span className="tiny muted">{note}</span>}</div>
  return (
    <div className="stack">
      <div className="eyebrow">Vue financière ({d.currency}) — écritures proposées et validées</div>
      <div className="acc-kpis">
        {card("Chiffre d'affaires", amt(f.revenue))}{card('Charges', amt(f.charges))}{card('Résultat', amt(f.result), 'avant impôt')}{card('Trésorerie', amt(f.cash))}
        {card('Créances clients', amt(f.receivables))}{card('Dettes fournisseurs', amt(f.payables))}{card('TVA collectée', amt(f.vatCollected))}{card('TVA déductible', amt(f.vatDeductible), f.vatNet < 0 ? `crédit ${amt(-f.vatNet)}` : `due ${amt(f.vatNet)}`)}
      </div>
      <div className="eyebrow">Production comptable</div>
      <div className="acc-kpis">
        {card('Lots traités', String(p.batches))}{card('Opérations analysées', String(p.processed))}{card('Écritures proposées', String(p.proposed))}{card('Écritures validées', String(p.validated))}
        {card('Écritures en attente', String(p.pending))}{card('Opérations avec anomalies', String(p.withAnomalies))}
      </div>
      <div className="eyebrow">Contrôle</div>
      <div className="acc-kpis">
        {card('Équilibre général', c.balanced ? 'Oui' : 'NON')}{card("Compte d'attente 471", amt(c.suspense))}{card('Factures potentiellement dupliquées', String(c.duplicates))}
        {card('Opérations sans justificatif', String(c.withoutPiece))}{card('Anomalies fiscales', String(c.tax))}{card('Soldes anormaux', String(c.abnormalBalances))}
      </div>
      <ControlsView controls={d.controls} />
    </div>
  )
}

function Entries({ id, role, onChange }: { id: string; role?: string; onChange: () => void }) {
  const { toast } = useSession()
  const [entries, setEntries] = useState<Entry[] | null>(null)
  const [filter, setFilter] = useState('proposed')
  const [picked, setPicked] = useState<Set<string>>(new Set())
  const [editing, setEditing] = useState<Entry | null>(null)
  const load = useCallback(() => api.get<{ entries: Entry[] }>(`/api/accounting/dossiers/${id}/entries`).then(r => setEntries(r.entries.map(e => ({ ...e, opRef: e.op_ref })))), [id])
  useEffect(() => { void load() }, [load])
  const act = async (fn: () => Promise<unknown>, ok: string) => {
    try { await fn(); toast(ok); await load(); onChange() } catch (err) { toast(err instanceof ApiError ? err.message : 'Erreur.', 'err') }
  }
  if (!entries) return <span className="spinner" />
  const shown = entries.filter(e => filter === 'all' || e.status === filter)
  const counts = Object.fromEntries(Object.keys(STATUS).map(s => [s, entries.filter(e => e.status === s).length]))
  const selectable = shown.filter(e => e.status === 'proposed')
  return (
    <div className="stack">
      <div className="filters">
        {[...Object.entries(STATUS).map(([k, [l]]) => [k, `${l}s (${counts[k]})`]), ['all', `Toutes (${entries.length})`]].map(([k, l]) => (
          <button key={k} className={`btn small${filter === k ? ' primary' : ''}`} onClick={() => { setFilter(k!); setPicked(new Set()) }}>{l}</button>
        ))}
        {canValidate(role) && filter === 'proposed' && selectable.length > 0 && (<>
          <button className="btn small" onClick={() => setPicked(picked.size === selectable.length ? new Set() : new Set(selectable.map(e => e.id)))}>{picked.size === selectable.length ? 'Tout désélectionner' : 'Tout sélectionner'}</button>
          <button className="btn small primary" disabled={!picked.size} onClick={() => act(() => api.post('/api/accounting/entries/validate', { ids: [...picked] }).then(r => { setPicked(new Set()); return r }), `${picked.size} écriture(s) validée(s).`)}>Valider la sélection ({picked.size})</button>
        </>)}
      </div>
      {!canValidate(role) && <p className="small muted" style={{ margin: 0 }}>La validation est réservée à l’expert-comptable (rôle « comptable externe ») et aux administrateurs.{canCorrect(role) ? ' Vous pouvez corriger les propositions.' : ''}</p>}
      {editing && <Editor entry={editing} onCancel={() => setEditing(null)} onSave={(lines, date) => act(() => api.put(`/api/accounting/entries/${editing.id}`, { lines, date }).then(() => setEditing(null)), 'Correction enregistrée.')} />}
      <JournalTable entries={shown} actions={e => {
        const entry = e as Entry
        return (
          <span className="row" style={{ gap: 6, justifyContent: 'flex-end', flexWrap: 'wrap' }}>
            {entry.confidence !== null && <span className="tiny muted">confiance {entry.confidence} %</span>}
            {canValidate(role) && entry.status === 'proposed' && <input type="checkbox" aria-label="Sélectionner" checked={picked.has(entry.id)} onChange={() => setPicked(s => { const n = new Set(s); if (n.has(entry.id)) n.delete(entry.id); else n.add(entry.id); return n })} />}
            {canValidate(role) && entry.status === 'proposed' && <button className="btn small primary" onClick={() => act(() => api.post(`/api/accounting/entries/${entry.id}/validate`), 'Écriture validée.')}>Valider</button>}
            {canCorrect(role) && ['proposed', 'pending'].includes(entry.status) && <button className="btn small" onClick={() => setEditing(entry)}>Corriger</button>}
            {canValidate(role) && ['proposed', 'pending'].includes(entry.status) && <button className="btn small" onClick={() => { const reason = window.prompt('Motif du rejet ?'); if (reason) void act(() => api.post(`/api/accounting/entries/${entry.id}/reject`, { reason }), 'Écriture rejetée.') }}>Rejeter</button>}
            {canValidate(role) && entry.status === 'validated' && !entry.reversal_of && <button className="btn small" onClick={() => { if (window.confirm('Contrepasser cette écriture validée ? Une écriture inverse sera créée.')) void act(() => api.post(`/api/accounting/entries/${entry.id}/reverse`, {}), 'Écriture contrepassée.') }}>Contrepasser</button>}
            {entry.reject_reason && <span className="tiny muted">Motif : {entry.reject_reason}</span>}
          </span>
        )
      }} />
    </div>
  )
}

function Editor({ entry, onCancel, onSave }: { entry: Entry; onCancel: () => void; onSave: (lines: Array<{ account: string; label: string; debit: number; credit: number }>, date: string | null) => void }) {
  const [date, setDate] = useState(entry.date ?? '')
  const [lines, setLines] = useState(entry.lines.map(l => ({ account: l.account, label: l.label, debit: (l.debit / 100).toFixed(2), credit: (l.credit / 100).toFixed(2) })))
  const toCents = (s: string) => Math.round(Number(s.replace(/\s/g, '').replace(',', '.') || '0') * 100)
  const d = lines.reduce((s, l) => s + toCents(l.debit), 0)
  const c = lines.reduce((s, l) => s + toCents(l.credit), 0)
  const set = (i: number, k: string, v: string) => setLines(ls => ls.map((l, j) => (j === i ? { ...l, [k]: v } : l)))
  return (
    <div className="card card-pad stack">
      <b>Corriger : {entry.label}</b>
      <div className="row"><label className="small muted" htmlFor="edit-date">Date</label><input id="edit-date" type="date" className="input" style={{ maxWidth: 180 }} value={date} onChange={e => setDate(e.target.value)} /></div>
      {lines.map((l, i) => (
        <div key={i} className="acc-edit-line">
          <input className="input mono" aria-label="Compte" value={l.account} onChange={e => set(i, 'account', e.target.value)} />
          <input className="input" aria-label="Libellé" value={l.label} onChange={e => set(i, 'label', e.target.value)} />
          <input className="input mono right" aria-label="Débit" value={l.debit} onChange={e => set(i, 'debit', e.target.value)} />
          <input className="input mono right" aria-label="Crédit" value={l.credit} onChange={e => set(i, 'credit', e.target.value)} />
          <button className="btn small ghost" onClick={() => setLines(ls => ls.filter((_, j) => j !== i))} aria-label="Retirer la ligne">×</button>
        </div>
      ))}
      <div className="row">
        <button className="btn small" onClick={() => setLines(ls => [...ls, { account: '', label: '', debit: '0.00', credit: '0.00' }])}>Ajouter une ligne</button>
        <span className={`small ${d === c ? 'muted' : 'error-text'}`}>Débit {amt(d)} · Crédit {amt(c)} {d === c ? '— équilibrée' : '— déséquilibrée'}</span>
      </div>
      <div className="row">
        <button className="btn primary" disabled={d !== c || d === 0} onClick={() => onSave(lines.map(l => ({ account: l.account.trim(), label: l.label, debit: toCents(l.debit), credit: toCents(l.credit) })), date || null)}>Enregistrer la correction</button>
        <button className="btn" onClick={onCancel}>Annuler</button>
      </div>
      <p className="tiny muted" style={{ margin: 0 }}>Une correction de compte de charge ou de produit est mémorisée pour ce fournisseur ou ce client et proposée la prochaine fois. Elle ne modifie jamais le plan comptable de référence ni une règle fiscale.</p>
    </div>
  )
}

function Books({ id }: { id: string }) {
  const [validated, setValidated] = useState(false)
  const [b, setB] = useState<any>(null)
  useEffect(() => { setB(null); api.get(`/api/accounting/dossiers/${id}/books?validated=${validated ? 1 : 0}`).then(setB) }, [id, validated])
  return (
    <div className="stack">
      <div className="segmented" style={{ maxWidth: 520 }}>
        <button type="button" aria-pressed={!validated} onClick={() => setValidated(false)}>Provisoire (proposées + validées)</button>
        <button type="button" aria-pressed={validated} onClick={() => setValidated(true)}>Validées seulement</button>
      </div>
      {!b ? <span className="spinner" /> : (
        <Tabs tabs={['Balance', 'Grand livre', 'Journaux', 'TVA', 'États financiers', 'Stocks', 'Immobilisations', 'Paie', 'Contrôles']}>
          {tab => tab === 'Balance' ? <TrialBalance trial={b.trialBalance} />
            : tab === 'Grand livre' ? <LedgerView ledger={b.ledger} />
              : tab === 'Journaux' ? <div className="stack">{b.journals.map((j: any) => <div key={j.journal}><div className="eyebrow">{j.journal} — {j.label} · {amt(j.debit)} / {amt(j.credit)}</div><JournalTable entries={j.entries} /></div>)}</div>
                : tab === 'TVA' ? <VatView vat={b.vat} />
                  : tab === 'États financiers' ? <StatementsView s={{ income: b.income, balanceSheet: b.balanceSheet, cashFlow: b.cashFlow }} currency={b.currency} />
                    : tab === 'Stocks' ? <StocksView stocks={b.stocks} />
                      : tab === 'Immobilisations' ? <AssetsView assets={b.assets} />
                        : tab === 'Paie' ? <PayrollView payroll={b.payroll} currency={b.currency} />
                          : <ControlsView controls={b.controls} />}
        </Tabs>
      )}
    </div>
  )
}

function Exports({ id }: { id: string }) {
  const { toast } = useSession()
  const get = (kind: string, format: string) => download(`/api/accounting/dossiers/${id}/export?kind=${kind}&format=${format}`, `${kind}.${format}`).catch(() => toast('Téléchargement impossible.', 'err'))
  return (
    <div className="card">
      {[['journal', 'Journal général'], ['ledger', 'Grand livre'], ['balance', 'Balance générale']].map(([k, l]) => (
        <div key={k} className="list-row"><b className="grow">{l}</b><button className="btn small" onClick={() => get(k!, 'xlsx')}>Excel</button><button className="btn small" onClick={() => get(k!, 'csv')}>CSV</button></div>
      ))}
      <div className="list-row tiny muted">Livres provisoires : écritures proposées et validées. Export PDF : prochaine étape.</div>
    </div>
  )
}
