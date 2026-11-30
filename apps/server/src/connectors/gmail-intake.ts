/**
 * E-mails read for tickets, like WhatsApp messages: an administrator switches it on and chooses a Gmail filter (for
 * example `label:tickets`); every 2 minutes the worker reads the new e-mails that match, from the moment reading was
 * switched on (never the older mailbox), and each becomes a job to read tickets from (tickets/read.ts).
 * Read-only Gmail access; nothing is sent, moved or marked as read.
 */
import type { FastifyInstance } from 'fastify'
import { randomUUID } from 'node:crypto'
import { enqueue } from '../jobs.js'
import { GOOGLE_SERVICES, gmailGet, gmailListIds, googleScopes } from './google.js'

/** A Gmail search: printable characters only, short. */
export const GMAIL_QUERY = /^[^\u0000-\u001f\u007f]{1,200}$/

export interface IntakeSettings { gmail_enabled: boolean; gmail_query: string; gmail_since: string | null; gmail_checked_at: string | null; gmail_error: string | null }

export async function intakeSettings(app: FastifyInstance, orgId: string): Promise<IntakeSettings> {
  return (await app.deps.db.get<IntakeSettings>('SELECT gmail_enabled, gmail_query, gmail_since, gmail_checked_at, gmail_error FROM intake_settings WHERE org_id = ?', orgId))
    ?? { gmail_enabled: false, gmail_query: 'in:inbox', gmail_since: null, gmail_checked_at: null, gmail_error: null }
}

const MAX_PER_CHECK = 100

/** Read the new e-mails of one organization. Returns how many were new. */
export async function checkGmail(app: FastifyInstance, orgId: string): Promise<number> {
  const { db } = app.deps
  const s = await intakeSettings(app, orgId)
  if (!s.gmail_enabled || !s.gmail_since) return 0
  const fail = (message: string) => db.run('UPDATE intake_settings SET gmail_checked_at = now(), gmail_error = ? WHERE org_id = ?', message, orgId)
  const scopes = await googleScopes(db, orgId)
  if (!scopes) { await fail("Google n'est pas connecté : reconnectez-le dans Paramètres › Connecteurs."); return 0 }
  if (!scopes.includes(GOOGLE_SERVICES.gmail_read.scopes[0])) { await fail("La lecture des e-mails n'a pas été autorisée : reconnectez Google en cochant « Lire les e-mails »."); return 0 }
  const after = Math.floor(new Date(s.gmail_since).getTime() / 1000)
  let added = 0
  try {
    let page: string | null = null
    let seen = 0
    do {
      const { ids, next }: { ids: string[]; next: string | null } = await gmailListIds(app, orgId, `${s.gmail_query} after:${after}`, page)
      page = next
      for (const id of ids) {
        if (++seen > MAX_PER_CHECK) break
        if (await db.get("SELECT 1 FROM inbound_messages WHERE org_id = ? AND channel = 'gmail' AND external_id = ?", orgId, id)) continue
        const mail = await gmailGet(app, orgId, id)
        if (mail.date.getTime() < new Date(s.gmail_since).getTime() - 60_000) continue
        const messageId = randomUUID()
        const sender = /<([^>]+)>/.exec(mail.from)?.[1] ?? mail.from
        const name = mail.from.replace(/<[^>]*>/, '').replace(/"/g, '').trim() || null
        const inserted = await db.run(`INSERT INTO inbound_messages (id, org_id, channel, external_id, sender, sender_name, subject, body, received_at)
          VALUES (?, ?, 'gmail', ?, ?, ?, ?, ?, ?) ON CONFLICT (org_id, channel, external_id) DO NOTHING`,
        messageId, orgId, id, sender.slice(0, 254), name?.slice(0, 120) ?? null, mail.subject.slice(0, 300) || null, mail.text || '(e-mail sans texte)', mail.date.toISOString())
        if (inserted) { added++; await enqueue(db, orgId, 'read_ticket', messageId) }
      }
    } while (page && seen < MAX_PER_CHECK)
    await db.run('UPDATE intake_settings SET gmail_checked_at = now(), gmail_error = NULL WHERE org_id = ?', orgId)
  } catch (error) {
    await fail(error instanceof Error ? error.message.slice(0, 300) : 'Lecture des e-mails impossible.')
  }
  return added
}

/** Worker: every organization that reads its e-mails. One failing never stops the others. */
export async function pollGmail(app: FastifyInstance): Promise<void> {
  if (!app.deps.config.connectors.google) return
  const orgs = await app.deps.db.all<{ org_id: string }>('SELECT org_id FROM intake_settings WHERE gmail_enabled')
  for (const { org_id } of orgs) {
    await checkGmail(app, org_id).catch(error => app.log.error({ org: org_id, err: String(error) }, 'gmail intake failed'))
  }
}
