/**
 * Accounting tables shared by the chat report and the Comptabilité screen. Every figure is computed by the server's
 * accounting engine; this file only formats them (amounts arrive in integer centimes).
 */
import { useState, type ReactNode } from 'react'

export const amt = (c: number | null | undefined) =>
  c === null || c === undefined ? '' : (c / 100).toLocaleString('fr-FR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).replace(/[\u202f\u00a0]/g, ' ')
const blank = (c: number) => (c ? amt(c) : '')
const dateFr = (d: string | null) => (d ? `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)}` : '—')

export interface Line { account: string; accountLabel?: string; label: string; debit: number; credit: number; currency?: string; foreign?: number; rateMicro?: number; rate?: string }
export interface JEntry { key?: string; id?: string; opRef: string; date: string | null; journal: string; journalLabel?: string; piece: string | null; label: string; status: string; notes: string[]; lines: Line[] }
export interface LedgerAcc { account: string; label: string; opening: number; debit: number; credit: number; closing: number; lines: Array<{ date: string | null; journal: string; piece: string | null; label: string; debit: number; credit: number; balance: number }> }
export interface Trial { rows: Array<{ account: string; label: string; openingDebit: number; openingCredit: number; debit: number; credit: number; closingDebit: number; closingCredit: number }>; totals: { openingDebit: number; openingCredit: number; debit: number; credit: number; closingDebit: number; closingCredit: number }; balanced: boolean }
interface VatRow { date: string | null; piece: string | null; label: string; account: string; base: number; vat: number }
export interface Vat { collected: VatRow[]; deductiblePurchases: VatRow[]; deductibleAssets: VatRow[]; totals: { collected: number; deductiblePurchases: number; deductibleAssets: number; net: number } }
interface StatementLine { code: string; label: string; amount: number; total?: boolean }
export interface Statements { income: { lines: StatementLine[]; result: number }; balanceSheet: { assets: Array<{ code: string; label: string; gross: number; depreciation: number; net: number }>; liabilities: StatementLine[]; totalAssets: number; totalLiabilities: number }; cashFlow: { lines: StatementLine[] } }
export interface Control { level: 'error' | 'warning' | 'info'; opRef: string | null; message: string }
interface Stock { label: string; account: string; opening: number; purchases: number; closing: number | null; consumption: number; variation: number }
interface Asset { label: string; account: string; depreciationAccount: string; gross: number; priorDepreciation: number; dotation: number; cumulative: number; netBookValue: number; lifeYears: number | null; serviceDate: string | null }
interface Payroll { currency: string; rateMicro: number | null; gross: number; incomeTax: number; employeeSocial: number; net: number; employerSocial: number; netPaid: number }

export const STATUS: Record<string, [string, string]> = {
  proposed: ['Proposée', 'neutral'], pending: ['En attente', 'alert'], validated: ['Validée', 'green'], rejected: ['Rejetée', 'reject'], reversed: ['Contrepassée', 'neutral'],
}
const LEVEL: Record<string, [string, string]> = { error: ['À corriger', 'reject'], warning: ['À vérifier', 'alert'], info: ['Info', 'neutral'] }

export function Tabs({ tabs, children }: { tabs: string[]; children: (tab: string) => ReactNode }) {
  const [tab, setTab] = useState(tabs[0]!)
  return (
    <div>
      <div className="tabs acc-tabs" role="tablist">{tabs.map(t => <button key={t} role="tab" aria-selected={tab === t} onClick={() => setTab(t)}>{t}</button>)}</div>
      {children(tab)}
    </div>
  )
}

export function JournalTable({ entries, actions }: { entries: JEntry[]; actions?: (e: JEntry) => ReactNode }) {
  if (!entries.length) return <div className="empty">Aucune écriture.</div>
  return (
    <div className="table-wrap">
      <table className="acc-table">
        <thead><tr><th>Date</th><th>Jnl</th><th>Pièce</th><th>Compte</th><th>Libellé</th><th className="right">Débit</th><th className="right">Crédit</th></tr></thead>
        {entries.map(e => {
          const [label, tone] = STATUS[e.status] ?? [e.status, 'neutral']
          const d = e.lines.reduce((s, l) => s + l.debit, 0)
          const c = e.lines.reduce((s, l) => s + l.credit, 0)
          return (
            <tbody key={e.id ?? e.key} className="acc-entry">
              <tr className="acc-entry-head">
                <td className="mono">{dateFr(e.date)}</td><td className="mono">{e.journal}</td><td className="mono">{e.piece ?? '—'}</td>
                <td colSpan={2}><b>{e.label}</b> <span className={`badge ${tone}`}>{label}</span> {e.opRef && !['AN', 'TVA'].includes(e.opRef) && <span className="tiny muted">op. {e.opRef}</span>}
                  {e.notes.map(n => <div key={n} className="tiny muted">{n}</div>)}</td>
                <td colSpan={2} className="right">{actions?.(e)}</td>
              </tr>
              {e.lines.map((l, i) => (
                <tr key={i}>
                  <td /><td /><td />
                  <td className="mono" title={l.accountLabel}>{l.account}</td>
                  <td>{l.credit ? <span className="acc-indent">{l.label}</span> : l.label}
                    {l.accountLabel && <span className="tiny muted"> · {l.accountLabel}</span>}
                    {l.currency && <span className="tiny muted"> · {amt(l.foreign)} {l.currency} × {l.rate ?? (l.rateMicro ? (l.rateMicro / 1e6).toLocaleString('fr-FR') : '')}</span>}</td>
                  <td className="right mono">{blank(l.debit)}</td><td className="right mono">{blank(l.credit)}</td>
                </tr>
              ))}
              <tr className="acc-sub"><td colSpan={5} className="right tiny muted">{d === c ? 'Équilibrée' : 'DÉSÉQUILIBRÉE'}</td><td className="right mono">{amt(d)}</td><td className="right mono">{amt(c)}</td></tr>
            </tbody>
          )
        })}
      </table>
    </div>
  )
}

export function LedgerView({ ledger }: { ledger: LedgerAcc[] }) {
  const [q, setQ] = useState('')
  const shown = ledger.filter(a => !q || a.account.startsWith(q) || a.label.toLowerCase().includes(q.toLowerCase()))
  return (
    <div className="stack">
      <input className="input" style={{ maxWidth: 320 }} placeholder="Filtrer : 521, clients, TVA…" value={q} onChange={e => setQ(e.target.value)} />
      {shown.map(a => (
        <div key={a.account} className="table-wrap">
          <table className="acc-table">
            <thead><tr><th colSpan={4}>{a.account} — {a.label}</th><th className="right">Débit</th><th className="right">Crédit</th><th className="right">Solde</th></tr></thead>
            <tbody>
              <tr className="acc-sub"><td colSpan={4}>Solde initial</td><td /><td /><td className="right mono">{balanceText(a.opening)}</td></tr>
              {a.lines.map((l, i) => (
                <tr key={i}><td className="mono">{dateFr(l.date)}</td><td className="mono">{l.journal}</td><td className="mono">{l.piece ?? '—'}</td><td>{l.label}</td>
                  <td className="right mono">{blank(l.debit)}</td><td className="right mono">{blank(l.credit)}</td><td className="right mono">{balanceText(l.balance)}</td></tr>
              ))}
              <tr className="acc-total"><td colSpan={4}>Mouvements de la période · solde final</td><td className="right mono">{amt(a.debit)}</td><td className="right mono">{amt(a.credit)}</td><td className="right mono">{balanceText(a.closing)}</td></tr>
            </tbody>
          </table>
        </div>
      ))}
    </div>
  )
}

const balanceText = (c: number) => (c === 0 ? '0,00' : `${amt(Math.abs(c))} ${c > 0 ? 'D' : 'C'}`)

export function TrialBalance({ trial }: { trial: Trial }) {
  const t = trial.totals
  return (
    <div className="table-wrap">
      <div className={`acc-flag ${trial.balanced ? 'ok' : 'bad'}`}>{trial.balanced ? 'Balance équilibrée' : 'Balance DÉSÉQUILIBRÉE'}</div>
      <table className="acc-table">
        <thead>
          <tr><th rowSpan={2}>Compte</th><th rowSpan={2}>Intitulé</th><th colSpan={2} className="center">Ouverture</th><th colSpan={2} className="center">Mouvements</th><th colSpan={2} className="center">Soldes</th></tr>
          <tr><th className="right">Débit</th><th className="right">Crédit</th><th className="right">Débit</th><th className="right">Crédit</th><th className="right">Débiteur</th><th className="right">Créditeur</th></tr>
        </thead>
        <tbody>
          {trial.rows.map(r => (
            <tr key={r.account}><td className="mono">{r.account}</td><td>{r.label}</td>
              <td className="right mono">{blank(r.openingDebit)}</td><td className="right mono">{blank(r.openingCredit)}</td>
              <td className="right mono">{blank(r.debit)}</td><td className="right mono">{blank(r.credit)}</td>
              <td className="right mono">{blank(r.closingDebit)}</td><td className="right mono">{blank(r.closingCredit)}</td></tr>
          ))}
          <tr className="acc-total"><td colSpan={2}>TOTAL</td><td className="right mono">{amt(t.openingDebit)}</td><td className="right mono">{amt(t.openingCredit)}</td>
            <td className="right mono">{amt(t.debit)}</td><td className="right mono">{amt(t.credit)}</td><td className="right mono">{amt(t.closingDebit)}</td><td className="right mono">{amt(t.closingCredit)}</td></tr>
        </tbody>
      </table>
    </div>
  )
}

export function VatView({ vat }: { vat: Vat }) {
  const part = (title: string, rows: VatRow[], total: number) => (
    <table className="acc-table" style={{ marginBottom: 14 }}>
      <thead><tr><th colSpan={4}>{title}</th><th className="right">Base HT</th><th className="right">TVA</th></tr></thead>
      <tbody>
        {rows.map((r, i) => <tr key={i}><td className="mono">{dateFr(r.date)}</td><td className="mono">{r.piece ?? '—'}</td><td className="mono">{r.account}</td><td>{r.label}</td><td className="right mono">{amt(r.base)}</td><td className="right mono">{amt(r.vat)}</td></tr>)}
        {!rows.length && <tr><td colSpan={6} className="muted small">Aucune opération.</td></tr>}
        <tr className="acc-total"><td colSpan={5}>Total</td><td className="right mono">{amt(total)}</td></tr>
      </tbody>
    </table>
  )
  const t = vat.totals
  return (
    <div className="table-wrap">
      {part('TVA collectée', vat.collected, t.collected)}
      {part('TVA déductible sur achats et services', vat.deductiblePurchases, t.deductiblePurchases)}
      {part('TVA déductible sur immobilisations', vat.deductibleAssets, t.deductibleAssets)}
      <table className="acc-table"><tbody>
        <tr><td>TVA collectée</td><td className="right mono">{amt(t.collected)}</td></tr>
        <tr><td>− TVA déductible (achats, services et immobilisations)</td><td className="right mono">{amt(t.deductiblePurchases + t.deductibleAssets)}</td></tr>
        <tr className="acc-total"><td>{t.net >= 0 ? 'TVA nette due' : 'Crédit de TVA à reporter'}</td><td className="right mono">{amt(Math.abs(t.net))}</td></tr>
      </tbody></table>
      <p className="tiny muted">Aucun crédit antérieur ni régularisation n’est pris en compte s’il n’a pas été fourni.</p>
    </div>
  )
}

export function StatementsView({ s, currency }: { s: Statements; currency: string }) {
  const lines = (list: StatementLine[]) => list.map(l => (
    <tr key={l.code} className={l.total ? 'acc-total' : ''}><td className="mono">{l.code}</td><td>{l.label}</td><td className="right mono">{amt(l.amount)}</td></tr>
  ))
  const bs = s.balanceSheet
  return (
    <div className="stack">
      <div className="acc-grid2">
        <div className="table-wrap">
          <table className="acc-table">
            <thead><tr><th colSpan={2}>Bilan — Actif ({currency})</th><th className="right">Brut</th><th className="right">Amort.</th><th className="right">Net</th></tr></thead>
            <tbody>
              {bs.assets.map(l => <tr key={l.code}><td className="mono">{l.code}</td><td>{l.label}</td><td className="right mono">{amt(l.gross)}</td><td className="right mono">{blank(l.depreciation)}</td><td className="right mono">{amt(l.net)}</td></tr>)}
              <tr className="acc-total"><td colSpan={4}>Total actif</td><td className="right mono">{amt(bs.totalAssets)}</td></tr>
            </tbody>
          </table>
        </div>
        <div className="table-wrap">
          <table className="acc-table">
            <thead><tr><th colSpan={2}>Bilan — Passif ({currency})</th><th className="right">Net</th></tr></thead>
            <tbody>{lines(bs.liabilities)}<tr className="acc-total"><td colSpan={2}>Total passif</td><td className="right mono">{amt(bs.totalLiabilities)}</td></tr></tbody>
          </table>
        </div>
      </div>
      <div className="acc-grid2">
        <div className="table-wrap"><table className="acc-table"><thead><tr><th colSpan={3}>Compte de résultat</th></tr></thead><tbody>{lines(s.income.lines.filter(l => l.amount !== 0 || l.total))}</tbody></table>
          <p className="tiny muted">Lignes sans montant masquées. Résultat présenté avant impôt sur les bénéfices (non fourni, non calculé).</p></div>
        <div className="table-wrap"><table className="acc-table"><thead><tr><th colSpan={3}>Tableau des flux de trésorerie (méthode directe)</th></tr></thead><tbody>{lines(s.cashFlow.lines)}</tbody></table>
          <p className="tiny muted">Établi à partir des seuls mouvements de banque et de caisse, dans la mesure permise par les données.</p></div>
      </div>
    </div>
  )
}

export function ControlsView({ controls }: { controls: Control[] }) {
  const order = { error: 0, warning: 1, info: 2 }
  const sorted = [...controls].sort((a, b) => order[a.level] - order[b.level])
  return (
    <div className="card">{sorted.map((c, i) => {
      const [label, tone] = LEVEL[c.level]!
      return <div key={i} className="list-row"><span className={`badge ${tone}`}>{label}</span><span className="grow small">{c.opRef && c.opRef !== 'TVA' ? <b>{c.opRef === 'AN' ? 'Ouverture' : `Op. ${c.opRef}`} · </b> : null}{c.message}</span></div>
    })}</div>
  )
}

export function StocksView({ stocks }: { stocks: Stock[] }) {
  if (!stocks.length) return <div className="empty">Aucun stock dans ce traitement.</div>
  const sum = (f: (s: Stock) => number) => stocks.reduce((x, s) => x + f(s), 0)
  return (
    <div className="table-wrap"><table className="acc-table">
      <thead><tr><th>Stock</th><th>Compte</th><th className="right">Stock initial</th><th className="right">Achats du mois (HT)</th><th className="right">Stock final</th><th className="right">Consommation</th><th className="right">Variation (SI − SF)</th></tr></thead>
      <tbody>
        {stocks.map(s => <tr key={s.label}><td>{s.label}</td><td className="mono">{s.account}</td><td className="right mono">{amt(s.opening)}</td><td className="right mono">{amt(s.purchases)}</td><td className="right mono">{s.closing === null ? '—' : amt(s.closing)}</td><td className="right mono">{amt(s.consumption)}</td><td className="right mono">{amt(s.variation)}</td></tr>)}
        <tr className="acc-total"><td colSpan={2}>Total</td><td className="right mono">{amt(sum(s => s.opening))}</td><td className="right mono">{amt(sum(s => s.purchases))}</td><td className="right mono">{amt(sum(s => s.closing ?? 0))}</td><td className="right mono">{amt(sum(s => s.consumption))}</td><td className="right mono">{amt(sum(s => s.variation))}</td></tr>
      </tbody>
    </table><p className="tiny muted">Inventaire intermittent : consommation = stock initial + achats − stock final. Variation négative = stockage (diminue les charges).</p></div>
  )
}

export function AssetsView({ assets }: { assets: Asset[] }) {
  if (!assets.length) return <div className="empty">Aucune immobilisation dans ce traitement.</div>
  const sum = (f: (a: Asset) => number) => assets.reduce((x, a) => x + f(a), 0)
  return (
    <div className="table-wrap"><table className="acc-table">
      <thead><tr><th>Immobilisation</th><th>Comptes</th><th>Durée</th><th className="right">Coût d’acquisition</th><th className="right">Amort. antérieurs</th><th className="right">Dotation du mois</th><th className="right">Amort. cumulés</th><th className="right">VNC</th></tr></thead>
      <tbody>
        {assets.map(a => <tr key={a.label}><td>{a.label}{a.serviceDate && <div className="tiny muted">mise en service {dateFr(a.serviceDate)}</div>}</td><td className="mono">{a.account} / {a.depreciationAccount}</td><td>{a.lifeYears ? `${a.lifeYears} ans` : '—'}</td>
          <td className="right mono">{amt(a.gross)}</td><td className="right mono">{amt(a.priorDepreciation)}</td><td className="right mono">{amt(a.dotation)}</td><td className="right mono">{amt(a.cumulative)}</td><td className="right mono">{amt(a.netBookValue)}</td></tr>)}
        <tr className="acc-total"><td colSpan={3}>Total</td><td className="right mono">{amt(sum(a => a.gross))}</td><td className="right mono">{amt(sum(a => a.priorDepreciation))}</td><td className="right mono">{amt(sum(a => a.dotation))}</td><td className="right mono">{amt(sum(a => a.cumulative))}</td><td className="right mono">{amt(sum(a => a.netBookValue))}</td></tr>
      </tbody>
    </table><p className="tiny muted">Linéaire, sans valeur résiduelle ; mois complet sauf mise en service en cours de mois.</p></div>
  )
}

export function PayrollView({ payroll, currency }: { payroll: Payroll | null; currency: string }) {
  if (!payroll) return <div className="empty">Pas de paie dans ce traitement.</div>
  const rows: Array<[string, number, string]> = [
    ['Salaires bruts (charge, 661)', payroll.gross, 'Débit'], ['Retenue fiscale sur salaires (dette, 447)', payroll.incomeTax, 'Crédit'],
    ['Cotisations salariales (dette, 431)', payroll.employeeSocial, 'Crédit'], ['Salaires nets à payer (422)', payroll.net, 'Crédit'],
    ['Cotisations patronales (charge 664 / dette 431)', payroll.employerSocial, 'Débit / Crédit'], ['Salaires nets payés par banque', payroll.netPaid, '422 / 521'],
    ['Reste dû au personnel', payroll.net - payroll.netPaid, '422'], ['Dettes sociales et fiscales de la paie restant dues', payroll.incomeTax + payroll.employeeSocial + payroll.employerSocial, '447 + 431'],
  ]
  return (
    <div className="table-wrap"><table className="acc-table">
      <thead><tr><th>Élément</th><th>Sens</th><th className="right">Montant ({currency})</th></tr></thead>
      <tbody>{rows.map(([l, v, s]) => <tr key={l}><td>{l}</td><td className="small muted">{s}</td><td className="right mono">{amt(v)}</td></tr>)}</tbody>
    </table>{payroll.rateMicro && <p className="tiny muted">Montants fournis en {payroll.currency}, convertis au cours de {(payroll.rateMicro / 1e6).toLocaleString('fr-FR')} ; taux légaux non recalculés.</p>}</div>
  )
}

/** The report of the accounting agent, shown inside the chat. */
export function AccountingReport({ report }: { report: any }) {
  const h = report.header
  const cur = h.currency as string
  return (
    <div className="acc-report">
      <div className="acc-report-head">
        <div><div className="eyebrow">Rapport comptable provisoire</div><b>{h.title}</b>{h.period && <span className="muted"> · {h.period}</span>}</div>
        <span className={`badge ${h.classification === 'model' ? 'green' : 'neutral'}`}>{h.classification === 'model' ? `IA de décision : ${h.model}` : 'Classement par règles'}</span>
      </div>
      <Tabs tabs={['Rapport', 'Opérations', 'Journal', 'Grand livre', 'Balance', 'TVA', 'Stocks', 'Immobilisations', 'Paie', 'États financiers', 'Contrôle interne']}>
        {tab => {
          switch (tab) {
            case 'Rapport': return (
              <div className="stack">
                <div className="acc-kpis">{report.management.kpis.map((k: { label: string; amount: number }) => <div key={k.label} className="acc-kpi"><span className="tiny muted">{k.label}</span><b className="mono">{amt(k.amount)}</b><span className="tiny muted">{cur}</span></div>)}</div>
                <div><div className="eyebrow">Principaux risques financiers</div><ul className="small">{report.management.risks.map((r: string) => <li key={r}>{r}</li>)}</ul></div>
                <div><div className="eyebrow">Recommandations de gestion</div><ul className="small">{report.management.recommendations.map((r: string) => <li key={r}>{r}</li>)}</ul></div>
                {h.rates.length > 0 && <div className="small muted">Taux appliqués : {h.rates.map((r: { date: string; currency: string; rate: string }) => `${dateFr(r.date)} 1 ${r.currency} = ${r.rate}`).join(' · ')}</div>}
                <div className="tiny muted">{h.disclaimer}</div>
                {h.sources.map((s: string) => <div key={s} className="tiny muted">Source : {s}</div>)}
              </div>
            )
            case 'Opérations': return (
              <div className="table-wrap"><table className="acc-table">
                <thead><tr><th>Op.</th><th>Date</th><th>Opération</th><th>Nature retenue</th><th>Règles / IA</th><th className="right">Confiance</th><th>État</th></tr></thead>
                <tbody>{report.operations.map((o: any) => (
                  <tr key={o.ref}><td className="mono">{o.ref}</td><td className="mono">{dateFr(o.date)}</td><td>{o.title}{o.piece && <div className="tiny muted">{o.piece}{o.counterparty ? ` · ${o.counterparty}` : ''}</div>}</td>
                    <td className="small">{o.typeLabel}{o.nature !== 'sans_objet' && <div className="tiny muted">{o.natureLabel}</div>}</td>
                    <td className="small">{o.agreed === null ? <span className="muted">règles seules</span> : o.agreed ? <span className="badge green">d’accord{o.modelProbability ? ` ${Math.round(o.modelProbability * 100)} %` : ''}</span> : <span className="badge alert">divergent : IA « {o.model} »</span>}</td>
                    <td className="right mono" title={o.confidence?.criteria.map((c: any) => `${c.label} ${c.points}/${c.max}`).join('\n')}>{o.confidence ? `${o.confidence.score} %` : '—'}<div className="tiny muted">{o.confidence?.band}</div></td>
                    <td>{o.status === 'pending' ? <span className="badge alert">En attente</span> : o.status === 'proposed' ? <span className="badge neutral">Proposée</span> : <span className="badge reject">Non comptabilisée</span>}</td></tr>
                ))}</tbody>
              </table></div>
            )
            case 'Journal': return <JournalTable entries={report.journal} />
            case 'Grand livre': return <LedgerView ledger={report.ledger} />
            case 'Balance': return <TrialBalance trial={report.trialBalance} />
            case 'TVA': return <VatView vat={report.vat} />
            case 'Stocks': return <StocksView stocks={report.stocks} />
            case 'Immobilisations': return <AssetsView assets={report.assets} />
            case 'Paie': return <PayrollView payroll={report.payroll} currency={cur} />
            case 'États financiers': return <StatementsView s={report.statements} currency={cur} />
            default: return <ControlsView controls={report.controls} />
          }
        }}
      </Tabs>
    </div>
  )
}
