/**
 * The super administrator (AKILI_PLATFORM_ADMINS) is the platform's operator, not a company: a console of its own, never
 * inside a client's space. Health: what a company set up itself on its own screen; what depends on us on the platform's.
 */
import { afterEach, describe, expect, it } from 'vitest'
import { as, createTestApp, login, onboardedOwner, readyOrg, type TestContext } from './helpers.js'

const OPS = 'ops@akili.example'
let t: TestContext | undefined
afterEach(async () => { await t?.close(); t = undefined })

describe('the operator has a console, not a company', () => {
  it('logs in straight to the console: no company, none can be created, none joined', async () => {
    t = await createTestApp({ AKILI_PLATFORM_ADMINS: OPS })
    const ops = as(t, await login(t, OPS))
    const me = (await ops('GET', '/api/auth/me')).json()
    expect(me).toMatchObject({ platformAdmin: true, org: null, orgs: [] })
    const create = await ops('POST', '/api/orgs', { kind: 'company', name: 'Essai opérateur' })
    expect(create.statusCode).toBe(403)
    expect(create.json().message).toContain('opérateur')
    expect(await t.db.all('SELECT 1 FROM organizations')).toEqual([])

    // A client cannot add the operator to its team either.
    const owner = await onboardedOwner(t, 'owner@example.cd')
    const invite = await owner.call('POST', '/api/orgs/current/members', { email: OPS, role: 'admin' })
    expect(invite.statusCode).toBe(400)
    expect((await ops('GET', '/api/auth/me')).json()).toMatchObject({ org: null, orgs: [] })
  })

  it('never opens a client space, even with a membership from before it became operator', async () => {
    // Someone who belonged to a company, then was listed as operator.
    t = await createTestApp({ AKILI_PLATFORM_ADMINS: OPS })
    const o = await readyOrg(t, 'client@example.cd')
    // Give the operator a membership directly, as data left from before.
    const opsUser = await t.db.get<{ id: string }>("INSERT INTO users (id, email) VALUES (gen_random_uuid(), ?) RETURNING id", OPS)
    await t.db.run("INSERT INTO memberships (user_id, org_id, role) VALUES (?, ?, 'owner')", opsUser!.id, o.orgId)
    const ops = as(t, await login(t, OPS))
    expect((await ops('POST', '/api/orgs/switch', { orgId: o.orgId })).statusCode).toBe(403)
    await t.db.run('UPDATE sessions SET current_org_id = ? WHERE user_id = ?', o.orgId, opsUser!.id)
    expect((await ops('GET', '/api/auth/me')).json()).toMatchObject({ org: null, orgs: [] })
    for (const url of ['/api/tickets', '/api/invoices', '/api/documents', '/api/health/overview', '/api/connectors/whatsapp']) {
      expect((await ops('GET', url)).statusCode, url).toBe(403)
    }
    // The console itself works.
    expect((await ops('GET', '/api/platform/orgs')).statusCode).toBe(200)
  })
})

describe('health: theirs and ours', () => {
  it('shows a company only what it set up itself: WhatsApp and Gmail', async () => {
    t = await createTestApp()
    const o = await readyOrg(t)
    const h = (await o.call('GET', '/api/health/overview')).json()
    expect(Object.keys(h).sort()).toEqual(['checked_at', 'gmail', 'whatsapp'])
    expect(h.whatsapp).toMatchObject({ level: 'off', status: 'disconnected' })
    expect(h.gmail).toMatchObject({ level: 'off', enabled: false })
  })

  it('shows the operator what depends on us, in totals, without any client content', async () => {
    t = await createTestApp({ AKILI_PLATFORM_ADMINS: OPS })
    const o = await readyOrg(t)
    await t.db.run("INSERT INTO whatsapp_sessions (org_id, status, last_error) VALUES (?, 'error', 'Connexion perdue')", o.orgId)
    await t.db.run("INSERT INTO intake_settings (org_id, gmail_enabled, gmail_query, gmail_error) VALUES (?, true, 'label:secret-client', 'Google refuse')", o.orgId)
    await t.db.run("INSERT INTO ai_runs (id, org_id, purpose, status, provider, error) VALUES (gen_random_uuid(), ?, 'ticket', 'error', 'openrouter', 'Erreur du fournisseur (503).')", o.orgId)
    await t.db.run("INSERT INTO ai_runs (id, org_id, purpose, status, provider) VALUES (gen_random_uuid(), ?, 'ticket', 'ok', 'openrouter')", o.orgId)

    expect((await o.call('GET', '/api/platform/health')).statusCode).toBe(404)
    const ops = as(t, await login(t, OPS))
    const res = await ops('GET', '/api/platform/health')
    expect(res.statusCode).toBe(200)
    const h = res.json()
    expect(h.database.level).toBe('ok')
    expect(h.jobs).toMatchObject({ pending: 0, failed_24h: 0 })
    expect(h.ai.providers.find((p: { id: string }) => p.id === 'openrouter')).toMatchObject({ calls_24h: 2, errors_24h: 1 })
    expect(h.connectors.whatsapp).toMatchObject({ connected: 0, error: 1 })
    expect(h.connectors.gmail).toMatchObject({ enabled: 1, error: 1 })
    expect(h.organizations).toBe(1)
    // Totals only: no client name, filter, or error text from a client's own setup.
    expect(res.body).not.toContain('Kibala')
    expect(res.body).not.toContain('secret-client')
  })
})
