/**
 * Health screens, split by who can act on them:
 * - a company's "Santé": only what the company set up itself — its WhatsApp link (with the QR code for its
 *   administrators) and its Gmail reading;
 * - the platform's "Santé" (operator console): what depends on us — model providers, background work, database —
 *   and totals of the companies' links by state. Totals only: no client name, filter or content.
 * Each part answers on its own: one failing never hides the others.
 */
import type { FastifyInstance, FastifyRequest } from 'fastify'
import { CAN, orgOf, platformAdminOf } from './auth/context.js'
import { intakeSettings } from './connectors/gmail-intake.js'
import { GOOGLE_SERVICES, googleScopes } from './connectors/google.js'
import { serverProviders } from './ai/router.js'
import { workerBeat } from './jobs.js'

type Level = 'ok' | 'warning' | 'error' | 'off'

const LABEL: Record<string, string> = { anthropic: 'Claude (Anthropic)', deepseek: 'DeepSeek', openrouter: 'OpenRouter', local: 'Autre modèle' }

const safely = (request: FastifyRequest) => async <T>(part: () => Promise<T>, fallback: T): Promise<T> => {
  try { return await part() } catch (error) { request.log.error({ err: String(error) }, 'health part failed'); return fallback }
}

/** A company's own setup. */
export async function healthRoutes(app: FastifyInstance): Promise<void> {
  const { db, config } = app.deps

  app.get('/overview', async (request) => {
    const org = orgOf(request)
    const admin = (CAN.configure as readonly string[]).includes(org.role)
    const safe = safely(request)

    const whatsapp = await safe(async () => {
      const link = await app.whatsapp.view(org.id, admin)
      const level = (link.status === 'connected' ? 'ok' : link.status === 'error' ? 'error' : link.status === 'disconnected' ? 'off' : 'warning') as Level
      return { level, ...link }
    }, { level: 'error' as Level, status: 'error', phone: null, qr_svg: null, qr_at: null, connected_at: null, last_message_at: null, last_error: 'État illisible.' })

    const gmail = await safe(async () => {
      const intake = await intakeSettings(app, org.id)
      const scopes = await googleScopes(db, org.id)
      const canRead = Boolean(scopes?.includes(GOOGLE_SERVICES.gmail_read.scopes[0]))
      const last = await db.get<{ at: string | null }>("SELECT max(received_at) AS at FROM inbound_messages WHERE org_id = ? AND channel = 'gmail'", org.id)
      const level = (!intake.gmail_enabled ? 'off' : intake.gmail_error || !canRead ? 'error' : 'ok') as Level
      return {
        level, available: Boolean(config.connectors.google), connected: Boolean(scopes), can_read: canRead,
        enabled: intake.gmail_enabled, query: intake.gmail_query, checked_at: intake.gmail_checked_at, error: intake.gmail_error, last_message_at: last?.at ?? null,
      }
    }, { level: 'error' as Level, available: false, connected: false, can_read: false, enabled: false, query: '', checked_at: null, error: 'État illisible.', last_message_at: null })

    return { checked_at: new Date().toISOString(), whatsapp, gmail }
  })
}

/** What depends on us, for the operator console. */
export async function platformHealthRoutes(app: FastifyInstance): Promise<void> {
  const { db, config } = app.deps

  app.get('/', async (request) => {
    platformAdminOf(request, config)
    const safe = safely(request)

    const database = await safe(async () => { const started = Date.now(); await db.get('SELECT 1'); return { level: 'ok' as Level, ms: (Date.now() - started) as number | null } }, { level: 'error' as Level, ms: null })

    const ai = await safe(async () => {
      const configured = serverProviders(app)
      const runs = await db.all<{ provider: string; ok: number; errors: number; last_at: string; last_error: string | null }>(`SELECT provider,
          count(*) FILTER (WHERE status = 'ok')::int AS ok, count(*) FILTER (WHERE status = 'error')::int AS errors, max(created_at) AS last_at,
          (array_agg(error ORDER BY created_at DESC) FILTER (WHERE status = 'error'))[1] AS last_error
        FROM ai_runs WHERE provider IS NOT NULL AND created_at > now() - interval '24 hours' GROUP BY provider`)
      const providers = (['anthropic', 'deepseek', 'openrouter', 'local'] as const).map(id => {
        const decider = id === 'openrouter' && !configured.openrouter ? app.deps.config.ai.decider : undefined
        // OpenRouter with only a decision model (accounting agent) is configured too.
        const c = configured[id] ?? (decider ? { models: { light: decider.model, heavy: decider.model }, provider: { external: true } } : undefined)
        const r = runs.find(x => x.provider === id)
        const level = (!c ? 'off' : r && r.errors > 0 && r.ok === 0 ? 'error' : r && r.errors > 0 ? 'warning' : 'ok') as Level
        return {
          id, label: LABEL[id], configured: Boolean(c), level, models: c ? c.models : null, external: c ? c.provider.external : null,
          calls_24h: r ? r.ok + r.errors : 0, errors_24h: r?.errors ?? 0, last_at: r?.last_at ?? null,
          // Provider messages are ours (status codes, "fournisseur injoignable"): never a client's text.
          last_error: r?.last_error?.slice(0, 160) ?? null,
        }
      })
      const usable = providers.filter(p => p.configured)
      const level = (usable.length === 0 ? 'off' : usable.every(p => p.level === 'error') ? 'error' : usable.some(p => p.level !== 'ok') ? 'warning' : 'ok') as Level
      return { level, providers }
    }, { level: 'error' as Level, providers: [] })

    const jobs = await safe(async () => {
      const row = await db.get<{ pending: number; failed: number; oldest: string | null }>(`SELECT count(*) FILTER (WHERE status = 'pending')::int AS pending,
        count(*) FILTER (WHERE status = 'failed' AND created_at > now() - interval '24 hours')::int AS failed, min(created_at) FILTER (WHERE status = 'pending') AS oldest
        FROM jobs`)
      const stale = row?.oldest ? Date.now() - new Date(row.oldest).getTime() > 5 * 60_000 : false
      const level = ((row?.failed ?? 0) > 0 || stale ? 'warning' : 'ok') as Level
      return { level, pending: row?.pending ?? 0, failed_24h: row?.failed ?? 0, oldest_pending_at: row?.oldest ?? null, worker_seen_at: workerBeat.at ? new Date(workerBeat.at).toISOString() : null }
    }, { level: 'error' as Level, pending: 0, failed_24h: 0, oldest_pending_at: null, worker_seen_at: null })

    const connectors = await safe(async () => {
      const wa = await db.get<{ connected: number; pending: number; error: number }>(`SELECT count(*) FILTER (WHERE status = 'connected')::int AS connected,
        count(*) FILTER (WHERE status = 'pending')::int AS pending, count(*) FILTER (WHERE status = 'error')::int AS error FROM whatsapp_sessions`)
      const gm = await db.get<{ enabled: number; error: number }>(`SELECT count(*) FILTER (WHERE gmail_enabled)::int AS enabled,
        count(*) FILTER (WHERE gmail_enabled AND gmail_error IS NOT NULL)::int AS error FROM intake_settings`)
      return { whatsapp: { connected: wa?.connected ?? 0, pending: wa?.pending ?? 0, error: wa?.error ?? 0 }, gmail: { enabled: gm?.enabled ?? 0, error: gm?.error ?? 0 } }
    }, { whatsapp: { connected: 0, pending: 0, error: 0 }, gmail: { enabled: 0, error: 0 } })

    const organizations = await safe(async () => (await db.get<{ n: number }>('SELECT count(*)::int AS n FROM organizations'))?.n ?? 0, 0)

    return { checked_at: new Date().toISOString(), database, ai, jobs, connectors, organizations }
  })
}
