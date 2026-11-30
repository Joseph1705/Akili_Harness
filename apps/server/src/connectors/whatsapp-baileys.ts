/**
 * The real WhatsApp Web driver, on the Baileys library (pinned: 7.0.0-rc14). Loaded only when a link is opened, so
 * tests and servers without WhatsApp never load it. Reading only: this module never calls a send function (rule 7),
 * does not mark messages as read, does not appear "online", and does not download the phone's history.
 */
import type { WaDriver, WaHandlers, WaIncoming, WaSocket } from './whatsapp-link.js'

/** Baileys wants a pino-like logger; its traces would carry message content, so nothing is logged. */
const silent = {
  level: 'silent',
  child() { return silent },
  trace() {}, debug() {}, info() {}, warn() {}, error() {},
}

type AnyMessage = Record<string, any> | null | undefined // eslint-disable-line @typescript-eslint/no-explicit-any

/** Text of a message, through the wrappers WhatsApp uses (disappearing, view once, captioned documents). */
export function textOf(message: AnyMessage): string | null {
  let m = message
  for (let i = 0; i < 3 && m; i++) {
    const inner = m.ephemeralMessage?.message ?? m.viewOnceMessage?.message ?? m.viewOnceMessageV2?.message ?? m.documentWithCaptionMessage?.message
    if (!inner) break
    m = inner
  }
  if (!m) return null
  const text = m.conversation ?? m.extendedTextMessage?.text ?? m.imageMessage?.caption ?? m.videoMessage?.caption ?? m.documentMessage?.caption ?? null
  return typeof text === 'string' && text.trim() ? text : null
}

/** "243970000001:12@s.whatsapp.net" → "243970000001". */
export const phoneOf = (jid: string | null | undefined): string | null => (jid ? jid.split('@')[0]!.split(':')[0]! || null : null)

export const baileysDriver: WaDriver = {
  async connect(saved: string | null, save: (state: string) => Promise<void>, on: WaHandlers): Promise<WaSocket> {
    const baileys = await import('@whiskeysockets/baileys')
    const { BufferJSON, DisconnectReason, initAuthCreds, proto, Browsers, fetchLatestBaileysVersion } = baileys
    const makeWASocket = baileys.default
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const data: { creds: any; keys: Record<string, Record<string, unknown>> } = saved ? JSON.parse(saved, BufferJSON.reviver) : { creds: initAuthCreds(), keys: {} }
    const persist = () => save(JSON.stringify(data, BufferJSON.replacer))
    const auth = {
      creds: data.creds,
      keys: {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        get: async (type: string, ids: string[]): Promise<any> => {
          const out: Record<string, unknown> = {}
          for (const id of ids) {
            let value = data.keys[type]?.[id]
            if (type === 'app-state-sync-key' && value) value = proto.Message.AppStateSyncKeyData.fromObject(value as object)
            out[id] = value
          }
          return out
        },
        set: async (changes: Record<string, Record<string, unknown>>) => {
          for (const type of Object.keys(changes)) {
            data.keys[type] ??= {}
            for (const [id, value] of Object.entries(changes[type] ?? {})) {
              if (value) data.keys[type]![id] = value
              else delete data.keys[type]![id]
            }
          }
          await persist()
        },
      },
    }
    // The WhatsApp Web version in use today (an old one is refused); a recent known one if it cannot be fetched.
    let version: [number, number, number] | undefined
    try { version = (await fetchLatestBaileysVersion()).version as [number, number, number] } catch { version = undefined }
    const sock = makeWASocket({
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      auth: auth as any,
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      logger: silent as any,
      ...(version ? { version } : {}),
      browser: Browsers.ubuntu('Chrome'),
      markOnlineOnConnect: false,
      syncFullHistory: false,
      shouldSyncHistoryMessage: () => false,
      getMessage: async () => undefined,
    })
    sock.ev.on('creds.update', update => {
      Object.assign(data.creds, update)
      void persist()
    })
    sock.ev.on('connection.update', update => {
      if (update.qr) on.qr(update.qr)
      if (update.connection === 'open') on.open(phoneOf(sock.user?.id))
      if (update.connection === 'close') {
        const code = (update.lastDisconnect?.error as { output?: { statusCode?: number } } | undefined)?.output?.statusCode
        on.close({
          loggedOut: code === DisconnectReason.loggedOut,
          restartRequired: code === DisconnectReason.restartRequired,
          paired: Boolean(data.creds?.me),
          reason: code ? `code ${code}` : 'raison inconnue',
        })
      }
    })
    sock.ev.on('messages.upsert', ({ messages, type }) => {
      // Live messages only: never the history WhatsApp replays to a new device.
      if (type !== 'notify') return
      for (const m of messages) {
        const chat = m.key.remoteJid ?? ''
        if (m.key.fromMe || !chat || chat === 'status@broadcast' || chat.endsWith('@newsletter') || chat.endsWith('@broadcast')) continue
        const text = textOf(m.message as AnyMessage)
        if (!text || !m.key.id) continue
        const seconds = Number(m.messageTimestamp ?? 0)
        const incoming: WaIncoming = {
          id: m.key.id, chat, sender: m.key.participant ?? chat, senderName: m.pushName ?? null, text,
          at: seconds > 0 ? new Date(seconds * 1000) : new Date(),
        }
        on.message(incoming)
      }
    })
    return {
      end: () => sock.end(undefined),
      logout: async () => { await sock.logout() },
    }
  },
}
