import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { readFileSync } from 'node:fs'
import { afterEach, describe, expect, it } from 'vitest'
import { classifyByRules } from '../src/accounting/classify.js'
import { askDecider, DeciderUnavailable } from '../src/accounting/decider.js'
import { parseDossier } from '../src/accounting/parse.js'

const TEXT = readFileSync(new URL('../../../fixtures/accounting/katanga-mars-2026.md', import.meta.url), 'utf8')

interface Seen { path: string; auth: string | undefined; body: Record<string, any> }

async function fakeOpenRouter(reply: (body: Record<string, any>, n: number) => { status: number; body: unknown }) {
  const seen: Seen[] = []
  const server: Server = createServer((req, res) => {
    let raw = ''
    req.on('data', c => { raw += c })
    req.on('end', () => {
      const body = JSON.parse(raw)
      seen.push({ path: req.url!, auth: req.headers.authorization, body })
      const r = reply(body, seen.length)
      res.writeHead(r.status, { 'content-type': 'application/json' })
      res.end(JSON.stringify(r.body))
    })
  })
  await new Promise<void>(r => server.listen(0, '127.0.0.1', r))
  return { seen, url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, close: () => new Promise<void>(r => server.close(() => r())) }
}

/** Answers each choice question with the first rule-based opinion it can find in the instructions, or 'autre'. */
function answerAll(body: Record<string, any>, pick: (key: string) => string) {
  const answers: Record<string, unknown> = {}
  for (const key of Object.keys(body.questions)) {
    const choice = pick(key)
    answers[key] = { type: 'choice', choice, probabilities: { [choice]: 0.93 }, confidence: 0.93 }
  }
  return { id: 'gen-dec-1', model: body.model, answers, usage: { input_tokens: 1200, output_tokens: 0, cost: 0 } }
}

describe('decision model client (OpenRouter /decisions)', () => {
  const ops = parseDossier(TEXT).operations
  const rules = new Map(ops.map(o => [o.ref, classifyByRules(o)]))
  let close: (() => Promise<void>) | null = null
  afterEach(async () => { await close?.(); close = null })

  it('asks one typed choice per operation, plus the nature of purchases, in one call, and reads the answers', async () => {
    const fake = await fakeOpenRouter(body => ({ status: 200, body: answerAll(body, key => {
      const ref = key.split('_')[1]!
      return key.endsWith('_type') ? rules.get(ref)!.type : rules.get(ref)!.nature
    }) }))
    close = fake.close
    const out = await askDecider({ apiKey: 'sk-or-test', baseUrl: fake.url, model: 'perplexity/pplx-decider-v1.3:free', fallback: undefined }, ops, rules, s => s.replace(/Copperbelt/g, '[CLIENT_1]'))
    expect(fake.seen).toHaveLength(1)
    const req = fake.seen[0]!
    expect(req.path).toBe('/decisions')
    expect(req.auth).toBe('Bearer sk-or-test')
    expect(req.body.model).toBe('perplexity/pplx-decider-v1.3:free')
    expect(Array.isArray(req.body.state)).toBe(true)
    expect(JSON.stringify(req.body.state)).not.toContain('Copperbelt')
    expect(req.body.questions.op_1_type).toMatchObject({ type: 'choice' })
    expect(Object.keys(req.body.questions.op_1_type.criteria)).toContain('achat_immobilisation')
    expect(req.body.questions.op_2_nature.criteria).toHaveProperty('stock_carburant')
    expect(req.body.questions.op_5_nature).toBeUndefined()
    expect(out.model).toBe('perplexity/pplx-decider-v1.3:free')
    expect(out.opinions.get('2')).toEqual({ type: 'achat_stock', typeProbability: 0.93, nature: 'stock_carburant', natureProbability: 0.93 })
    expect(out.opinions.get('5')).toEqual({ type: 'encaissement_client', typeProbability: 0.93, nature: null, natureProbability: null })
  })

  it('falls back to the second model when the first is unavailable or rate-limited', async () => {
    const fake = await fakeOpenRouter((body, n) => n === 1
      ? { status: 429, body: { error: { code: 429, message: 'rate limited' } } }
      : { status: 200, body: answerAll(body, key => (key.endsWith('_type') ? 'autre' : 'sans_objet')) })
    close = fake.close
    const out = await askDecider({ apiKey: 'k', baseUrl: fake.url, model: 'a/primary:free', fallback: 'a/backup:free' }, ops.slice(0, 2), rules, s => s)
    expect(fake.seen.map(s => s.body.model)).toEqual(['a/primary:free', 'a/backup:free'])
    expect(out.model).toBe('a/backup:free')
    expect(out.attempts[0]).toMatchObject({ model: 'a/primary:free', status: 429 })
  })

  it('treats refusals and unknown choices as no opinion', async () => {
    const fake = await fakeOpenRouter(body => ({ status: 200, body: {
      model: body.model, usage: { input_tokens: 1, output_tokens: 0 },
      answers: { op_1_type: { type: 'refusal' }, op_2_type: { type: 'choice', choice: 'nonsense' } },
    } }))
    close = fake.close
    const out = await askDecider({ apiKey: 'k', baseUrl: fake.url, model: 'm/x', fallback: undefined }, ops.slice(0, 2), rules, s => s)
    expect(out.opinions.get('1')?.type ?? null).toBeNull()
    expect(out.opinions.get('2')?.type ?? null).toBeNull()
  })

  it('throws a plain-French error when no model answers', async () => {
    const fake = await fakeOpenRouter(() => ({ status: 404, body: { error: { code: 404, message: 'no provider' } } }))
    close = fake.close
    await expect(askDecider({ apiKey: 'k', baseUrl: fake.url, model: 'm/x', fallback: undefined }, ops.slice(0, 1), rules, s => s)).rejects.toBeInstanceOf(DeciderUnavailable)
  })
})

describe('Administration › Tester with only a decision model', () => {
  let close: (() => Promise<void>) | null = null
  afterEach(async () => { await close?.(); close = null })

  it('says in plain French whether the decision model answers', async () => {
    const { probeDecider } = await import('../src/settings/probe.js')
    const { loadConfig } = await import('../src/config.js')
    const statuses = [200, 429, 404]
    const fake = await fakeOpenRouter((body, n) => ({ status: statuses[n - 1]!, body: statuses[n - 1] === 200 ? answerAll(body, () => 'achat') : { error: { code: statuses[n - 1], message: 'x' } } }))
    close = fake.close
    const config = loadConfig({ NODE_ENV: 'test', DATABASE_URL: 'postgresql://x@127.0.0.1/x', AKILI_MASTER_KEY: Buffer.alloc(32, 1).toString('base64'), AKILI_PUBLIC_ORIGIN: 'http://localhost:3000',
      OPENROUTER_API_KEY: 'sk-or-test', OPENROUTER_BASE_URL: fake.url, AKILI_OPENROUTER_DECIDER_MODEL: 'perplexity/pplx-decider-v1.3:free' })
    expect(config.ai.openrouter).toBeUndefined()
    expect((await probeDecider(config)).ok).toBe(true)
    expect((await probeDecider(config)).message).toMatch(/limite/)
    expect((await probeDecider(config)).message).toMatch(/introuvable/)
    expect(fake.seen[0]!.body.questions.test.type).toBe('choice')
  })
})
