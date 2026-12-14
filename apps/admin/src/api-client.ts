import { API_BASE_URL } from './api-config'
import { adminErrorText } from './admin-access'

export const ADMIN_TOKEN_KEY = 'wasalny-admin-token'
/** Written just before redirecting to /login, so the login page can explain why. */
export const ADMIN_DISABLED_MESSAGE_KEY = 'wasalny-admin-disabled-message'
/** Dispatched for non-session admin errors so the shell can show a toast. */
export const ADMIN_ERROR_EVENT = 'wasalny-admin-error'

export class ApiError extends Error {
  status: number
  code?: string
  details?: unknown

  constructor(message: string, status: number, code?: string, details?: unknown) {
    super(message)
    this.name = 'ApiError'
    this.status = status
    this.code = code
    this.details = details
  }
}

function safeAssignLogin() {
  if (typeof window === 'undefined') return
  if (window.location.pathname === '/login') return
  try {
    window.location.assign('/login')
  } catch {
    // jsdom (tests) does not implement navigation; the caller still gets an error.
  }
}

export function handleUnauthorized() {
  localStorage.removeItem(ADMIN_TOKEN_KEY)
  safeAssignLogin()
}

export function handleAdminDisabled() {
  localStorage.removeItem(ADMIN_TOKEN_KEY)
  localStorage.setItem(ADMIN_DISABLED_MESSAGE_KEY, adminErrorText('ADMIN_DISABLED'))
  safeAssignLogin()
}

export function notifyAdminError(message: string) {
  if (typeof window === 'undefined') return
  window.dispatchEvent(new CustomEvent(ADMIN_ERROR_EVENT, { detail: { message } }))
}

export function token(): string | null {
  return localStorage.getItem(ADMIN_TOKEN_KEY)
}

type ErrorBody = { message?: unknown; code?: unknown }

export async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const currentToken = token()
  let response: Response
  try {
    response = await fetch(`${API_BASE_URL}${path}`, {
      ...init,
      headers: {
        'Content-Type': 'application/json',
        ...(currentToken ? { Authorization: `Bearer ${currentToken}` } : {}),
        ...init?.headers,
      },
    })
  } catch {
    throw new ApiError(
      `Cannot reach the API at ${API_BASE_URL} (server down, network issue, or CORS blocked).`,
      0,
    )
  }

  if (response.status === 401) {
    if (!path.startsWith('/auth/')) handleUnauthorized()
    throw new ApiError(
      'Your session has expired or the credentials are invalid.',
      401,
      'UNAUTHENTICATED',
    )
  }

  if (!response.ok) {
    const body = (await response.json().catch(() => ({}))) as ErrorBody
    const code = typeof body.code === 'string' ? body.code : undefined
    const message =
      typeof body.message === 'string'
        ? body.message
        : `Request failed (${response.status})`

    if (response.status === 403 && code === 'ADMIN_DISABLED') {
      // Disabling an admin must end the session; the shell cannot keep working
      // with a token that JwtStrategy now rejects on every route.
      handleAdminDisabled()
    } else if (response.status === 403) {
      // Section/permission failures keep the session and surface as an Arabic
      // toast instead of forcing another sign-in.
      notifyAdminError(adminErrorText(code, 403))
    }

    throw new ApiError(message, response.status, code, body.message)
  }

  return response.json() as Promise<T>
}
