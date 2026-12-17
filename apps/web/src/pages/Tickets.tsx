/**
 * The queue of tickets read from WhatsApp and Gmail: ready ones grouped by contract (pick, then one invoice), ones to
 * complete, duplicates, set aside, invoiced, and the messages that gave no ticket.
 */
import { Fragment, useCallback, useEffect, useRef, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { ago, api, ApiError, date, money, uuid } from '../api'
import { Shell } from '../components/Shell'
import { Icon } from '../icons'
import { can, useSession } from '../state'

interface Ticket {
  id: string; status: 'needs_info' | 'ready' | 'duplicate' | 'rejected' | 'invoiced'; channel: 'whatsapp' | 'gmail' | 'manual'
  ticket: string | null; contract_id: string | null; contract_text: string | null; rate_code: string | null; job: string | null; truck: string | null
  tonnes: string | null; work_date: string | null; kind: 'LOAD' | 'SERVICE' | null; notes: string | null; missing: string[]; reject_reason: string | null
  invoice_id: string | null; invoice_number: string | null; extraction_method: string | null; suspicious: boolean; created_at: string
  sender: string | null; sender_name: string | null; subject: string | null; message: string | null; contract_reference: string | null; client_name: string | null
}
interface Contract { id: string; reference: string; po_number: string; client_name: string; rates: Array<{ code: string; label: string; unit: string }> }
interface Group {
  contract: { id: string; reference: string; po_number: string; currency: string; client_name: string }
  ticket_ids: string[]
  estimate: { lines: Array<{ code: string; label: string; unit: string; qty: string; amount_cents: number }>; subtotal_cents: number; vat_cents: number; total_cents: number }
}
interface Queue { counts: Record<string, number>; tickets: Ticket[]; groups: Group[]; contracts: Contract[] }
interface Message { id: string; channel: 'whatsapp' | 'gmail'; sender: string | null; sender_name: string | null; subject: string | null; body: string; received_at: string; status: string; error: string | null }

type Tab = 'ready' | 'proposals' | 'needs_info' | 'duplicate' | 'rejected' | 'invoiced' | 'messages'
const TABS: Array<[Tab, string]> = [['ready', 'Prêts à facturer'], ['proposals', 'Factures proposées (IA)'], ['needs_info', 'À compléter'], ['duplicate', 'Doublons'], ['rejected', 'Écartés'], ['invoiced', 'Facturés'], ['messages', 'Messages non retenus']]
export const MISSING: Record<string, string> = { ticket: 'n° de ticket', tonnes: 'quantité', contract: 'contrat', rate: 'prestation', truck: 'camion', job: 'job' }
const BLOCKING = ['ticket', 'tonnes', 'contract', 'rate']
const CHANNEL: Record<string, string> = { whatsapp: 'WhatsApp', gmail: 'Gmail', manual: 'Saisie' }

const qtyFr = (q: string | null) => (q ? q.replace('.', ',') : '—')
const who = (t: { sender_name: string | null; sender: string | null }) => t.sender_name ?? (t.sender ? t.sender.replace(/@.*$/, '') : null)

export function Tickets() {
  const { me } = useSession()
  const [tab, setTab] = useState<Tab>(() => (new URLSearchParams(window.location.search).get('onglet') as Tab) || 'ready')
  const [queue, setQueue] = useState<Queue | null>(null)
  const [list, setList] = useState<Ticket[] | null>(null)
  const [messages, setMessages] = useState<Message[] | null>(null)
  const [editing, setEditing] = useState<string | null>(null)
  const [proposals, setProposals] = useState<Proposal[] | null>(null)

  const load = useCallback(async () => {
    const all = await api.get<Queue>('/api/tickets')
    setQueue(all)
    setProposals((await api.get<{ proposals: Proposal[] }>('/api/tickets/proposals')).proposals)
    if (tab === 'messages') setMessages((await api.get<{ messages: Message[] }>('/api/tickets/messages')).messages)
    else if (tab !== 'ready' && tab !== 'proposals') setList((await api.get<Queue>(`/api/tickets?status=${tab}`)).tickets)
  }, [tab])
  useEffect(() => { setList(null); setMessages(null); void load().catch(() => undefined) }, [load])
  // New messages arrive while the page is open.
  useEffect(() => { const t = window.setInterval(() => { if (!editing) void load().catch(() => undefined) }, 15000); return () => window.clearInterval(t) }, [load, editing])

  const operate = can.operate(me?.org?.role)
  const counts = queue?.counts ?? {}
  return (
    <Shell crumb="Tickets" title="File des tickets" actions={<Link className="btn small" to="/sante"><Icon name="activity" size={14} /> Santé</Link>}>
      <div className="page stack" style={{ gap: 16 }}>
        <div className="stat-grid">
          <div className="card stat feature"><span className="eyebrow">Prêts à facturer</span><span className="big">{counts.ready ?? 0}</span><span className="small">regroupés par contrat</span></div>
          <div className="card stat"><span className="dia" /><span className="eyebrow">À compléter</span><span className="big">{counts.needs_info ?? 0}</span><span className="small muted">une information manque</span></div>
          <div className="card stat"><span className="dia" /><span className="eyebrow">Doublons</span><span className="big">{counts.duplicate ?? 0}</span><span className="small muted">même n° de ticket</span></div>
          <div className="card stat"><span className="dia" /><span className="eyebrow">Facturés</span><span className="big">{counts.invoiced ?? 0}</span><span className="small muted">dans un projet ou une facture</span></div>
        </div>
        <div className="tabs" role="tablist">
          {TABS.map(([k, l]) => (
            <button key={k} role="tab" aria-selected={tab === k} onClick={() => { setTab(k); setEditing(null); window.history.replaceState(null, '', `?onglet=${k}`) }}>
              {l}{k === 'proposals' ? (proposals?.length ? <span className="count on" style={{ marginLeft: 6 }}>{proposals.length}</span> : null) : k !== 'messages' && counts[k] ? <span className="count" style={{ marginLeft: 6 }}>{counts[k]}</span> : null}
            </button>
          ))}
        </div>
        {!queue ? <div className="card empty"><span className="spinner" /></div>
          : tab === 'proposals' ? <Proposals proposals={proposals} operate={operate} reload={load} />
          : tab === 'ready' ? <ReadyGroups queue={queue} operate={operate} editing={editing} setEditing={setEditing} reload={load} />
            : tab === 'messages' ? <Messages messages={messages} operate={operate} onTicket={async () => { setTab('needs_info'); await load() }} />
              : <TicketList tab={tab} tickets={list} contracts={queue.contracts} operate={operate} editing={editing} setEditing={setEditing} reload={load} />}
      </div>
    </Shell>
  )
}

function ReadyGroups({ queue, operate, editing, setEditing, reload }: { queue: Queue; operate: boolean; editing: string | null; setEditing: (id: string | null) => void; reload: () => Promise<void> }) {
  const ready = queue.tickets.filter(t => t.status === 'ready')
  if (queue.groups.length === 0) {
    return (
      <div className="card empty stack" style={{ gap: 8 }}>
        <b>Aucun ticket prêt pour l'instant.</b>
        <span className="small">Les messages reçus sur WhatsApp et Gmail apparaissent ici une fois lus. <Link to="/sante">Vérifier les connexions</Link></span>
      </div>
    )
  }
  return (
    <div className="stack" style={{ gap: 16 }}>
      {queue.groups.map(g => (
        <GroupCard key={g.contract.id} group={g} tickets={ready.filter(t => g.ticket_ids.includes(t.id))} contracts={queue.contracts}
          operate={operate} editing={editing} setEditing={setEditing} reload={reload} />
      ))}
    </div>
  )
}

function GroupCard({ group, tickets, contracts, operate, editing, setEditing, reload }: {
  group: Group; tickets: Ticket[]; contracts: Contract[]; operate: boolean; editing: string | null; setEditing: (id: string | null) => void; reload: () => Promise<void>
}) {
  const { toast } = useSession()
  const navigate = useNavigate()
  const [selected, setSelected] = useState<Set<string>>(() => new Set(group.ticket_ids))
  const [busy, setBusy] = useState(false)
  const [key, setKey] = useState(uuid)
  // Tickets that arrive or leave while the page is open: new ones are selected, gone ones dropped.
  const known = useRef(group.ticket_ids)
  const ids = group.ticket_ids.join(',')
  useEffect(() => {
    setSelected(prev => new Set(group.ticket_ids.filter(id => prev.has(id) || !known.current.includes(id))))
    known.current = group.ticket_ids
  }, [ids]) // eslint-disable-line react-hooks/exhaustive-deps
  const contract = contracts.find(c => c.id === group.contract.id)
  const chosen = tickets.filter(t => selected.has(t.id))
  const units = [...new Set(chosen.map(t => contract?.rates.find(r => r.code === t.rate_code)?.unit ?? ''))]
  const all = chosen.length === tickets.length

  const invoice = async () => {
    setBusy(true)
    try {
      const r = await api.post<{ invoice: { id: string; number: string; total: string; tickets: number } }>('/api/tickets/invoice', { ticket_ids: chosen.map(t => t.id) }, { 'idempotency-key': key })
      toast(`Projet de facture ${r.invoice.number} créé : ${r.invoice.total} TTC, ${r.invoice.tickets} ticket${r.invoice.tickets > 1 ? 's' : ''}.`)
      setKey(uuid())
      navigate(`/validations/${r.invoice.id}`)
    } catch (err) { toast(err instanceof ApiError ? err.message : 'Erreur.', 'err'); setKey(uuid()); await reload() } finally { setBusy(false) }
  }

  return (
    <div className="card">
      <div className="card-head" style={{ flexWrap: 'wrap', gap: 10 }}>
        <div className="stack" style={{ gap: 2 }}>
          <b>{group.contract.client_name}</b>
          <span className="tiny muted mono">Contrat {group.contract.reference} · BC {group.contract.po_number}</span>
        </div>
        <div className="stack right" style={{ gap: 2 }}>
          <span className="mono"><b>{money(group.estimate.total_cents, group.contract.currency)}</b> <span className="tiny muted">TTC</span></span>
          <span className="tiny muted">si les {tickets.length} tickets sont facturés</span>
        </div>
      </div>
      <div className="ticket-lines">
        {group.estimate.lines.map(l => (
          <span key={l.code} className="chip" style={{ cursor: 'default' }}>{l.code} · {qtyFr(l.qty)} {l.unit} · {money(l.amount_cents, group.contract.currency)}</span>
        ))}
      </div>
      <div className="table-wrap">
        <table className="table tickets-table">
          <thead><tr>
            <th style={{ width: 34 }}>{operate && <input type="checkbox" aria-label="Tout sélectionner" checked={all} onChange={e => setSelected(new Set(e.target.checked ? tickets.map(t => t.id) : []))} />}</th>
            <th>Ticket</th><th>Date</th><th>Camion</th><th>Job</th><th className="right">Quantité</th><th>Reçu de</th><th />
          </tr></thead>
          <tbody>{tickets.map(t => (
            <Fragment key={t.id}>
              <tr className={selected.has(t.id) ? 'on' : ''}>
                <td>{operate && <input type="checkbox" aria-label={`Choisir ${t.ticket}`} checked={selected.has(t.id)} onChange={e => { const s = new Set(selected); if (e.target.checked) s.add(t.id); else s.delete(t.id); setSelected(s) }} />}</td>
                <td className="mono"><b>{t.ticket}</b>{t.suspicious && <span className="badge alert" style={{ marginLeft: 6 }} title="Le message contient des consignes adressées à une IA : ignorées.">consignes ignorées</span>}</td>
                <td className="small">{t.work_date ? date(t.work_date) : <span className="muted">{date(t.created_at)}</span>}</td>
                <td className="mono small">{t.truck ?? <span className="muted">—</span>}</td>
                <td className="mono small">{t.job ?? <span className="muted">—</span>}</td>
                <td className="right mono">{qtyFr(t.tonnes)} <span className="tiny muted">{contract?.rates.find(r => r.code === t.rate_code)?.unit}</span></td>
                <td className="small"><Source t={t} /></td>
                <td className="right">{operate && <button className="btn small" onClick={() => setEditing(editing === t.id ? null : t.id)}>{editing === t.id ? 'Fermer' : 'Modifier'}</button>}</td>
              </tr>
              {editing === t.id && <tr className="ticket-edit-row"><td colSpan={8}><TicketEditor ticket={t} contracts={contracts} onDone={async () => { setEditing(null); await reload() }} /></td></tr>}
            </Fragment>
          ))}</tbody>
        </table>
      </div>
      {operate && (
        <div className="ticket-foot">
          <span className="small">
            <b>{chosen.length}</b> ticket{chosen.length > 1 ? 's' : ''} choisi{chosen.length > 1 ? 's' : ''}
            {units.length === 1 && chosen.length > 0 && <> · {qtyFr(sumQty(chosen.map(t => t.tonnes!)))} {units[0]}</>}
            <span className="muted"> · montants, TVA et numéro calculés par l'application à la création</span>
          </span>
          <button className="btn primary" disabled={busy || chosen.length === 0} onClick={invoice}>
            {busy ? <span className="spinner" /> : <Icon name="doc" size={16} />} Créer la facture (1 crédit)
          </button>
        </div>
      )}
    </div>
  )
}

/** Display only (the invoice quantities are summed by the server). */
function sumQty(values: string[]): string {
  const milli = values.reduce((a, v) => { const [i, d = ''] = v.split('.'); return a + Number(i) * 1000 + Number(d.padEnd(3, '0')) }, 0)
  const dec = String(milli % 1000).padStart(3, '0').replace(/0+$/, '')
  return `${Math.floor(milli / 1000)}${dec ? `.${dec}` : ''}`
}

function Source({ t }: { t: Ticket }) {
  const name = who(t)
  return (
    <span title={t.message ?? undefined}>
      <span className={`type-tag ${t.channel}`}>{CHANNEL[t.channel]}</span> {name && <span className="muted">{name}</span>}
      <div className="tiny muted">{ago(t.created_at)}{t.extraction_method?.startsWith('ai:') ? ' · lu par l\'IA' : t.extraction_method === 'local' ? ' · lecture locale' : ''}</div>
    </span>
  )
}

function TicketList({ tab, tickets, contracts, operate, editing, setEditing, reload }: {
  tab: Tab; tickets: Ticket[] | null; contracts: Contract[]; operate: boolean; editing: string | null; setEditing: (id: string | null) => void; reload: () => Promise<void>
}) {
  const { toast } = useSession()
  const [reason, setReason] = useState<{ id: string; text: string } | null>(null)
  if (!tickets) return <div className="card empty"><span className="spinner" /></div>
  if (tickets.length === 0) {
    const empty: Partial<Record<Tab, string>> = { needs_info: 'Rien à compléter : tous les tickets lus sont complets.', duplicate: 'Aucun doublon.', rejected: 'Aucun ticket écarté.', invoiced: 'Aucun ticket facturé pour l\'instant.' }
    return <div className="card empty">{empty[tab]}</div>
  }
  const act = async (fn: () => Promise<unknown>, done: string) => {
    try { await fn(); toast(done); setReason(null); await reload() } catch (err) { toast(err instanceof ApiError ? err.message : 'Erreur.', 'err') }
  }
  return (
    <div className="card table-wrap">
      <table className="table tickets-table">
        <thead><tr><th>Ticket</th><th>Contrat</th><th>Date</th><th>Camion · Job</th><th className="right">Quantité</th><th>{tab === 'invoiced' ? 'Facture' : tab === 'rejected' ? 'Raison' : 'À compléter'}</th><th>Reçu de</th><th /></tr></thead>
        <tbody>{tickets.map(t => (
          <Fragment key={t.id}>
            <tr>
              <td className="mono"><b>{t.ticket ?? <span className="muted">sans n°</span>}</b></td>
              <td className="small">{t.contract_reference ? <><b>{t.contract_reference}</b><div className="tiny muted">{t.client_name}</div></> : t.contract_text ? <span className="muted">« {t.contract_text} » inconnu</span> : <span className="muted">—</span>}</td>
              <td className="small">{t.work_date ? date(t.work_date) : <span className="muted">{date(t.created_at)}</span>}</td>
              <td className="mono small">{t.truck ?? '—'} · {t.job ?? '—'}</td>
              <td className="right mono">{qtyFr(t.tonnes)}</td>
              <td className="small">
                {tab === 'invoiced' && t.invoice_id && <Link className="mono" to={`/validations/${t.invoice_id}`}>{t.invoice_number}</Link>}
                {tab === 'rejected' && <span className="muted">{t.reject_reason}</span>}
                {tab === 'duplicate' && <span className="badge alert">déjà reçu</span>}
                {tab === 'needs_info' && <span className="missing">{t.missing.map(m => <span key={m} className={`badge ${BLOCKING.includes(m) ? 'reject' : 'neutral'}`}>{MISSING[m] ?? m}</span>)}</span>}
              </td>
              <td className="small"><Source t={t} /></td>
              <td className="right" style={{ whiteSpace: 'nowrap' }}>
                {operate && ['needs_info', 'duplicate'].includes(t.status) && <button className="btn small" onClick={() => setEditing(editing === t.id ? null : t.id)}>{editing === t.id ? 'Fermer' : t.status === 'needs_info' ? 'Compléter' : 'Modifier'}</button>}
                {operate && ['needs_info', 'duplicate'].includes(t.status) && <button className="btn small" style={{ marginLeft: 6 }} onClick={() => setReason({ id: t.id, text: t.status === 'duplicate' ? 'Doublon' : '' })}>Écarter</button>}
                {operate && t.status === 'rejected' && <button className="btn small" onClick={() => act(() => api.post(`/api/tickets/${t.id}/restore`, {}), 'Ticket remis dans la file.')}>Remettre dans la file</button>}
              </td>
            </tr>
            {reason?.id === t.id && (
              <tr className="ticket-edit-row"><td colSpan={8}>
                <div className="row" style={{ gap: 8 }}>
                  <input className="input" autoFocus placeholder="Raison (ex. doublon, erreur de saisie, hors contrat)" value={reason.text} onChange={e => setReason({ id: t.id, text: e.target.value })} />
                  <button className="btn danger" disabled={reason.text.trim().length < 3} onClick={() => act(() => api.post(`/api/tickets/${t.id}/reject`, { reason: reason.text }), 'Ticket écarté.')}>Écarter</button>
                  <button className="btn" onClick={() => setReason(null)}>Annuler</button>
                </div>
              </td></tr>
            )}
            {editing === t.id && <tr className="ticket-edit-row"><td colSpan={8}><TicketEditor ticket={t} contracts={contracts} onDone={async () => { setEditing(null); await reload() }} /></td></tr>}
          </Fragment>
        ))}</tbody>
      </table>
    </div>
  )
}

/** Correct what was read; the application decides again (contract, service, status). */
function TicketEditor({ ticket, contracts, onDone }: { ticket: Ticket; contracts: Contract[]; onDone: () => Promise<void> }) {
  const { toast } = useSession()
  const [f, setF] = useState({
    ticket: ticket.ticket ?? '', contract_id: ticket.contract_id ?? '', rate_code: ticket.rate_code ?? '', truck: ticket.truck ?? '', job: ticket.job ?? '',
    tonnes: ticket.tonnes ? ticket.tonnes.replace('.', ',') : '', work_date: ticket.work_date ?? '', kind: ticket.kind ?? '', notes: ticket.notes ?? '',
  })
  const [busy, setBusy] = useState(false)
  const contract = contracts.find(c => c.id === f.contract_id)
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value })
  const save = async () => {
    setBusy(true)
    try {
      const r = await api.patch<{ ticket: Ticket }>(`/api/tickets/${ticket.id}`, {
        ticket: f.ticket || null, contract_id: f.contract_id || null, rate_code: f.rate_code || null, truck: f.truck || null, job: f.job || null,
        tonnes: f.tonnes.replace(',', '.').replace(/\s/g, '') || null, work_date: f.work_date || null, kind: (f.kind || null) as Ticket['kind'], notes: f.notes || null,
      })
      const t = r.ticket
      toast(t.status === 'ready' ? `Ticket ${t.ticket} prêt à facturer.` : t.status === 'duplicate' ? 'Enregistré : ce numéro de ticket a déjà été reçu.' : `Enregistré. Il manque encore : ${t.missing.filter(m => BLOCKING.includes(m)).map(m => MISSING[m]).join(', ')}.`)
      await onDone()
    } catch (err) { toast(err instanceof ApiError ? err.message : 'Erreur.', 'err') } finally { setBusy(false) }
  }
  return (
    <div className="ticket-editor">
      {ticket.message && (
        <div className="ticket-source">
          <span className="eyebrow">Message reçu · {CHANNEL[ticket.channel]}{who(ticket) ? ` · ${who(ticket)}` : ''}</span>
          {ticket.subject && <b className="small">{ticket.subject}</b>}
          <div className="code-block">{ticket.message}</div>
        </div>
      )}
      <div className="form-grid ticket-fields">
        <div className="field"><label>N° de ticket</label><input className="input mono" value={f.ticket} onChange={set('ticket')} /></div>
        <div className="field"><label>Quantité</label><input className="input mono" inputMode="decimal" value={f.tonnes} onChange={set('tonnes')} placeholder="32,5" /></div>
        <div className="field"><label>Contrat</label>
          <select className="input" value={f.contract_id} onChange={e => setF({ ...f, contract_id: e.target.value, rate_code: '' })}>
            <option value="">— {ticket.contract_text ? `« ${ticket.contract_text} » non reconnu` : 'choisir'} —</option>
            {contracts.map(c => <option key={c.id} value={c.id}>{c.client_name} · {c.reference} (BC {c.po_number})</option>)}
          </select>
        </div>
        <div className="field"><label>Prestation du contrat</label>
          <select className="input" value={f.rate_code} onChange={set('rate_code')} disabled={!contract}>
            <option value="">{contract ? 'Automatique si une seule possible' : 'Choisissez d\'abord le contrat'}</option>
            {contract?.rates.map(r => <option key={r.code} value={r.code}>{r.code} · {r.label} ({r.unit})</option>)}
          </select>
        </div>
        <div className="field"><label>Camion</label><input className="input mono" value={f.truck} onChange={set('truck')} /></div>
        <div className="field"><label>Job</label><input className="input mono" value={f.job} onChange={set('job')} /></div>
        <div className="field"><label>Date</label><input className="input" type="date" value={f.work_date} onChange={set('work_date')} /></div>
        <div className="field"><label>Type</label>
          <select className="input" value={f.kind} onChange={set('kind')}><option value="">—</option><option value="LOAD">Chargement / livraison</option><option value="SERVICE">Prestation</option></select>
        </div>
        <div className="field full"><label>Notes</label><input className="input" value={f.notes} onChange={set('notes')} maxLength={500} /></div>
      </div>
      <div className="row" style={{ gap: 8 }}>
        <button className="btn primary" disabled={busy} onClick={save}>Enregistrer</button>
        <span className="tiny muted">Le contrat, la prestation et le statut sont vérifiés par l'application après chaque modification.</span>
      </div>
    </div>
  )
}

function Messages({ messages, operate, onTicket }: { messages: Message[] | null; operate: boolean; onTicket: () => Promise<void> }) {
  const { toast } = useSession()
  if (!messages) return <div className="card empty"><span className="spinner" /></div>
  if (messages.length === 0) return <div className="card empty">Aucun message mis de côté ces 7 derniers jours.</div>
  return (
    <div className="stack" style={{ gap: 10 }}>
      <span className="small muted">Messages reçus qui ne ressemblaient pas à un ticket (salutations, questions…). Ils sont effacés après 7 jours. Si l'un d'eux en était un, créez le ticket à la main.</span>
      <div className="card">
        {messages.map(m => (
          <div key={m.id} className="list-row" style={{ alignItems: 'flex-start' }}>
            <span className={`type-tag ${m.channel}`}>{CHANNEL[m.channel]}</span>
            <div className="grow stack" style={{ gap: 4 }}>
              <span className="small"><b>{who(m) ?? 'Expéditeur inconnu'}</b> <span className="muted">· {ago(m.received_at)}</span>{m.status === 'failed' && <span className="badge reject" style={{ marginLeft: 6 }}>lecture en échec</span>}</span>
              {m.subject && <span className="small">{m.subject}</span>}
              <span className="small muted msg-body">{m.body}</span>
            </div>
            {operate && (
              <button className="btn small" onClick={async () => {
                try { await api.post('/api/tickets', { message_id: m.id }); toast('Ticket créé : complétez-le dans « À compléter ».'); await onTicket() } catch (err) { toast(err instanceof ApiError ? err.message : 'Erreur.', 'err') }
              }}>Créer un ticket</button>
            )}
          </div>
        ))}
      </div>
    </div>
  )
}

// ── Invoices proposed by the AI from the context of a message ───────────────────────────────────────────────────
interface ProposalLine { description: string; quantity: string | null; unit: string | null; unit_price: string | null; values: Record<string, string> }
interface Proposal {
  id: string; channel: string; client_name: string | null; client_id: string | null; client_matched: string | null; currency: 'USD' | 'CDF' | null
  reference: string | null; work_date: string | null; columns: string[]; lines: ProposalLine[]; notes: string | null; extraction_method: string | null
  created_at: string; sender: string | null; sender_name: string | null; subject: string | null; message: string
}

function Proposals({ proposals, operate, reload }: { proposals: Proposal[] | null; operate: boolean; reload: () => Promise<void> }) {
  const [clients, setClients] = useState<Array<{ id: string; name: string }>>([])
  useEffect(() => { api.get<{ clients: Array<{ id: string; name: string }> }>('/api/clients').then(r => setClients(r.clients)).catch(() => undefined) }, [])
  if (!proposals) return <div className="card empty"><span className="spinner" /></div>
  if (!proposals.length) return (
    <div className="card empty stack" style={{ gap: 8 }}>
      <b>Aucune facture proposée.</b>
      <span className="small">Quand l'IA est activée, un message décrivant un travail facturable (réparation, heures, pièces, livraison…) devient ici une proposition de facture, avec des colonnes adaptées. Les prix non écrits dans le message restent à compléter.</span>
    </div>
  )
  return <div className="stack" style={{ gap: 16 }}>{proposals.map(p => <ProposalCard key={p.id} p={p} clients={clients} operate={operate} reload={reload} />)}</div>
}

const toCents = (s: string | null) => { const v = Number((s ?? '').replace(/\s/g, '').replace(',', '.')); return Number.isFinite(v) ? Math.round(v * 100) : 0 }

function ProposalCard({ p, clients, operate, reload }: { p: Proposal; clients: Array<{ id: string; name: string }>; operate: boolean; reload: () => Promise<void> }) {
  const { toast } = useSession()
  const navigate = useNavigate()
  const [lines, setLines] = useState(p.lines.map(l => ({ ...l, quantity: l.quantity ?? '', unit_price: l.unit_price ?? '', unit: l.unit ?? '' })))
  const [clientId, setClientId] = useState(p.client_id ?? '')
  const [newName, setNewName] = useState(p.client_name ?? '')
  const [currency, setCurrency] = useState<'USD' | 'CDF'>(p.currency ?? 'USD')
  const [vat, setVat] = useState(1600)
  const [busy, setBusy] = useState(false)
  const [key, setKey] = useState(uuid)
  const set = (i: number, k: string, v: string) => setLines(ls => ls.map((l, j) => (j === i ? { ...l, [k]: v } : l)))
  const setValue = (i: number, c: string, v: string) => setLines(ls => ls.map((l, j) => (j === i ? { ...l, values: { ...l.values, [c]: v } } : l)))
  const subtotal = lines.reduce((s, l) => s + Math.round(toCents(l.quantity) * toCents(l.unit_price) / 100), 0)
  const missing = lines.filter(l => !l.unit_price.trim() || !l.quantity.trim()).length
  const ready = operate && !missing && (clientId || newName.trim().length >= 2)

  async function create() {
    setBusy(true)
    try {
      const issue = p.work_date ?? new Date().toISOString().slice(0, 10)
      const due = new Date(Date.parse(issue) + 30 * 86400_000).toISOString().slice(0, 10)
      const r = await api.post<{ invoice: { id: string; number: string; total: string } }>(`/api/tickets/proposals/${p.id}/invoice`, {
        client: clientId ? { id: clientId } : { name: newName.trim(), vat_applicable: vat > 0 }, currency, vat_rate_bp: vat, issue_date: issue, due_date: due,
        reference: p.reference, columns: p.columns,
        lines: lines.map(l => ({ description: l.description.trim(), quantity: l.quantity.trim().replace(',', '.'), unit: l.unit.trim() || null, unit_price: l.unit_price.trim().replace(/\s/g, '').replace(',', '.'),
          values: Object.fromEntries(Object.entries(l.values).filter(([, v]) => v.trim())) })),
      }, { 'idempotency-key': key })
      toast(`Projet de facture ${r.invoice.number} créé : ${r.invoice.total} TTC.`)
      navigate(`/validations/${r.invoice.id}`)
    } catch (err) { toast(err instanceof ApiError ? err.message : 'Erreur.', 'err'); setKey(uuid()) } finally { setBusy(false) }
  }
  async function dismiss() {
    try { await api.post(`/api/tickets/proposals/${p.id}/dismiss`, {}); toast('Proposition écartée.'); await reload() }
    catch (err) { toast(err instanceof ApiError ? err.message : 'Erreur.', 'err') }
  }

  return (
    <div className="card">
      <div className="card-head">
        <div className="stack" style={{ gap: 2 }}>
          <b>{p.client_matched ?? p.client_name ?? 'Client à préciser'}</b>
          <span className="tiny muted">{CHANNEL[p.channel] ?? p.channel}{who(p) ? ` · ${who(p)}` : ''} · {ago(p.created_at)}{p.work_date ? ` · travail du ${date(p.work_date)}` : ''} · lu par {p.extraction_method?.replace(/^ai:/, '') ?? 'IA'}</span>
        </div>
        {missing > 0 ? <span className="badge alert">{missing} prix ou quantité à compléter</span> : <span className="badge green">Prête</span>}
      </div>
      <div className="card-pad stack" style={{ gap: 12 }}>
        <div className="msg-body small muted">« {p.message} »</div>
        <div className="row" style={{ flexWrap: 'wrap' }}>
          <select className="input" style={{ maxWidth: 280 }} value={clientId} onChange={e => setClientId(e.target.value)} aria-label="Client" disabled={!operate}>
            <option value="">Nouveau client…</option>
            {clients.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
          {!clientId && <input className="input" style={{ maxWidth: 260 }} value={newName} onChange={e => setNewName(e.target.value)} placeholder="Nom du nouveau client" aria-label="Nom du nouveau client" disabled={!operate} />}
          <select className="input" style={{ maxWidth: 100 }} value={currency} onChange={e => setCurrency(e.target.value as 'USD' | 'CDF')} aria-label="Devise" disabled={!operate}><option>USD</option><option>CDF</option></select>
          <select className="input" style={{ maxWidth: 130 }} value={vat} onChange={e => setVat(Number(e.target.value))} aria-label="TVA" disabled={!operate}><option value={1600}>TVA 16 %</option><option value={0}>Sans TVA</option></select>
        </div>
        <div className="table-wrap">
          <table className="acc-table">
            <thead><tr><th>Désignation</th>{p.columns.map(c => <th key={c}>{c}</th>)}<th className="right">Qté</th><th>Unité</th><th className="right">P.U. {currency}</th><th className="right">Montant HT</th></tr></thead>
            <tbody>{lines.map((l, i) => (
              <tr key={i}>
                <td><input className="input" value={l.description} onChange={e => set(i, 'description', e.target.value)} aria-label="Désignation" disabled={!operate} /></td>
                {p.columns.map(c => <td key={c}><input className="input" value={l.values[c] ?? ''} onChange={e => setValue(i, c, e.target.value)} aria-label={c} disabled={!operate} /></td>)}
                <td><input className="input mono right" style={{ width: 80, ...(l.quantity ? {} : { borderColor: 'var(--alert)' }) }} value={l.quantity} onChange={e => set(i, 'quantity', e.target.value)} aria-label="Quantité" disabled={!operate} /></td>
                <td><input className="input" style={{ width: 80 }} value={l.unit} onChange={e => set(i, 'unit', e.target.value)} aria-label="Unité" disabled={!operate} /></td>
                <td><input className="input mono right" style={{ width: 110, ...(l.unit_price ? {} : { borderColor: 'var(--alert)' }) }} value={l.unit_price} placeholder="à compléter" onChange={e => set(i, 'unit_price', e.target.value)} aria-label="Prix unitaire" disabled={!operate} /></td>
                <td className="right mono">{l.quantity && l.unit_price ? money(Math.round(toCents(l.quantity) * toCents(l.unit_price) / 100), '').trim() : '—'}</td>
              </tr>
            ))}</tbody>
          </table>
        </div>
        <span className="tiny muted">Aperçu : {money(subtotal, currency)} HT{vat ? `, ${money(Math.round(subtotal * vat / 10000), currency)} de TVA` : ''}. Les montants définitifs sont recalculés par l'application. Les prix proposés sont ceux écrits dans le message ; les autres restent à compléter.</span>
        {operate && (
          <div className="row">
            <button className="btn primary" disabled={!ready || busy} onClick={create}>{busy ? <span className="spinner" /> : 'Créer le projet de facture (1 crédit)'}</button>
            <button className="btn" disabled={busy} onClick={dismiss}>Écarter</button>
          </div>
        )}
      </div>
    </div>
  )
}
