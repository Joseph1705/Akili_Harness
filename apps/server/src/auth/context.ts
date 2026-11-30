/** Request context: the logged-in user, the session, and the current organization with the member's role. */
import type { FastifyReply, FastifyRequest } from 'fastify'
import type { Config } from '../config.js'
import { HttpError, forbidden, notFound } from '../errors.js'

export type Role = 'owner' | 'admin' | 'operator' | 'reader' | 'accountant'

export interface User {
  id: string
  email: string
  first_name: string | null
  last_name: string | null
  phone: string | null
  locale: string
  timezone: string
}

export interface OrgContext {
  id: string
  name: string
  plan: 'solo' | 'entreprise'
  role: Role
}

declare module 'fastify' {
  interface FastifyRequest {
    user?: User
    sessionId?: string
    org?: OrgContext
  }
}

/** Who may do what. The accountant sees and validates but configures nothing (directive 4.3). */
export const CAN = {
  read: ['owner', 'admin', 'operator', 'reader', 'accountant'],
  operate: ['owner', 'admin', 'operator'],
  validate: ['owner', 'admin', 'operator', 'accountant'],
  configure: ['owner', 'admin'],
  billing: ['owner', 'admin'],
} as const satisfies Record<string, readonly Role[]>

export function userOf(request: FastifyRequest): User {
  if (!request.user) throw new HttpError(401, 'unauthenticated', 'Connectez-vous pour continuer.')
  return request.user
}

/** The platform's operator (AKILI_PLATFORM_ADMINS): has a console, never a company, never inside a client's space. */
export function isOperator(request: FastifyRequest): boolean {
  return Boolean(request.user && request.server.deps.config.platformAdmins.includes(request.user.email))
}

export const operatorForbidden = () => forbidden("Le compte opérateur de la plateforme n'a pas d'entreprise et n'accède pas aux espaces des clients.")

/** A platform operator (AKILI_PLATFORM_ADMINS). Not a 403: the platform area does not exist for anyone else. */
export function platformAdminOf(request: FastifyRequest, config: Pick<Config, 'platformAdmins'>): User {
  const user = userOf(request)
  if (!config.platformAdmins.includes(user.email)) throw notFound('Page')
  return user
}

export function orgOf(request: FastifyRequest, allowed: readonly Role[] = CAN.read): OrgContext {
  userOf(request)
  if (isOperator(request)) throw operatorForbidden()
  if (!request.org) throw new HttpError(409, 'onboarding_required', "Créez d'abord votre espace.")
  if (!allowed.includes(request.org.role)) throw forbidden()
  return request.org
}

export type Handler = (request: FastifyRequest, reply: FastifyReply) => Promise<unknown>
