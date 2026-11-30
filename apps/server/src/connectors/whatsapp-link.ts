/**
 * WhatsApp linked by QR code, as WhatsApp Web: an administrator opens the QR code in the application and scans it from
 * the phone (WhatsApp › Appareils connectés). Each message received then becomes a job to read tickets from
 * (tickets/read.ts). The link only READS: a driver has no way to send anything (rule 7).
 *
 * - The session (keys of the linked device) is encrypted with the organization's key and kept in the database, never
 *   on disk; it survives a restart.
 * - "Réinitialiser" ends the link, logs the device out, erases the session and shows a new QR code.
 * - A QR code not scanned in time expires (a new one is asked for); a lost connection is retried a few times.
 * - Unofficial protocol (library Baileys): WhatsApp may block a number it judges abusive. Said on screen.
 * - One application instance holds the links (the Docker deployment runs one).
 */
import type { FastifyInstance } from 'fastify'
import { randomUUID } from 'node:crypto'
import QRCode from 'qrcode'
import { enqueue } from '../jobs.js'
import { openSecret, sealSecret } from '../security/secrets.js'

export interface WaIncoming { id: string; chat: string; sender: string; senderName: string | null; text: string; at: Date }
export interface WaClose {
  /** The phone removed this device: the session is void. */
  loggedOut: boolean
  /** Normal right after a QR code is scanned: connect again with the new session. */
  restartRequired: boolean
  /** The session belongs to a phone (a QR code was scanned at some point). */
  paired: boolean
  reason: string
}
export interface WaHandlers {
  qr(code: string): void
  open(phone: string | null): void
  close(info: WaClose): void
  message(m: WaIncoming): void
}
export interface WaSocket { end(): void; logout(): Promise<void> }
/** Opens one WhatsApp Web connection. Reading only: there is deliberately no send method. */
export interface WaDriver {
  connect(saved: string | null, save: (state: string) => Promise<void>, on: WaHandlers): Promise<WaSocket>
}

export type LinkStatus = 'disconnected' | 'starting' | 'qr' | 'connected' | 'reconnecting' | 'expired' | 'error'

interface Live {
  generation: number
  socket: WaSocket | null
  status: LinkStatus
  qr: string | null
  qrAt: number | null
  attempts: number
  timer: NodeJS.Timeout | null
}

export interface LinkView {
  status: LinkStatus
  phone: string | null
  /** SVG of the QR code to scan, while one is waiting (administrators only). */
  qr_svg: string | null
  qr_at: string | null
  connected_at: string | null
  last_message_at: string | null
  last_error: string | null
}

const MAX_RETRIES = 5
const PURPOSE = 'whatsapp-session'

export class WhatsAppLinks {
  private live = new Map<string, Live>()
  private writes = new Map<string, Promise<void>>()

  constructor(private app: FastifyInstance, private driver: WaDriver, private retryDelayMs: (attempt: number) => number = n => Math.min(60_000, 1000 * 2 ** n)) {}

  private get db() { return this.app.deps.db }
  private get config() { return this.app.deps.config }

  async view(orgId: string, withQr: boolean): Promise<LinkView> {
    const row = await this.db.get<{ status: string; phone: string | null; connected_at: string | null; last_message_at: string | null; last_error: string | null }>(
      'SELECT status, phone, connected_at, last_message_at, last_error FROM whatsapp_sessions WHERE org_id = ?', orgId)
    const live = this.live.get(orgId)
    const status: LinkStatus = live ? live.status : row?.status === 'connected' ? 'reconnecting' : row?.status === 'error' ? 'error' : 'disconnected'
    const qr = withQr && live?.status === 'qr' && live.qr ? await QRCode.toString(live.qr, { type: 'svg', margin: 1, errorCorrectionLevel: 'L' }) : null
    const iso = (v: string | Date | null | undefined) => (v ? new Date(v).toISOString() : null)
    return {
      status, phone: row?.phone ?? null, qr_svg: qr, qr_at: live?.qrAt ? new Date(live.qrAt).toISOString() : null,
      connected_at: iso(row?.connected_at), last_message_at: iso(row?.last_message_at), last_error: row?.last_error ?? null,
    }
  }

  /** Show a QR code (or reconnect a saved session). Nothing happens when a link is already being made or is open. */
  async start(orgId: string, userId: string | null): Promise<void> {
    const current = this.live.get(orgId)
    if (current && ['starting', 'qr', 'connected', 'reconnecting'].includes(current.status)) return
    await this.db.run(`INSERT INTO whatsapp_sessions (org_id, status, updated_by) VALUES (?, 'pending', ?)
      ON CONFLICT (org_id) DO UPDATE SET status = CASE WHEN whatsapp_sessions.state IS NULL THEN 'pending' ELSE whatsapp_sessions.status END,
        last_error = NULL, updated_by = excluded.updated_by, updated_at = now()`, orgId, userId)
    this.live.set(orgId, { generation: (current?.generation ?? 0) + 1, socket: null, status: 'starting', qr: null, qrAt: null, attempts: 0, timer: null })
    await this.connect(orgId)
  }

  /** End the link and erase the session: the phone no longer lists this device. */
  async disconnect(orgId: string, userId: string | null): Promise<void> {
    await this.stop(orgId, true)
    await this.serial(orgId, () => this.wipe(orgId, userId, null))
  }

  /** A new QR code from scratch (the old one expired, or the link must be made again). */
  async reset(orgId: string, userId: string | null): Promise<void> {
    await this.disconnect(orgId, userId)
    await this.start(orgId, userId)
  }

  /** At start-up: reconnect every organization whose session was open. */
  async restoreAll(): Promise<void> {
    const rows = await this.db.all<{ org_id: string }>("SELECT org_id FROM whatsapp_sessions WHERE state IS NOT NULL AND status IN ('connected', 'error')")
    for (const { org_id } of rows) {
      await this.start(org_id, null).catch(error => this.app.log.error({ org: org_id, err: String(error) }, 'whatsapp restore failed'))
    }
  }

  /** Server stopping: sockets closed, sessions kept. */
  async closeAll(): Promise<void> {
    for (const orgId of [...this.live.keys()]) await this.stop(orgId, false)
    await Promise.all([...this.writes.values()])
  }

  private async stop(orgId: string, logout: boolean): Promise<void> {
    const live = this.live.get(orgId)
    if (!live) return
    this.live.delete(orgId)
    live.generation = -1
    if (live.timer) clearTimeout(live.timer)
    const socket = live.socket
    live.socket = null
    if (!socket) return
    if (logout) await socket.logout().catch(() => undefined)
    try { socket.end() } catch { /* already closed */ }
  }

  /**
   * One organization's state changes run one after the other, in the order the events came: a late "open" written
   * after a "logged out" would otherwise show an erased session as connected.
   */
  private serial(orgId: string, work: () => Promise<unknown>): Promise<void> {
    const next = (this.writes.get(orgId) ?? Promise.resolve()).then(work).then(() => undefined)
      .catch(error => this.app.log.error({ org: orgId, err: String(error) }, 'whatsapp state not saved'))
    this.writes.set(orgId, next)
    return next
  }

  /** Called inside serial(). */
  private async wipe(orgId: string, userId: string | null, error: string | null): Promise<void> {
    await this.db.run(`INSERT INTO whatsapp_sessions (org_id, status, last_error, updated_by) VALUES (?, 'disconnected', ?, ?)
      ON CONFLICT (org_id) DO UPDATE SET state = NULL, status = 'disconnected', phone = NULL, connected_at = NULL, last_error = excluded.last_error,
        updated_by = COALESCE(excluded.updated_by, whatsapp_sessions.updated_by), updated_at = now()`, orgId, error, userId)
  }

  private async connect(orgId: string): Promise<void> {
    const live = this.live.get(orgId)
    if (!live) return
    const generation = live.generation
    const stale = () => this.live.get(orgId)?.generation !== generation
    const row = await this.db.get<{ state: Buffer | null }>('SELECT state FROM whatsapp_sessions WHERE org_id = ?', orgId)
    let saved: string | null = null
    if (row?.state) {
      try { saved = openSecret<string>(this.config, orgId, PURPOSE, row.state) } catch { saved = null }
    }
    const fail = (error: unknown) => this.app.log.error({ org: orgId, err: String(error) }, 'whatsapp event failed')
    try {
      const socket = await this.driver.connect(saved, state => this.save(orgId, generation, state), {
        qr: code => {
          if (stale()) return
          live.status = 'qr'; live.qr = code; live.qrAt = Date.now()
        },
        open: phone => {
          if (stale()) return
          live.status = 'connected'; live.qr = null; live.qrAt = null; live.attempts = 0
          void this.serial(orgId, () => this.db.run(`UPDATE whatsapp_sessions SET status = 'connected', phone = COALESCE(?, phone), connected_at = COALESCE(connected_at, now()),
            last_error = NULL, updated_at = now() WHERE org_id = ?`, phone ? phone.slice(0, 30) : null, orgId))
        },
        close: info => { if (!stale()) void this.serial(orgId, () => this.closed(orgId, live, info)) },
        message: m => { if (!stale()) this.receive(orgId, m).catch(fail) },
      })
      if (stale()) { try { socket.end() } catch { /* ignore */ } return }
      live.socket = socket
    } catch (error) {
      if (stale()) return
      live.status = 'error'
      await this.db.run("UPDATE whatsapp_sessions SET status = 'error', last_error = ?, updated_at = now() WHERE org_id = ?",
        'Connexion à WhatsApp impossible depuis le serveur. Réessayez dans quelques minutes.', orgId)
      this.app.log.error({ org: orgId, err: String(error) }, 'whatsapp connect failed')
    }
  }

  private async closed(orgId: string, live: Live, info: WaClose): Promise<void> {
    live.socket = null
    if (info.loggedOut) {
      this.live.delete(orgId)
      await this.wipe(orgId, null, "Cet appareil a été déconnecté depuis le téléphone : scannez un nouveau QR code pour relier WhatsApp.")
      return
    }
    if (info.restartRequired) { live.status = 'starting'; await this.connect(orgId); return }
    if (!info.paired) {
      // Nobody scanned the QR codes in time: wait for a person to ask for a new one.
      live.status = 'expired'; live.qr = null; live.qrAt = null
      await this.db.run("UPDATE whatsapp_sessions SET status = 'disconnected', last_error = ?, updated_at = now() WHERE org_id = ?",
        "Le QR code n'a pas été scanné à temps : générez-en un nouveau.", orgId)
      return
    }
    live.attempts += 1
    if (live.attempts > MAX_RETRIES) {
      live.status = 'error'
      await this.db.run("UPDATE whatsapp_sessions SET status = 'error', last_error = ?, updated_at = now() WHERE org_id = ?",
        `Connexion à WhatsApp perdue (${info.reason.slice(0, 60)}) après ${MAX_RETRIES} tentatives. Réessayez ou réinitialisez la liaison.`, orgId)
      return
    }
    live.status = 'reconnecting'
    live.timer = setTimeout(() => { live.timer = null; void this.connect(orgId) }, this.retryDelayMs(live.attempts))
    live.timer.unref?.()
  }

  /** Writes of one organization's session, one after the other; none from a link that was reset meanwhile. */
  private save(orgId: string, generation: number, state: string): Promise<void> {
    return this.serial(orgId, async () => {
      if (this.live.get(orgId)?.generation !== generation) return
      await this.db.run('UPDATE whatsapp_sessions SET state = ?, updated_at = now() WHERE org_id = ?', sealSecret(this.config, orgId, PURPOSE, state), orgId)
    })
  }

  /** A message received: stored once, then read for tickets in the background. */
  private async receive(orgId: string, m: WaIncoming): Promise<void> {
    const body = m.text.trim().slice(0, 8_000)
    if (!body || !m.id) return
    const id = randomUUID()
    const inserted = await this.db.run(`INSERT INTO inbound_messages (id, org_id, channel, external_id, sender, sender_name, chat, body, received_at)
      VALUES (?, ?, 'whatsapp', ?, ?, ?, ?, ?, ?) ON CONFLICT (org_id, channel, external_id) DO NOTHING`,
    id, orgId, `${m.chat}:${m.id}`.slice(0, 300), m.sender.slice(0, 120), m.senderName?.slice(0, 120) ?? null, m.chat.slice(0, 120), body, m.at.toISOString())
    if (!inserted) return
    await this.db.run('UPDATE whatsapp_sessions SET last_message_at = now() WHERE org_id = ?', orgId)
    await enqueue(this.db, orgId, 'read_ticket', id)
  }
}
