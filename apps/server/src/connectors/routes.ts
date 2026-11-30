/**
 * Connectors (DIRECTIVES §3 D): connect, authorize, manage and disconnect Google; link WhatsApp by QR code (reading
 * only); read e-mails for tickets; human-initiated actions (Gmail search, export of validated invoices to Sheets).
 */
import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { audit } from '../audit.js'
import { CAN, orgOf } from '../auth/context.js'
import { HttpError } from '../errors.js'
import { formatMoney } from '../invoicing/compute.js'
import { idempotent } from '../invoicing/store.js'
import { disconnectGoogle, finishGoogle, gmailSearch, GOOGLE_SERVICES, sheetsAppend, startGoogle, type GoogleService } from './google.js'
import { checkGmail, GMAIL_QUERY, intakeSettings } from './gmail-intake.js'

const SERVICE_OF_SCOPE = Object.fromEntries(Object.entries(GOOGLE_SERVICES).flatMap(([k, v]) => v.scopes.map(s => [s, k])))

export async function connectorRoutes(app: FastifyInstance): Promise<void> {
  const { db, config } = app.deps

  app.get('/', async (request) => {
    const org = orgOf(request)
    const rows = await db.all<{ provider: string; status: string; account: string | null; scopes: string[]; last_error: string | null; updated_at: string; settings: Record<string, unknown> }>(
      "SELECT provider, status, account, scopes, last_error, updated_at, settings FROM connections WHERE org_id = ? AND provider = 'google' AND status <> 'revoked'", org.id)
    const google = rows.find(r => r.provider === 'google')
    return {
      google: {
        available: Boolean(config.connectors.google),
        connection: google ? { status: google.status, account: google.account, services: [...new Set(google.scopes.map(s => SERVICE_OF_SCOPE[s]).filter(Boolean))], last_error: google.last_error, updated_at: google.updated_at } : null,
        services: Object.entries(GOOGLE_SERVICES).map(([id, s]) => ({ id, label: s.label, available: s.available })),
      },
    }
  })

  app.post('/google/start', async (request) => {
    const org = orgOf(request, CAN.configure)
    const { services } = z.object({ services: z.array(z.enum(Object.keys(GOOGLE_SERVICES) as [GoogleService, ...GoogleService[]])).min(1).max(4) }).strict().parse(request.body)
    const url = await startGoogle(app, org.id, request.user!.id, services)
    await audit(db, { orgId: org.id, userId: request.user!.id }, 'connector.google_started', 'connector', 'google', { services })
    return { url }
  })

  /** Google sends the browser back here; the person then lands on the settings page with the outcome. */
  app.get('/google/callback', async (request, reply) => {
    const back = (params: Record<string, string>) => reply.redirect(`/parametres?${new URLSearchParams({ onglet: 'connecteurs', ...params })}`, 303)
    if (!request.user) return back({ google: 'erreur', raison: 'Connectez-vous puis recommencez.' })
    const q = z.object({ state: z.string().max(200).optional(), code: z.string().max(2000).optional(), error: z.string().max(200).optional() }).parse(request.query)
    try {
      const { orgId, account } = await finishGoogle(app, request.user.id, q)
      await audit(db, { orgId, userId: request.user.id }, 'connector.google_connected', 'connector', 'google', { account: account.replace(/^(.{2}).*@/, '$1***@') })
      return back({ google: 'ok' })
    } catch (error) {
      return back({ google: 'erreur', raison: error instanceof HttpError ? error.message : 'Connexion impossible.' })
    }
  })

  app.delete('/google', async (request) => {
    const org = orgOf(request, CAN.configure)
    await disconnectGoogle(app, org.id)
    await audit(db, { orgId: org.id, userId: request.user!.id }, 'connector.google_disconnected', 'connector', 'google')
    return { ok: true }
  })

  app.get('/google/gmail', async (request) => {
    const org = orgOf(request, CAN.operate)
    const { q } = z.object({ q: z.string().trim().min(1).max(200) }).parse(request.query)
    return { messages: await gmailSearch(app, org.id, q, 10) }
  })

  /** Export validated invoices to a Google Sheet: a person clicks it, so it runs now (rule 7). */
  app.post('/google/sheets/invoices', async (request) => {
    const org = orgOf(request, CAN.validate)
    const body = z.object({ spreadsheet_id: z.string().trim(), range: z.string().trim().default('Factures!A1'), since: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional() }).strict().parse(request.body)
    return idempotent(db, org.id, request, async () => {
      const rows = await db.all<{ number: string; issue_date: string; due_date: string; client: string; currency: string; subtotal_cents: number; vat_cents: number; total_cents: number; payment_status: string }>(
        `SELECT i.number, i.issue_date, i.due_date, c.name AS client, i.currency, i.subtotal_cents, i.vat_cents, i.total_cents, i.payment_status
         FROM invoices i JOIN clients c ON c.id = i.client_id AND c.org_id = i.org_id
         WHERE i.org_id = ? AND i.status = 'validated' AND (?::date IS NULL OR i.issue_date >= ?::date) ORDER BY i.issue_date, i.number LIMIT 500`,
        org.id, body.since ?? null, body.since ?? null)
      const values = rows.map(r => [r.number, r.issue_date, r.due_date, r.client, r.currency, formatMoney(r.subtotal_cents), formatMoney(r.vat_cents), formatMoney(r.total_cents), r.payment_status])
      const result = values.length ? await sheetsAppend(app, org.id, { spreadsheetId: body.spreadsheet_id, range: body.range, values }) : { updatedRange: null, rows: 0 }
      await audit(db, { orgId: org.id, userId: request.user!.id }, 'connector.sheets_export', 'connector', 'google', { rows: result.rows })
      return { rows: result.rows, updatedRange: result.updatedRange }
    })
  })

  // ------------------------------------------------------------ WhatsApp linked by QR code (reads only)

  app.get('/whatsapp', async (request) => {
    const org = orgOf(request)
    // The QR code links a phone to this organization: shown to administrators only.
    return { link: await app.whatsapp.view(org.id, (CAN.configure as readonly string[]).includes(org.role)) }
  })

  app.post('/whatsapp/start', async (request) => {
    const org = orgOf(request, CAN.configure)
    await app.whatsapp.start(org.id, request.user!.id)
    await audit(db, { orgId: org.id, userId: request.user!.id }, 'connector.whatsapp_started', 'connector', 'whatsapp')
    return { link: await app.whatsapp.view(org.id, true) }
  })

  app.post('/whatsapp/reset', async (request) => {
    const org = orgOf(request, CAN.configure)
    await app.whatsapp.reset(org.id, request.user!.id)
    await audit(db, { orgId: org.id, userId: request.user!.id }, 'connector.whatsapp_reset', 'connector', 'whatsapp')
    return { link: await app.whatsapp.view(org.id, true) }
  })

  app.delete('/whatsapp', async (request) => {
    const org = orgOf(request, CAN.configure)
    await app.whatsapp.disconnect(org.id, request.user!.id)
    await audit(db, { orgId: org.id, userId: request.user!.id }, 'connector.whatsapp_disconnected', 'connector', 'whatsapp')
    return { link: await app.whatsapp.view(org.id, true) }
  })

  // ------------------------------------------------------------ Gmail read for tickets

  app.get('/gmail/intake', async (request) => {
    const org = orgOf(request)
    return { intake: await intakeSettings(app, org.id) }
  })

  app.put('/gmail/intake', async (request) => {
    const org = orgOf(request, CAN.configure)
    const body = z.object({ enabled: z.boolean(), query: z.string().trim().regex(GMAIL_QUERY, 'Filtre Gmail invalide (200 caractères au plus, sur une ligne).') }).strict().parse(request.body)
    // Reading starts now when it is switched on: the older mailbox is never read.
    await db.run(`INSERT INTO intake_settings (org_id, gmail_enabled, gmail_query, gmail_since, updated_by, updated_at) VALUES (?, ?, ?, CASE WHEN ? THEN now() END, ?, now())
      ON CONFLICT (org_id) DO UPDATE SET gmail_query = excluded.gmail_query, gmail_error = NULL, updated_by = excluded.updated_by, updated_at = now(),
        gmail_since = CASE WHEN excluded.gmail_enabled AND NOT intake_settings.gmail_enabled THEN now() WHEN excluded.gmail_enabled THEN intake_settings.gmail_since END,
        gmail_enabled = excluded.gmail_enabled`, org.id, body.enabled, body.query, body.enabled, request.user!.id)
    await audit(db, { orgId: org.id, userId: request.user!.id }, 'connector.gmail_intake', 'connector', 'google', body)
    return { intake: await intakeSettings(app, org.id) }
  })

  /** Read the new e-mails now instead of waiting for the next round. */
  app.post('/gmail/intake/check', async (request) => {
    const org = orgOf(request, CAN.operate)
    const added = await checkGmail(app, org.id)
    return { added, intake: await intakeSettings(app, org.id) }
  })
}
