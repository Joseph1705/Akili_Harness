/**
 * The accounting agent end to end: the dossier pasted in a chat session becomes proposed entries and a report;
 * a person validates, corrects, rejects or reverses; roles and organizations stay apart. The decision model is a
 * local fake OpenRouter: no test depends on a real model's answer.
 */
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { readFileSync } from 'node:fs'
import { afterEach, describe, expect, it } from 'vitest'
import { as, createTestApp, login, onboardedOwner, type TestContext } from './helpers.js'

const TEXT = readFileSync(new URL('../../../fixtures/accounting/katanga-mars-2026.md', import.meta.url), 'utf8')
const C = (units: number) => Math.round(units * 100)

let t: TestContext | undefined
let server: Server | undefined
afterEach(async () => { await t?.close(); t = undefined; await new Promise<void>(r => (server ? server.close(() => r()) : r())); server = undefined })

/** A fake OpenRouter /decisions that answers like a model agreeing with an accountant. */
async function fakeDecider() {
  const requests: Array<Record<string, any>> = []
  const truth: Record<string, string> = {
    1: 'achat_immobilisation', 2: 'achat_stock', 3: 'achat_stock', 4: 'vente', 5: 'encaissement_client', 6: 'paiement_fournisseur', 7: 'encaissement_client',
    8: 'achat_service', 9: 'remboursement_emprunt', 10: 'vente', 11: 'frais_bancaires', 12: 'paie', 13: 'inventaire', 14: 'amortissements',
  }
  const natures: Record<string, string> = { 1: 'immobilisation_transport', 2: 'stock_carburant', 3: 'stock_pieces', 8: 'service_entretien' }
  server = createServer((req, res) => {
    let raw = ''
    req.on('data', c => { raw += c })
    req.on('end', () => {
      const body = JSON.parse(raw)
      requests.push(body)
      const answers: Record<string, unknown> = {}
      for (const key of Object.keys(body.questions)) {
        const [, ref, kind] = key.split('_')
        const choice = kind === 'type' ? truth[ref!] : natures[ref!] ?? 'sans_objet'
        answers[key] = { type: 'choice', choice, probabilities: { [choice!]: 0.96 } }
      }
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ model: body.model, answers, usage: { input_tokens: 3000, output_tokens: 0, cost: 0 } }))
    })
  })
  await new Promise<void>(r => server!.listen(0, '127.0.0.1', r))
  return { requests, url: `http://127.0.0.1:${(server!.address() as AddressInfo).port}` }
}

async function setup() {
  const fake = await fakeDecider()
  t = await createTestApp({ OPENROUTER_API_KEY: 'sk-or-test-0000000000', OPENROUTER_BASE_URL: fake.url, AKILI_OPENROUTER_DECIDER_MODEL: 'perplexity/pplx-decider-v1.3:free' })
  const o = await onboardedOwner(t, 'expert@example.cd', 'Cabinet Mwamba Expertise (fictif)')
  const agent = (await o.call('POST', '/api/agents', { packId: 'comptabilite-ohada', name: 'Agent Comptable OHADA' }))
  expect(agent.statusCode, agent.body).toBe(200)
  const session = (await o.call('POST', '/api/sessions', { title: 'Katanga mars 2026', agentId: agent.json().agent.id })).json().session.id as string
  const ask = (text: string) => o.call('POST', `/api/sessions/${session}/messages`, { text })
  return { o, fake, ask, session }
}

const enableAi = async (o: Awaited<ReturnType<typeof onboardedOwner>>) => {
  expect((await o.call('PUT', '/api/ai/settings', { enabled: true, mode: 'external', use_for_extraction: true, use_for_chat: true, monthly_token_limit: null })).statusCode).toBe(200)
  await o.call('POST', '/api/orgs/current/consents', { type: 'external_model', granted: true })
}

describe('accounting agent in the chat', () => {
  it('turns the pasted dossier into a full provisional report with rules only while AI is off (nothing leaves)', async () => {
    const { ask, fake } = await setup()
    const res = await ask(TEXT)
    expect(res.statusCode, res.body).toBe(200)
    const { reply } = res.json()
    expect(fake.requests).toHaveLength(0)
    expect(reply.report.header.classification).toBe('rules')
    expect(reply.report.trialBalance.balanced).toBe(true)
    expect(reply.report.statements.income.result).toBe(C(294_983_333.34))
    expect(reply.report.vat.totals.net).toBe(-C(17_526_400))
    expect(reply.text).toMatch(/en attente de validation/i)
    expect(reply.text).toMatch(/règles/i)
  })

  it('asks the decision model once when AI is enabled with consent, and records the run', async () => {
    const { o, ask, fake } = await setup()
    await enableAi(o)
    const { reply } = (await ask(TEXT)).json()
    expect(fake.requests).toHaveLength(1)
    expect(fake.requests[0]!.model).toBe('perplexity/pplx-decider-v1.3:free')
    expect(reply.report.header.classification).toBe('model')
    expect(reply.report.operations.every((op: { agreed: boolean }) => op.agreed === true)).toBe(true)
    const runs = await t!.db.all<{ purpose: string; status: string }>("SELECT purpose, status FROM ai_runs WHERE purpose = 'accounting'")
    expect(runs).toEqual([{ purpose: 'accounting', status: 'ok' }])
  })

  it('stores the proposals in a dossier; re-sending the same dossier replaces the unvalidated batch', async () => {
    const { o, ask } = await setup()
    await ask(TEXT)
    await ask(TEXT)
    const dossiers = (await o.call('GET', '/api/accounting/dossiers')).json().dossiers
    expect(dossiers).toHaveLength(1)
    expect(dossiers[0].name).toBe('KATANGA MINING LOGISTICS SA')
    const entries = (await o.call('GET', `/api/accounting/dossiers/${dossiers[0].id}/entries`)).json().entries
    expect(entries.filter((e: { status: string }) => e.status === 'proposed')).toHaveLength(entries.filter((e: { status: string }) => e.status !== 'rejected').length)
    const books = (await o.call('GET', `/api/accounting/dossiers/${dossiers[0].id}/books`)).json()
    expect(books.trialBalance.balanced).toBe(true)
    expect(books.ledger.find((a: { account: string }) => a.account === '521').closing).toBe(C(943_072_160))
  })

  it('lets the expert validate, refuses changes to a validated entry, and reverses it with a contrepassation', async () => {
    const { o, ask } = await setup()
    await ask(TEXT)
    const dossier = (await o.call('GET', '/api/accounting/dossiers')).json().dossiers[0]
    const entries = (await o.call('GET', `/api/accounting/dossiers/${dossier.id}/entries`)).json().entries
    const bankFees = entries.find((e: { op_ref: string }) => e.op_ref === '11')
    expect((await o.call('POST', `/api/accounting/entries/${bankFees.id}/validate`)).statusCode).toBe(200)
    const edit = await o.call('PUT', `/api/accounting/entries/${bankFees.id}`, { lines: bankFees.lines })
    expect(edit.statusCode).toBe(409)
    expect(await t!.db.run('UPDATE acc_entry_lines SET debit_cents = 1 WHERE entry_id = ?', bankFees.id).catch(() => 'refused')).toBe('refused')
    const rev = await o.call('POST', `/api/accounting/entries/${bankFees.id}/reverse`, { date: '2026-03-31' })
    expect(rev.statusCode, rev.body).toBe(200)
    const after = (await o.call('GET', `/api/accounting/dossiers/${dossier.id}/entries`)).json().entries
    expect(after.find((e: { id: string }) => e.id === bankFees.id).status).toBe('reversed')
    const reversal = after.find((e: { reversal_of: string | null }) => e.reversal_of === bankFees.id)
    expect(reversal.status).toBe('validated')
    expect(reversal.lines.map((l: { account: string; debit: number; credit: number }) => [l.account, l.debit, l.credit])).toEqual([['631', 0, C(1_200_000)], ['521', C(1_200_000), 0]])
    const audit = await t!.db.all<{ action: string }>("SELECT action FROM audit_log WHERE action LIKE 'accounting.%' ORDER BY id")
    expect(audit.map(a => a.action)).toEqual(expect.arrayContaining(['accounting.batch_processed', 'accounting.entry_validated', 'accounting.entry_reversed']))
  })

  it('accepts a balanced correction, refuses an unbalanced one, and learns the corrected account for that supplier', async () => {
    const { o, ask } = await setup()
    await ask(TEXT)
    const dossier = (await o.call('GET', '/api/accounting/dossiers')).json().dossiers[0]
    const entries = (await o.call('GET', `/api/accounting/dossiers/${dossier.id}/entries`)).json().entries
    const maintenance = entries.find((e: { op_ref: string; journal: string }) => e.op_ref === '8' && e.journal === 'AC')
    const lines = maintenance.lines.map((l: Record<string, unknown>) => ({ account: l.account, label: l.label, debit: l.debit, credit: l.credit }))
    const unbalanced = await o.call('PUT', `/api/accounting/entries/${maintenance.id}`, { lines: [{ ...lines[0], debit: lines[0].debit + 1 }, ...lines.slice(1)] })
    expect(unbalanced.statusCode).toBe(400)
    expect(unbalanced.json().message).toMatch(/équilibr/i)
    const fixed = await o.call('PUT', `/api/accounting/entries/${maintenance.id}`, { lines: [{ ...lines[0], account: '6242' }, ...lines.slice(1)] })
    expect(fixed.statusCode, fixed.body).toBe(200)
    const rules = await t!.db.all<{ counterparty: string; account: string }>('SELECT counterparty, account FROM acc_learned_rules')
    expect(rules).toEqual([{ counterparty: 'Atelier Mécanique du Katanga SARL', account: '6242' }])
    // Next time, the same supplier's charge goes to the learned account, marked as such.
    const again = (await ask(TEXT)).json().reply
    const op8 = again.report.journal.find((e: { opRef: string; journal: string }) => e.opRef === '8' && e.journal === 'AC')
    expect(op8.lines[0].account).toBe('6242')
    expect(JSON.stringify(op8.notes)).toMatch(/apprise/)
  })

  it('keeps validation for the expert roles and the data inside its organization', async () => {
    const { o, ask } = await setup()
    await ask(TEXT)
    const dossier = (await o.call('GET', '/api/accounting/dossiers')).json().dossiers[0]
    const entry = (await o.call('GET', `/api/accounting/dossiers/${dossier.id}/entries`)).json().entries[0]
    await o.call('POST', '/api/orgs/current/members', { email: 'collab@example.cd', role: 'operator' })
    await o.call('POST', '/api/orgs/current/members', { email: 'client@example.cd', role: 'reader' })
    const collab = as(t!, await login(t!, 'collab@example.cd'))
    const client = as(t!, await login(t!, 'client@example.cd'))
    expect((await collab('POST', `/api/accounting/entries/${entry.id}/validate`)).statusCode).toBe(403)
    expect((await client('POST', `/api/accounting/entries/${entry.id}/validate`)).statusCode).toBe(403)
    expect((await client('GET', `/api/accounting/dossiers/${dossier.id}/books`)).statusCode).toBe(200)
    const other = await onboardedOwner(t!, 'autre@example.cd', 'Autre cabinet (fictif)')
    expect((await other.call('GET', `/api/accounting/dossiers/${dossier.id}/entries`)).statusCode).toBe(404)
    expect((await other.call('POST', `/api/accounting/entries/${entry.id}/validate`)).statusCode).toBe(404)
    expect((await other.call('GET', '/api/accounting/dossiers')).json().dossiers).toHaveLength(0)
  })

  it('exports the trial balance as CSV and Excel, and serves the dashboard from the stored entries', async () => {
    const { o, ask } = await setup()
    await ask(TEXT)
    const dossier = (await o.call('GET', '/api/accounting/dossiers')).json().dossiers[0]
    const csv = await o.call('GET', `/api/accounting/dossiers/${dossier.id}/export?kind=balance&format=csv`)
    expect(csv.statusCode).toBe(200)
    expect(csv.headers['content-type']).toMatch(/text\/csv/)
    expect(csv.body).toContain('521;Banques locales')
    const xlsx = await o.call('GET', `/api/accounting/dossiers/${dossier.id}/export?kind=journal&format=xlsx`)
    expect(xlsx.statusCode).toBe(200)
    expect(xlsx.rawPayload.subarray(0, 2).toString()).toBe('PK')
    const dash = (await o.call('GET', `/api/accounting/dossiers/${dossier.id}/dashboard`)).json()
    expect(dash.financial.revenue).toBe(C(789_350_000))
    expect(dash.production.proposed).toBeGreaterThan(20)
    expect(dash.production.validated).toBe(0)
  })

  it('answers a one-line operation and explains what is missing in a bad one', async () => {
    const { ask } = await setup()
    const ok = (await ask('Achat de fournitures de bureau pour 116 CDF TTC le 12/03/2026, TVA de 16 % applicable et récupérable, payé en espèces.')).json().reply
    expect(ok.report.journal.map((e: { journal: string }) => e.journal)).toEqual(['AC', 'CA'])
    const bad = (await ask('Facture fournisseur F-13 : achat de pièces détachées, TVA 16 %, à crédit.')).json().reply
    expect(bad.report.controls.some((c: { message: string }) => /montant/i.test(c.message))).toBe(true)
  })
})
