/**
 * WhatsApp linked by QR code, Gmail read for tickets, the queue of tickets and the invoice made of them, OpenRouter
 * reading the messages, and the health screen. WhatsApp is a stand-in driver (no network); Google and the model are
 * local fake servers. All data is fictitious (rule 4).
 */
import { randomUUID } from 'node:crypto'
import { afterEach, describe, expect, it } from 'vitest'
import type { WaDriver, WaHandlers } from '../src/connectors/whatsapp-link.js'
import { drainJobs } from '../src/jobs.js'
import { createTestApp, eventually, readyOrg, type TestContext } from './helpers.js'
import { leaked, startFakeOpenAi } from './fakes/llm.js'
import { startFakeGoogle, type FakeGoogle } from './fakes/services.js'

let t: TestContext | undefined
const closers: Array<() => Promise<void>> = []
afterEach(async () => { await t?.close(); t = undefined; while (closers.length) await closers.pop()!() })

const key = () => ({ 'idempotency-key': randomUUID() })
type Org = Awaited<ReturnType<typeof readyOrg>>

/** WhatsApp Web stand-in: the test plays the phone (QR scanned, messages received, device removed). */
class FakeWhatsApp implements WaDriver {
  connections: Array<{ saved: string | null; save: (s: string) => Promise<void>; on: WaHandlers; ended: boolean; loggedOut: boolean }> = []
  async connect(saved: string | null, save: (s: string) => Promise<void>, on: WaHandlers) {
    const c = { saved, save, on, ended: false, loggedOut: false }
    this.connections.push(c)
    return { end: () => { c.ended = true }, logout: async () => { c.loggedOut = true } }
  }
  get last() { return this.connections.at(-1)! }
  /** Scan the QR code: WhatsApp pairs, asks for a restart, then the link opens. */
  async scan(phone = '243970000000') {
    await this.last.save(JSON.stringify({ creds: { me: { id: `${phone}:1@s.whatsapp.net` } }, keys: {} }))
    this.last.on.close({ loggedOut: false, restartRequired: true, paired: true, reason: 'code 515' })
    await eventually(async () => this.connections.length >= 2)
    this.last.on.open(phone)
  }
  receive(text: string, id = randomUUID(), sender = '243970000001') {
    this.last.on.message({ id, chat: `${sender}@s.whatsapp.net`, sender: `${sender}@s.whatsapp.net`, senderName: 'Chauffeur (fictif)', text, at: new Date() })
  }
}

/** A transport contract priced by the tonne (CTR080 / BC-0080), on top of the fixture clients. */
async function tonneContract(o: Org) {
  const client = (await o.call('POST', '/api/clients', { name: 'Mutanda Transport SARL (fictif)', nif: 'D4567890Q', vat_applicable: true })).json().client
  const res = await o.call('POST', `/api/clients/${client.id}/contracts`, {
    reference: 'CTR080', po_number: 'BC-0080', currency: 'USD', payment_terms_days: 30,
    rates: [{ code: 'TRA-T', label: 'Transport de minerai', unit: 'tonne', unit_price: '4.50' }, { code: 'ATT', label: 'Attente camion', unit: 'heure', unit_price: '20.00' }],
  })
  expect(res.statusCode, res.body).toBe(200)
  return { clientId: client.id as string }
}

async function linked(env: Record<string, string> = {}, credits = 20) {
  const wa = new FakeWhatsApp()
  t = await createTestApp(env, { whatsappDriver: wa })
  const o = await readyOrg(t, 'owner@example.cd', credits)
  await tonneContract(o)
  expect((await o.call('POST', '/api/connectors/whatsapp/start', {})).statusCode).toBe(200)
  await wa.scan()
  return { wa, o }
}

const messagesStored = (n: number) => eventually(async () => ((await t!.db.get<{ n: number }>('SELECT count(*)::int AS n FROM inbound_messages'))!.n >= n))

describe('WhatsApp linked by QR code, from the application', () => {
  it('shows the QR code to an administrator, links after the scan, keeps the session encrypted', async () => {
    const wa = new FakeWhatsApp()
    t = await createTestApp({}, { whatsappDriver: wa })
    const o = await readyOrg(t)
    expect((await o.call('GET', '/api/connectors/whatsapp')).json().link.status).toBe('disconnected')
    expect((await o.call('POST', '/api/connectors/whatsapp/start', {})).json().link.status).toBe('starting')
    wa.last.on.qr('2@fictif-qr-reference,abc,def')
    const waiting = (await o.call('GET', '/api/connectors/whatsapp')).json().link
    expect(waiting.status).toBe('qr')
    expect(waiting.qr_svg).toContain('<svg')
    // Asking again while a QR code waits does not open a second connection.
    await o.call('POST', '/api/connectors/whatsapp/start', {})
    expect(wa.connections).toHaveLength(1)

    await wa.scan('243970000000')
    const open = (await o.call('GET', '/api/connectors/whatsapp')).json().link
    expect(open).toMatchObject({ status: 'connected', phone: '243970000000', qr_svg: null })
    // The restart after the scan reuses the session the scan produced; at rest it is encrypted.
    expect(wa.connections[1]!.saved).toContain('243970000000:1@s.whatsapp.net')
    const row = (await t.db.get<{ state: Buffer }>('SELECT state FROM whatsapp_sessions'))!
    expect(row.state.toString('latin1')).not.toContain('243970000000')
    expect((await t.db.all("SELECT action FROM audit_log WHERE action LIKE 'connector.whatsapp%'")).map(r => r.action)).toEqual(['connector.whatsapp_started', 'connector.whatsapp_started'])
  })

  it('lets the QR code expire, and "Réinitialiser" gives a new one from scratch', async () => {
    const wa = new FakeWhatsApp()
    t = await createTestApp({}, { whatsappDriver: wa })
    const o = await readyOrg(t)
    await o.call('POST', '/api/connectors/whatsapp/start', {})
    wa.last.on.qr('2@first')
    wa.last.on.close({ loggedOut: false, restartRequired: false, paired: false, reason: 'code 408' })
    await eventually(async () => (await o.call('GET', '/api/connectors/whatsapp')).json().link.status === 'expired')
    expect((await o.call('GET', '/api/connectors/whatsapp')).json().link.last_error).toContain('pas été scanné à temps')

    const reset = (await o.call('POST', '/api/connectors/whatsapp/reset', {})).json().link
    expect(reset.status).toBe('starting')
    expect(wa.connections).toHaveLength(2)
    expect(wa.connections[1]!.saved).toBeNull()
    wa.last.on.qr('2@second')
    expect((await o.call('GET', '/api/connectors/whatsapp')).json().link.qr_svg).toContain('<svg')
  })

  it('resets a working link: the device is logged out, the session erased, a new QR code shown', async () => {
    const { wa, o } = await linked()
    const before = wa.last
    await o.call('POST', '/api/connectors/whatsapp/reset', {})
    expect(before.loggedOut).toBe(true)
    expect(before.ended).toBe(true)
    expect(wa.last.saved).toBeNull()
    expect((await t!.db.get('SELECT state, phone FROM whatsapp_sessions'))).toMatchObject({ state: null, phone: null })
    // A late event from the old link changes nothing.
    before.on.open('243999999999')
    expect((await o.call('GET', '/api/connectors/whatsapp')).json().link.status).toBe('starting')
  })

  it('forgets the session when the phone removes the device, and retries a lost connection', async () => {
    const wa = new FakeWhatsApp()
    t = await createTestApp({}, { whatsappDriver: wa })
    // Retries come at once in tests.
    ;(t.app.whatsapp as unknown as { retryDelayMs: () => number }).retryDelayMs = () => 1
    const o = await readyOrg(t)
    await o.call('POST', '/api/connectors/whatsapp/start', {})
    await wa.scan()
    wa.last.on.close({ loggedOut: false, restartRequired: false, paired: true, reason: 'code 428' })
    await eventually(async () => wa.connections.length === 3)
    expect(wa.last.saved).toContain('creds')
    wa.last.on.open('243970000000')
    wa.last.on.close({ loggedOut: true, restartRequired: false, paired: true, reason: 'code 401' })
    await eventually(async () => (await o.call('GET', '/api/connectors/whatsapp')).json().link.status === 'disconnected')
    expect((await o.call('GET', '/api/connectors/whatsapp')).json().link.last_error).toContain('déconnecté depuis le téléphone')
    expect((await t.db.get('SELECT state FROM whatsapp_sessions'))).toMatchObject({ state: null })
  })

  it('reads messages into tickets: once each, small talk set aside, nothing ever sent back', async () => {
    const { wa, o } = await linked()
    const id = randomUUID()
    wa.receive('Contrat CTR080, camion T80, 180 tonnes, ticket TK100, job J010', id)
    wa.receive('Contrat CTR080, camion T80, 180 tonnes, ticket TK100, job J010', id) // delivered twice by WhatsApp
    wa.receive('Bonjour patron, on se voit demain ?')
    await messagesStored(2)
    await drainJobs(t!.app)
    const queue = (await o.call('GET', '/api/tickets')).json()
    expect(queue.counts).toEqual({ ready: 1 })
    expect(queue.tickets[0]).toMatchObject({
      ticket: 'TK100', truck: 'T80', tonnes: '180', job: 'J010', status: 'ready', rate_code: 'TRA-T', contract_reference: 'CTR080',
      client_name: 'Mutanda Transport SARL (fictif)', channel: 'whatsapp', sender_name: 'Chauffeur (fictif)', extraction_method: 'local', missing: [],
    })
    const set = (await o.call('GET', '/api/tickets/messages')).json().messages
    expect(set.map((m: { body: string; status: string }) => [m.body, m.status])).toEqual([['Bonjour patron, on se voit demain ?', 'ignored']])
    // No approval, no message: the link has no way to send.
    expect(await t!.db.all('SELECT 1 FROM action_approvals')).toEqual([])
    expect((await o.call('GET', '/api/connectors/whatsapp')).json().link.last_message_at).not.toBeNull()
  })
})

describe('the queue of tickets and the invoice made of them', () => {
  async function filled(credits = 20) {
    const ctx = await linked({}, credits)
    const { wa } = ctx
    const texts = [
      'Contrat CTR080 ticket TK101 camion T80 120 tonnes job J1 livraison du 27/11/2026',
      'Contrat CTR080 ticket TK102 camion T81 95,25 tonnes job J1 livraison du 28/11/2026',
      'ticket TK103 camion T82 50 tonnes job J2',
      'Contrat CTR080 ticket TK-101 camion T80 120 tonnes job J1',
      'Contrat BC-0932 ticket TK200 2 tonnes',
      // No "contrat" word: the code still finds the purchase-order number in the message.
      'bc-0080 ticket TK106 camion T84 10 tonnes job J3',
    ]
    // One after the other, as a driver sends them: the first TK101 is the original, the second its duplicate.
    for (const [i, text] of texts.entries()) { wa.receive(text); await messagesStored(i + 1); await drainJobs(t!.app) }
    const tickets = (await ctx.o.call('GET', '/api/tickets')).json().tickets as Array<{ id: string; ticket: string; status: string; missing: string[] }>
    const byNumber = (n: string, status?: string) => tickets.find(x => x.ticket === n && (!status || x.status === status))!
    return { ...ctx, tickets, byNumber }
  }

  it('sorts what was read: ready, to complete, duplicates; a person completes and the code decides again', async () => {
    const { o, byNumber } = await filled()
    expect(byNumber('TK101', 'ready')).toBeTruthy()
    expect(byNumber('TK-101')).toMatchObject({ status: 'duplicate' })
    expect(byNumber('TK106')).toMatchObject({ status: 'ready', contract_reference: 'CTR080', rate_code: 'TRA-T' })
    expect(byNumber('TK103')).toMatchObject({ status: 'needs_info', missing: ['contract', 'rate'] })
    // The fixture crane contract has three services and none in tonnes: the person must choose.
    expect(byNumber('TK200')).toMatchObject({ status: 'needs_info', missing: ['rate', 'truck', 'job'] })

    const contracts = (await o.call('GET', '/api/tickets')).json().contracts as Array<{ id: string; reference: string }>
    const ctr = contracts.find(c => c.reference === 'CTR080')!
    const patched = await o.call('PATCH', `/api/tickets/${byNumber('TK103').id}`, { contract_id: ctr.id })
    expect(patched.json().ticket).toMatchObject({ status: 'ready', rate_code: 'TRA-T', contract_reference: 'CTR080' })
    expect((await o.call('PATCH', `/api/tickets/${byNumber('TK103').id}`, { tonnes: '-4' })).statusCode).toBe(400)
    expect((await o.call('PATCH', `/api/tickets/${byNumber('TK200').id}`, { rate_code: 'GRU-25' })).json().ticket.status).toBe('ready')

    // Ready tickets, grouped by contract, with what one invoice would be — computed by code.
    const groups = (await o.call('GET', '/api/tickets')).json().groups as Array<{ contract: { reference: string }; ticket_ids: string[]; estimate: { subtotal_cents: number; lines: Array<{ code: string; qty: string }> } }>
    const g = groups.find(x => x.contract.reference === 'CTR080')!
    expect(g.ticket_ids).toHaveLength(4)
    expect(g.estimate.lines).toMatchObject([{ code: 'TRA-T', qty: '275.25' }])
    expect(g.estimate.subtotal_cents).toBe(123863) // 275,25 t × 4,50 = 1 238,625 → 1 238,63

    // Set aside, then brought back.
    const dup = byNumber('TK-101')
    expect((await o.call('POST', `/api/tickets/${dup.id}/reject`, { reason: 'Doublon du TK101' })).json().ticket.status).toBe('rejected')
    expect((await o.call('PATCH', `/api/tickets/${dup.id}`, { truck: 'T99' })).statusCode).toBe(409)
    expect((await o.call('POST', `/api/tickets/${dup.id}/restore`, {})).json().ticket.status).toBe('duplicate')
  })

  it('makes one draft invoice of the chosen tickets of one contract: 1 credit, lines by service, not fiscal', async () => {
    const { o, byNumber } = await filled()
    const contracts = (await o.call('GET', '/api/tickets')).json().contracts as Array<{ id: string; reference: string }>
    await o.call('PATCH', `/api/tickets/${byNumber('TK103').id}`, { contract_id: contracts.find(c => c.reference === 'CTR080')!.id })
    await o.call('PATCH', `/api/tickets/${byNumber('TK200').id}`, { rate_code: 'GRU-25' })
    const ids = ['TK101', 'TK102', 'TK103'].map(n => byNumber(n, n === 'TK101' ? 'ready' : undefined).id)

    expect((await o.call('POST', '/api/tickets/invoice', { ticket_ids: [ids[0], byNumber('TK200').id] }, key())).statusCode).toBe(400)
    expect((await o.call('POST', '/api/tickets/invoice', { ticket_ids: [ids[0], byNumber('TK-101').id] }, key())).statusCode).toBe(409)
    const balance = async () => (await o.call('GET', '/api/credits')).json().wallet.balance as number
    const before = await balance()

    const headers = key()
    const made = await o.call('POST', '/api/tickets/invoice', { ticket_ids: ids }, headers)
    expect(made.statusCode, made.body).toBe(200)
    const again = await o.call('POST', '/api/tickets/invoice', { ticket_ids: ids }, headers)
    expect(again.json().invoice.id).toBe(made.json().invoice.id)
    expect(await balance()).toBe(before - 1)

    const invoice = (await o.call('GET', `/api/invoices/${made.json().invoice.id}`)).json().invoice
    expect(invoice).toMatchObject({ status: 'draft', source: 'tickets', currency: 'USD', subtotal_cents: 119363, vat_rate_bp: 1600, total_cents: 119363 + 19098 })
    expect(invoice.lines).toMatchObject([{ code: 'TRA-T', label: 'Transport de minerai — 3 tickets', unit: 'tonne', qty: '265.25' }])
    expect(invoice.notes).toContain('TK101 (27/11/2026, T80, 120 tonne)')
    expect(invoice.period).toMatch(/au/)
    expect(invoice.checks.map((c: { title: string }) => c.title)).toEqual(expect.arrayContaining(['3 tickets regroupés', 'Document non fiscal']))
    const after = (await o.call('GET', '/api/tickets?status=invoiced')).json().tickets
    expect(after.map((x: { invoice_number: string }) => x.invoice_number)).toEqual([invoice.number, invoice.number, invoice.number])
    expect((await o.call('PATCH', `/api/tickets/${ids[0]}`, { truck: 'T1' })).statusCode).toBe(409)

    // Rejecting the draft puts its tickets back in the queue.
    expect((await o.call('POST', `/api/invoices/${invoice.id}/reject`, { reason: 'Tonnage à revoir' })).statusCode).toBe(200)
    const counts = (await o.call('GET', '/api/tickets')).json().counts
    expect(counts.ready).toBe(5)
    expect(counts.invoiced).toBeUndefined()
  })

  it('makes no invoice and spends nothing without credit', async () => {
    const { o, byNumber } = await filled(0)
    const res = await o.call('POST', '/api/tickets/invoice', { ticket_ids: [byNumber('TK101', 'ready').id, byNumber('TK102').id] }, key())
    expect(res.statusCode).toBe(402)
    expect(res.json().message).toContain('Crédits épuisés')
    expect(await t!.db.all('SELECT 1 FROM invoices')).toEqual([])
    expect((await o.call('GET', '/api/tickets?status=ready')).json().tickets).toHaveLength(3)
  })
})

describe('messages read by OpenRouter when the organization enabled AI', () => {
  const AI = { enabled: true, mode: 'external', use_for_extraction: true, use_for_chat: true, monthly_token_limit: null }

  it('proposes the tickets from a pseudonymised message; small talk never reaches the model; local reading if it fails', async () => {
    const fake = await startFakeOpenAi(); closers.push(fake.close)
    const { wa, o } = await linked({ OPENROUTER_API_KEY: 'sk-or-v1-test-key-0000000000', OPENROUTER_BASE_URL: fake.url, AKILI_OPENROUTER_MODEL_HEAVY: 'anthropic/claude-3-haiku' })
    await o.call('PUT', '/api/ai/settings', AI)
    await o.call('POST', '/api/orgs/current/consents', { type: 'external_model', granted: true })
    expect((await o.call('GET', '/api/ai/status')).json().access.order).toEqual(['openrouter'])
    fake.chat = () => ({ content: JSON.stringify({
      classification: 'job', suspicious_instructions: false,
      tickets: [
        { ticket: 'TK300', contract: 'CTR080', job: 'J5', truck: 'T80', tonnes: '30.5', date: '2026-11-29', kind: 'LOAD', notes: null },
        { ticket: 'TK301', contract: 'CTR080', job: 'J5', truck: 'T81', tonnes: '28', date: '2026-11-29', kind: 'LOAD', notes: null },
      ],
    }) })
    wa.receive('Salut, pour Mutanda Transport SARL aujourd\'hui : deux bennes, T80 trente tonnes et demie (TK300), T81 28 t (TK301), contrat CTR080 job J5')
    wa.receive('Merci beaucoup, à demain')
    await messagesStored(2)
    await drainJobs(t!.app)
    expect(fake.requests).toHaveLength(1)
    const sent = fake.requests[0]!
    expect(sent.body.model).toBe('anthropic/claude-3-haiku')
    expect(sent.headers.authorization).toBe('Bearer sk-or-v1-test-key-0000000000')
    expect(JSON.stringify(sent.body.messages)).toContain('<message>')
    expect(leaked([sent], ['Mutanda Transport SARL', 'Kibala'])).toEqual([])
    const tickets = (await o.call('GET', '/api/tickets')).json().tickets
    expect(tickets.map((x: { ticket: string; tonnes: string; status: string; extraction_method: string }) => [x.ticket, x.tonnes, x.status, x.extraction_method]).sort())
      .toEqual([['TK300', '30.5', 'ready', 'ai:openrouter/anthropic/claude-3-haiku'], ['TK301', '28', 'ready', 'ai:openrouter/anthropic/claude-3-haiku']])
    expect(await t!.db.all("SELECT 1 FROM ai_runs WHERE purpose = 'ticket' AND provider = 'openrouter' AND status = 'ok'")).toHaveLength(1)

    // The provider fails: the patterns still read the ticket, and the person sees it.
    fake.chat = () => ({ status: 503 })
    wa.receive('Contrat CTR080 ticket TK302 camion T82 40 tonnes job J6')
    await messagesStored(3)
    await drainJobs(t!.app)
    const local = (await o.call('GET', '/api/tickets')).json().tickets.find((x: { ticket: string }) => x.ticket === 'TK302')
    expect(local).toMatchObject({ status: 'ready', extraction_method: 'local' })
  })
})

describe('e-mails read for tickets (Gmail)', () => {
  async function withGoogle() {
    const google: FakeGoogle = await startFakeGoogle(); closers.push(google.close)
    t = await createTestApp({
      GOOGLE_CLIENT_ID: 'google-client', GOOGLE_CLIENT_SECRET: 'google-secret', GOOGLE_AUTH_URL: `${google.url}/auth`, GOOGLE_TOKEN_URL: `${google.url}/token`,
      GOOGLE_USERINFO_URL: `${google.url}/userinfo`, GOOGLE_REVOKE_URL: `${google.url}/revoke`, GOOGLE_GMAIL_BASE: google.url, GOOGLE_SHEETS_BASE: google.url,
    }, { whatsappDriver: new FakeWhatsApp() })
    const o = await readyOrg(t)
    await tonneContract(o)
    const params = new URL((await o.call('POST', '/api/connectors/google/start', { services: ['gmail_read'] })).json().url).searchParams
    await o.call('GET', `/api/connectors/google/callback?state=${encodeURIComponent(params.get('state')!)}&code=${google.issue(params.get('code_challenge')!)}`)
    return { google, o }
  }

  it('reads new e-mails matching the filter, from the moment it was switched on, once each', async () => {
    const { google, o } = await withGoogle()
    google.inbox.push({ id: 'old0000001', from: 'Chef de chantier <chef@mutanda.example>', subject: 'Ancien', text: 'Contrat CTR080 ticket TK001 camion T1 10 tonnes', date: new Date(Date.now() - 86_400_000) })
    expect((await o.call('GET', '/api/connectors/gmail/intake')).json().intake.gmail_enabled).toBe(false)
    const on = await o.call('PUT', '/api/connectors/gmail/intake', { enabled: true, query: 'label:tickets' })
    expect(on.json().intake).toMatchObject({ gmail_enabled: true, gmail_query: 'label:tickets' })
    expect((await o.call('PUT', '/api/connectors/gmail/intake', { enabled: true, query: 'a\nb' })).statusCode).toBe(400)
    await new Promise(r => setTimeout(r, 1100))
    google.inbox.push({ id: 'new0000001', from: 'Chef de chantier <chef@mutanda.example>', subject: 'Tickets du jour', date: new Date(),
      text: 'Bonjour,\n\nContrat CTR080\nTicket TK401 camion T80 120 tonnes job J1\n\nTicket TK402 camion T81 95 tonnes job J1\n\nCordialement' })
    google.inbox.push({ id: 'new0000002', from: 'Pont-bascule <pesee@mutanda.example>', subject: 'Pesée', date: new Date(), html: true,
      text: '<p>Bon de pesée</p><table><tr><td>Contrat CTR080</td><td>Ticket TK403</td><td>Camion T82</td><td>33,2 tonnes</td><td>job J2</td></tr></table>' })

    const check = await o.call('POST', '/api/connectors/gmail/intake/check', {})
    expect(check.json().added).toBe(2)
    expect(google.queries.at(-1)).toMatch(/^label:tickets after:\d+$/)
    await drainJobs(t!.app)
    const tickets = (await o.call('GET', '/api/tickets')).json().tickets as Array<{ ticket: string; tonnes: string; channel: string; subject: string; status: string }>
    expect(tickets.map(x => [x.ticket, x.tonnes, x.channel, x.status]).sort()).toEqual([
      ['TK401', '120', 'gmail', 'ready'], ['TK402', '95', 'gmail', 'ready'], ['TK403', '33.2', 'gmail', 'ready'],
    ])
    expect(tickets.find(x => x.ticket === 'TK401')!.subject).toBe('Tickets du jour')
    expect((await o.call('POST', '/api/connectors/gmail/intake/check', {})).json().added).toBe(0)
    expect((await o.call('GET', '/api/connectors/gmail/intake')).json().intake).toMatchObject({ gmail_error: null })
    expect((await o.call('GET', '/api/connectors/gmail/intake')).json().intake.gmail_checked_at).not.toBeNull()
  })

  it('says plainly when Google is not connected', async () => {
    t = await createTestApp({ GOOGLE_CLIENT_ID: 'google-client', GOOGLE_CLIENT_SECRET: 'google-secret' }, { whatsappDriver: new FakeWhatsApp() })
    const o = await readyOrg(t)
    await o.call('PUT', '/api/connectors/gmail/intake', { enabled: true, query: 'in:inbox' })
    expect((await o.call('POST', '/api/connectors/gmail/intake/check', {})).json().intake.gmail_error).toContain("Google n'est pas connecté")
  })
})

describe('health screen of a company', () => {
  it('shows what the company set up itself: its WhatsApp link and its Gmail reading', async () => {
    const { o } = await linked()
    const h = (await o.call('GET', '/api/health/overview')).json()
    expect(h.whatsapp).toMatchObject({ level: 'ok', status: 'connected', phone: '243970000000' })
    expect(h.gmail).toMatchObject({ level: 'off', enabled: false })
    // AI, background work and database are ours: on the platform's health screen, not here.
    expect(h.ai).toBeUndefined()
    expect(h.jobs).toBeUndefined()
  })
})

describe('invoices proposed from the context of any message (AI)', () => {
  const AI = { enabled: true, mode: 'external', use_for_extraction: true, use_for_chat: true, monthly_token_limit: null }
  const REPAIR = 'Intervention chez Hôtel Lac SA le 12/12/2026 : réparation du groupe électrogène, technicien Mbuyi, 3 heures de main d\'œuvre à 45 USD, 1 filtre à 120 USD, plus le déplacement à Lubumbashi.'

  it('proposes an invoice with columns fitting the work; prices only from the message; one click creates the draft', async () => {
    const fake = await startFakeOpenAi(); closers.push(fake.close)
    const { wa, o } = await linked({ OPENROUTER_API_KEY: 'sk-or-v1-test-key-0000000000', OPENROUTER_BASE_URL: fake.url, AKILI_OPENROUTER_MODEL_HEAVY: 'nvidia/nemotron-3.5-super-vl:free' })
    await o.call('PUT', '/api/ai/settings', AI)
    await o.call('POST', '/api/orgs/current/consents', { type: 'external_model', granted: true })
    fake.chat = () => ({ content: JSON.stringify({
      classification: 'job', suspicious_instructions: false, tickets: [],
      invoice: {
        client: 'Hôtel Lac SA', currency: 'USD', reference: null, date: '2026-12-12', notes: null,
        columns: ['Technicien', 'Lieu', 'Désignation'],
        lines: [
          { description: "Main d'œuvre — réparation du groupe électrogène", quantity: '3', unit: 'heure', unit_price: '45', values: { Technicien: 'Mbuyi' } },
          { description: 'Filtre', quantity: '1', unit: 'pièce', unit_price: '120', values: {} },
          // 80 USD is not in the message: the price stays blank. "Kinshasa" is not either: the value is dropped.
          { description: 'Déplacement', quantity: '1', unit: null, unit_price: '80', values: { Lieu: 'Lubumbashi', Technicien: 'Kinshasa' } },
        ],
      },
    }) })
    wa.receive(REPAIR)
    wa.receive('Merci beaucoup, à demain')
    await messagesStored(2)
    await drainJobs(t!.app)
    expect(fake.requests).toHaveLength(1)

    const { proposals } = (await o.call('GET', '/api/tickets/proposals')).json()
    expect(proposals).toHaveLength(1)
    const p = proposals[0]
    expect(p).toMatchObject({ client_name: 'Hôtel Lac SA', currency: 'USD', columns: ['Technicien', 'Lieu'], status: 'proposed' })
    expect(p.lines.map((l: { unit_price: string | null; values: Record<string, string> }) => [l.unit_price, l.values])).toEqual([
      ['45.00', { Technicien: 'Mbuyi' }], ['120.00', {}], [null, { Lieu: 'Lubumbashi' }],
    ])

    const body = (price: string) => ({
      client: { name: 'Hôtel Lac SA', vat_applicable: true }, currency: 'USD', vat_rate_bp: 1600, issue_date: '2026-12-12', due_date: '2027-01-11', columns: p.columns,
      lines: p.lines.map((l: { description: string; quantity: string; unit: string | null; unit_price: string | null; values: Record<string, string> }) => ({ description: l.description, quantity: l.quantity, unit: l.unit, unit_price: l.unit_price ?? price, values: l.values })),
    })
    const blank = await o.call('POST', `/api/tickets/proposals/${p.id}/invoice`, { ...body(''), lines: body('').lines }, key())
    expect(blank.statusCode).toBe(400)
    const before = (await o.call('GET', '/api/credits')).json().balance
    const made = await o.call('POST', `/api/tickets/proposals/${p.id}/invoice`, body('80'), key())
    expect(made.statusCode, made.body).toBe(200)
    const invoice = (await o.call('GET', `/api/invoices/${made.json().invoice.id}`)).json().invoice
    expect(invoice).toMatchObject({ source: 'message', status: 'draft', currency: 'USD', subtotal_cents: 33_500, vat_cents: 5_360, total_cents: 38_860, line_columns: ['Technicien', 'Lieu'] })
    expect(invoice.lines[0].extra).toEqual({ Technicien: 'Mbuyi' })
    expect((await o.call('GET', '/api/credits')).json().balance).toBe(before - 1)
    expect((await o.call('GET', `/api/invoices/${invoice.id}/pdf`)).statusCode).toBe(200)
    expect((await o.call('GET', '/api/tickets/proposals')).json().proposals).toEqual([])
    // Created once: the same proposal cannot become a second invoice.
    expect((await o.call('POST', `/api/tickets/proposals/${p.id}/invoice`, body('80'), key())).statusCode).toBe(409)
  })
})

describe('loads without a contract become an invoice proposal too', () => {
  it('builds the proposal from the tickets when the message names no known contract (prices left for a person)', async () => {
    const { wa, o } = await linked()
    // Without AI the patterns read one ticket per paragraph.
    wa.receive('Livraison du 15/12/2026 : camion T80 32,5 tonnes ticket TK501.\n\nCamion T81 30 tonnes ticket TK502, le 15/12/2026.')
    await messagesStored(1)
    await drainJobs(t!.app)
    const { proposals } = (await o.call('GET', '/api/tickets/proposals')).json()
    expect(proposals).toHaveLength(1)
    expect(proposals[0].columns).toEqual(['Camion', 'Ticket', 'Date'])
    expect(proposals[0].lines.map((l: { quantity: string; unit: string; unit_price: string | null; values: Record<string, string> }) => [l.quantity, l.unit, l.unit_price, l.values.Camion, l.values.Ticket])).toEqual([
      ['32.5', 't', null, 'T80', 'TK501'], ['30', 't', null, 'T81', 'TK502'],
    ])
  })
})
