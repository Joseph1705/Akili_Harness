/** WhatsApp linked by QR code: shown on the health screen and in Settings › Connectors. Reading only. */
import { useCallback, useEffect, useState } from 'react'
import { ago, api, ApiError } from '../api'
import { can, useSession } from '../state'

export interface Link {
  status: 'disconnected' | 'starting' | 'qr' | 'connected' | 'reconnecting' | 'expired' | 'error'
  phone: string | null
  qr_svg: string | null
  qr_at: string | null
  connected_at: string | null
  last_message_at: string | null
  last_error: string | null
}

export const LINK_STATUS: Record<Link['status'], [string, string]> = {
  disconnected: ['Non relié', 'neutral'], starting: ['Préparation du QR code…', 'neutral'], qr: ['QR code à scanner', 'alert'],
  connected: ['Relié', 'green'], reconnecting: ['Reconnexion…', 'alert'], expired: ['QR code expiré', 'alert'], error: ['À corriger', 'reject'],
}

const phone = (p: string | null) => (p ? `+${p.replace(/^\+/, '')}` : '')

export function WhatsAppLink({ compact = false }: { compact?: boolean }) {
  const { me, toast } = useSession()
  const admin = can.configure(me?.org?.role)
  const [link, setLink] = useState<Link | null>(null)
  const [busy, setBusy] = useState(false)
  const load = useCallback(() => api.get<{ link: Link }>('/api/connectors/whatsapp').then(r => setLink(r.link)).catch(() => undefined), [])
  const waiting = link && ['starting', 'qr', 'reconnecting'].includes(link.status)
  // The QR code changes every 20 seconds or so: follow it closely while one waits.
  useEffect(() => {
    void load()
    const timer = window.setInterval(() => void load(), waiting ? 2000 : 15000)
    return () => window.clearInterval(timer)
  }, [load, waiting])

  const act = async (path: string, method: 'post' | 'del', done?: string) => {
    setBusy(true)
    try {
      const r = method === 'post' ? await api.post<{ link: Link }>(path, {}) : await api.del<{ link: Link }>(path)
      setLink(r.link)
      if (done) toast(done)
    } catch (err) { toast(err instanceof ApiError ? err.message : 'Erreur.', 'err') } finally { setBusy(false) }
  }

  if (!link) return <div className="card card-pad"><span className="spinner" /></div>
  const [label, tone] = LINK_STATUS[link.status]
  return (
    <div className="card card-pad stack" style={{ gap: 12 }}>
      <div className="spread">
        <b>WhatsApp</b>
        <span className={`badge ${tone}`}>{label}{link.status === 'connected' && link.phone ? ` · ${phone(link.phone)}` : ''}</span>
      </div>

      {link.status === 'qr' && link.qr_svg && (
        <div className="wa-qr">
          <img src={`data:image/svg+xml;utf8,${encodeURIComponent(link.qr_svg)}`} alt="QR code à scanner avec WhatsApp" width={232} height={232} />
          <ol className="small">
            <li>Ouvrez WhatsApp sur le téléphone du numéro qui reçoit les tickets.</li>
            <li>Touchez <b>⋮</b> ou <b>Réglages</b>, puis <b>Appareils connectés</b> › <b>Connecter un appareil</b>.</li>
            <li>Visez ce code. Il se renouvelle tout seul ; s'il expire, touchez « Nouveau QR code ».</li>
          </ol>
        </div>
      )}
      {link.status === 'qr' && !link.qr_svg && <span className="small muted">Un QR code attend d'être scanné. Seul un administrateur peut l'afficher.</span>}
      {link.status === 'starting' && <div className="row small muted" style={{ gap: 8 }}><span className="spinner" /> Connexion à WhatsApp…</div>}

      {link.status === 'connected' && (
        <span className="small muted">
          Les messages reçus sur ce numéro sont lus pour en tirer des tickets{link.last_message_at ? ` · dernier message ${ago(link.last_message_at)}` : ''}.
          Rien n'est jamais envoyé depuis l'application.
        </span>
      )}
      {link.status === 'disconnected' && !link.last_error && (
        <span className="small muted">Reliez le numéro sur lequel les chauffeurs et chefs de chantier envoient leurs tickets : l'application lira leurs messages, sans jamais répondre.</span>
      )}
      {link.last_error && link.status !== 'connected' && <span className="small error-text">{link.last_error}</span>}

      {admin && (
        <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
          {['disconnected', 'expired', 'error'].includes(link.status) && (
            <button className="btn primary" disabled={busy} onClick={() => act('/api/connectors/whatsapp/start', 'post')}>
              {link.status === 'expired' ? 'Nouveau QR code' : 'Afficher le QR code'}
            </button>
          )}
          {link.status !== 'disconnected' && (
            <button className="btn" disabled={busy} title="Coupe la liaison, efface la session et affiche un nouveau QR code"
              onClick={() => act('/api/connectors/whatsapp/reset', 'post', 'Liaison réinitialisée : scannez le nouveau QR code.')}>Réinitialiser</button>
          )}
          {link.status !== 'disconnected' && (
            <button className="btn danger" disabled={busy} onClick={() => act('/api/connectors/whatsapp', 'del', 'WhatsApp déconnecté.')}>Déconnecter</button>
          )}
        </div>
      )}
      {!compact && (
        <span className="tiny muted">
          Liaison de type WhatsApp Web (non officielle) : WhatsApp peut suspendre un numéro qu'il juge abusif. Utilisez de préférence un numéro
          dédié aux tickets. La session est chiffrée sur nos serveurs ; « Réinitialiser » l'efface.
        </span>
      )}
    </div>
  )
}
