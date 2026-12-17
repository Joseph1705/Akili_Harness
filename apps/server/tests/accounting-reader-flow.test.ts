/**
 * Reading model + decision model + code, end to end in a chat session. One fake OpenRouter answers both endpoints:
 * /chat/completions (the reading model) and /decisions (the decision model). No real model is called.
 */
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterEach, describe, expect, it } from 'vitest'
import { createTestApp, onboardedOwner, type TestContext } from './helpers.js'

let t: TestContext | undefined
let server: Server | undefined
afterEach(async () => { await t?.close(); t = undefined; await new Promise<void>(r => (server ? server.close(() => r()) : r())); server = undefined })

const NARRATIVE = `Kivu Fresh SARL — juin 2026. Monnaie de tenue des comptes : CDF.
Le 3 juin 2026, la société achète des marchandises à Bralima Distribution SA pour 2 000 000 CDF HT avec une TVA de 16 %, payées par virement. Le 9 juin 2026, elle vend une partie des marchandises à Hôtel Lac SA pour 3 000 000 CDF HT, TVA 16 %, à crédit. Le 20 juin, le client paie 3 480 000 CDF par virement.`

const READING = {
  company: 'Kivu Fresh SARL', period: '2026-06', accounting_currency: 'CDF', vat_rate_percent: null, inventory_method: null,
  opening_balance: [], fixed_assets: [], opening_stocks: [], exchange_rates: [],
  operations: [
    { text: 'la société achète des marchandises à Bralima Distribution SA pour 2 000 000 CDF HT avec une TVA de 16 %, payées par virement', title: 'Achat de marchandises', date: '2026-06-03', currency: 'CDF', amount_excl_tax: '2 000 000', amount_incl_tax: null, amount: null },
    { text: 'elle vend une partie des marchandises à Hôtel Lac SA pour 3 000 000 CDF HT, TVA 16 %, à crédit', title: 'Vente de marchandises', date: '2026-06-09', currency: 'CDF', amount_excl_tax: '3 000 000', amount_incl_tax: null, amount: null },
    { text: 'Le 20 juin, le client paie 3 480 000 CDF par virement', title: 'Encaissement client', date: '2026-06-20', currency: 'CDF', amount_excl_tax: null, amount_incl_tax: null, amount: '3 480 000' },
  ],
}

async function fakeOpenRouter() {
  const seen: Array<{ path: string; body: Record<string, any> }> = []
  server = createServer((req, res) => {
    let raw = ''
    req.on('data', c => { raw += c })
    req.on('end', () => {
      const body = JSON.parse(raw)
      seen.push({ path: req.url!, body })
      res.writeHead(200, { 'content-type': 'application/json' })
      if (req.url === '/chat/completions') {
        res.end(JSON.stringify({ model: body.model, choices: [{ message: { content: JSON.stringify(READING) }, finish_reason: 'stop' }], usage: { prompt_tokens: 900, completion_tokens: 400 } }))
        return
      }
      const truth: Record<string, string> = { 1: 'achat_stock', 2: 'vente', 3: 'encaissement_client' }
      const answers: Record<string, unknown> = {}
      for (const key of Object.keys(body.questions)) {
        const [, ref, kind] = key.split('_')
        const choice = kind === 'type' ? truth[ref!] : 'stock_marchandises'
        answers[key] = { type: 'choice', choice, probabilities: { [choice!]: 0.95 } }
      }
      res.end(JSON.stringify({ model: body.model, answers, usage: { input_tokens: 500, output_tokens: 0 } }))
    })
  })
  await new Promise<void>(r => server!.listen(0, '127.0.0.1', r))
  return { seen, url: `http://127.0.0.1:${(server!.address() as AddressInfo).port}` }
}

describe('reading model and decision model together', () => {
  it('splits a free narrative with the reading model, classifies it with the decision model, and posts it by code', async () => {
    const fake = await fakeOpenRouter()
    t = await createTestApp({
      OPENROUTER_API_KEY: 'sk-or-test-0000000000', OPENROUTER_BASE_URL: fake.url,
      AKILI_OPENROUTER_MODEL_HEAVY: 'nvidia/nemotron-3.5-super-vl:free', AKILI_OPENROUTER_DECIDER_MODEL: 'perplexity/pplx-decider-v1.3:free',
    })
    const o = await onboardedOwner(t, 'expert@example.cd', 'Cabinet Mwamba Expertise (fictif)')
    expect((await o.call('PUT', '/api/ai/settings', { enabled: true, mode: 'external', use_for_extraction: true, use_for_chat: true, monthly_token_limit: null })).statusCode).toBe(200)
    await o.call('POST', '/api/orgs/current/consents', { type: 'external_model', granted: true })
    const agent = (await o.call('POST', '/api/agents', { packId: 'comptabilite-ohada', name: 'Agent Comptable OHADA' })).json().agent
    const session = (await o.call('POST', '/api/sessions', { title: 'Kivu', agentId: agent.id })).json().session.id
    const res = await o.call('POST', `/api/sessions/${session}/messages`, { text: NARRATIVE })
    expect(res.statusCode, res.body).toBe(200)
    const { reply } = res.json()

    expect(fake.seen.map(s => s.path)).toEqual(['/chat/completions', '/decisions'])
    expect(fake.seen[0]!.body.model).toBe('nvidia/nemotron-3.5-super-vl:free')
    expect(reply.report.header.reader).toMatchObject({ model: 'nvidia/nemotron-3.5-super-vl:free', split: true })
    expect(reply.report.header.classification).toBe('model')
    expect(reply.report.operations.map((op: { type: string; agreed: boolean }) => [op.type, op.agreed])).toEqual([['achat_stock', true], ['vente', true], ['encaissement_client', true]])
    expect(reply.report.trialBalance.balanced).toBe(true)
    expect(reply.report.statements.income.result).toBe(100_000_000)
    expect(reply.text).toMatch(/modèle de lecture nvidia\/nemotron/)
    const steps = await t.db.all<{ kind: string; name: string; status: string }>("SELECT s.kind, s.name, s.status FROM ai_run_steps s JOIN ai_runs r ON r.id = s.run_id WHERE r.purpose = 'accounting' ORDER BY s.id")
    expect(steps.map(s => s.status)).not.toContain('error')
    expect(steps.some(s => s.name === 'lecture du dossier')).toBe(true)
  })
})
