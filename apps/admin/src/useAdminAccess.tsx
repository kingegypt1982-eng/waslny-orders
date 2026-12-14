import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react'
import { Navigate } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import {
  ADMIN_ERROR_EVENT,
  ADMIN_TOKEN_KEY,
  ApiError,
  api,
  handleAdminDisabled,
  token,
} from './api-client'
import {
  adminErrorText,
  canAccessSection,
  canEditSection,
  type AdminAccess,
  type AdminSectionGrant,
  type AdminSectionName,
  type NavSection,
} from './admin-access'

export type AdminMe = {
  role: string
  isOwner: boolean
  implicitOwner: boolean
  disabled: boolean
  sections: AdminSectionGrant[]
}

type AdminAccessContextValue = {
  access: AdminAccess
  isOwner: boolean
  isLoading: boolean
  error: ApiError | undefined
  canAccess: (section: NavSection) => boolean
  canEdit: (section: AdminSectionName) => boolean
  toast: string | null
  dismissToast: () => void
  refresh: () => void
}

/**
 * Tests and isolated page renders have no provider; default to full access so
 * a page never disappears from a unit test. The real shell always mounts the
 * provider, which replaces this with the /admin/me snapshot.
 */
const FULL_ACCESS: AdminAccess = { isOwner: true, sections: [] }

const AdminAccessContext = createContext<AdminAccessContextValue>({
  access: FULL_ACCESS,
  isOwner: true,
  isLoading: false,
  error: undefined,
  canAccess: () => true,
  canEdit: () => true,
  toast: null,
  dismissToast: () => {},
  refresh: () => {},
})

export function useAdminAccess() {
  return useContext(AdminAccessContext)
}

export function useCanAccess(section: NavSection) {
  return useAdminAccess().canAccess(section)
}

export function useCanEdit(section: AdminSectionName) {
  return useAdminAccess().canEdit(section)
}

function AccessLoading() {
  return (
    <div className="login-shell">
      <p>Checking administrator access…</p>
    </div>
  )
}

function AccessError({ error, onRetry }: { error: ApiError; onRetry: () => void }) {
  return (
    <div className="login-shell" dir="rtl">
      <h1>تعذر التحقق من الصلاحيات</h1>
      <p>{adminErrorText(error.code, error.status)}</p>
      <button className="button button-primary" onClick={onRetry}>
        إعادة المحاولة
      </button>
    </div>
  )
}

/**
 * Loads GET /admin/me once per session and exposes the section snapshot to the
 * shell, sidebar, guards and pages. A 401 or ADMIN_DISABLED ends the session.
 */
export function AdminAccessProvider({ children }: { children: ReactNode }) {
  const [toast, setToast] = useState<string | null>(null)
  const hasToken = Boolean(token())

  const me = useQuery<AdminMe, ApiError>({
    queryKey: ['admin-me'],
    queryFn: () => api<AdminMe>('/admin/me'),
    enabled: hasToken,
    retry: false,
    staleTime: 5 * 60_000,
  })

  useEffect(() => {
    const onAdminError = (event: Event) => {
      const detail = (event as CustomEvent<{ message?: string }>).detail
      if (detail?.message) setToast(detail.message)
    }
    window.addEventListener(ADMIN_ERROR_EVENT, onAdminError)
    return () => window.removeEventListener(ADMIN_ERROR_EVENT, onAdminError)
  }, [])

  const dismissToast = useCallback(() => setToast(null), [])
  const refresh = useCallback(() => {
    void me.refetch()
  }, [me])

  const access = useMemo<AdminAccess>(() => {
    if (!me.data) return FULL_ACCESS
    return {
      isOwner: me.data.isOwner,
      implicitOwner: me.data.implicitOwner,
      sections: me.data.sections ?? [],
    }
  }, [me.data])

  const canAccess = useCallback(
    (section: NavSection) => canAccessSection(access, section),
    [access],
  )
  const canEdit = useCallback(
    (section: AdminSectionName) => canEditSection(access, section),
    [access],
  )

  const value = useMemo<AdminAccessContextValue>(
    () => ({
      access,
      isOwner: access.isOwner,
      isLoading: me.isPending,
      error: me.error ?? undefined,
      canAccess,
      canEdit,
      toast,
      dismissToast,
      refresh,
    }),
    [access, me.isPending, me.error, canAccess, canEdit, toast, dismissToast, refresh],
  )

  if (!hasToken) return <Navigate to="/login" replace />

  if (me.error) {
    if (me.error.status === 401) return <Navigate to="/login" replace />
    if (me.error.code === 'ADMIN_DISABLED') {
      // api() already wrote the message and cleared the token; be explicit for
      // environments where navigation is mocked (tests) and for a stale tab.
      if (token()) handleAdminDisabled()
      return <Navigate to="/login" replace />
    }
    return <AccessError error={me.error} onRetry={refresh} />
  }

  if (me.isPending || !me.data) return <AccessLoading />

  return (
    <AdminAccessContext.Provider value={value}>
      {children}
      {toast && (
        <div className="admin-toast" role="alert" dir="rtl">
          <span>{toast}</span>
          <button className="icon-button" aria-label="إغلاق التنبيه" onClick={dismissToast}>
            ×
          </button>
        </div>
      )}
    </AdminAccessContext.Provider>
  )
}

export function clearAdminSession() {
  localStorage.removeItem(ADMIN_TOKEN_KEY)
}
