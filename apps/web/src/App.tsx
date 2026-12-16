import { Navigate, Route, Routes } from 'react-router-dom'
import { useSession } from './state'
import { Login } from './pages/Login'
import { Onboarding } from './pages/Onboarding'
import { Dashboard } from './pages/Dashboard'
import { NewSession } from './pages/NewSession'
import { SessionPage } from './pages/Session'
import { Validations } from './pages/Validations'
import { InvoiceReview } from './pages/InvoiceReview'
import { Packs } from './pages/Packs'
import { Credits } from './pages/Credits'
import { Settings } from './pages/Settings'
import { About } from './pages/About'
import { Platform } from './pages/Platform'
import { DocumentReview } from './pages/DocumentReview'
import { InvoiceNew, Invoices } from './pages/Invoices'
import { Knowledge } from './pages/Knowledge'
import { Approvals } from './pages/Approvals'
import { Tickets } from './pages/Tickets'
import { Health } from './pages/Health'
import { AiActivity } from './pages/AiActivity'
import { AgentSettings } from './pages/AgentSettings'
import { Accounting } from './pages/Accounting'

export function App() {
  const { me, loading } = useSession()
  if (loading) return <div className="center-page"><span className="spinner" /></div>
  if (!me) return <Routes><Route path="*" element={<Login />} /></Routes>
  // The platform's operator has a console, never a company (and never sees inside a client's space).
  if (me.platformAdmin) {
    return (
      <Routes>
        <Route path="/administration" element={<Platform />} />
        <Route path="/a-propos" element={<About />} />
        <Route path="*" element={<Navigate to="/administration" replace />} />
      </Routes>
    )
  }
  if (!me.org || !me.org.onboarding_done_at) return <Routes><Route path="*" element={<Onboarding />} /></Routes>
  return (
    <Routes>
      <Route path="/" element={<Dashboard />} />
      <Route path="/sessions/nouvelle" element={<NewSession />} />
      <Route path="/sessions/:id" element={<SessionPage />} />
      <Route path="/validations" element={<Validations />} />
      <Route path="/comptabilite" element={<Accounting />} />
      <Route path="/validations/:id" element={<InvoiceReview />} />
      <Route path="/documents/:id" element={<DocumentReview />} />
      <Route path="/factures" element={<Invoices />} />
      <Route path="/factures/nouvelle" element={<InvoiceNew />} />
      <Route path="/connaissances" element={<Knowledge />} />
      <Route path="/approbations" element={<Approvals />} />
      <Route path="/tickets" element={<Tickets />} />
      <Route path="/sante" element={<Health />} />
      <Route path="/whatsapp" element={<Navigate to="/tickets" replace />} />
      <Route path="/activite-ia" element={<AiActivity />} />
      <Route path="/agents/:id" element={<AgentSettings />} />
      <Route path="/packs" element={<Packs />} />
      <Route path="/credits" element={<Credits />} />
      <Route path="/parametres" element={<Settings />} />
      <Route path="/a-propos" element={<About />} />
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  )
}
