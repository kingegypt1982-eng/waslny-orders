import type { ReactNode } from 'react'
import { Link } from 'react-router-dom'
import type { NavSection } from './admin-access'
import { useAdminAccess } from './useAdminAccess'

export const FORBIDDEN_SECTION_MESSAGE = 'ليست لديك صلاحية للوصول إلى هذا القسم'

/** Shown for a direct URL to a page outside the admin's sections. */
export function ForbiddenPage() {
  return (
    <div className="login-shell forbidden-page" dir="rtl">
      <h1>{FORBIDDEN_SECTION_MESSAGE}</h1>
      <p>يمكنك الانتقال إلى النظرة العامة أو اختيار قسم متاح من القائمة.</p>
      <Link className="button button-primary" to="/">
        العودة إلى النظرة العامة
      </Link>
    </div>
  )
}

/**
 * Route-level guard for direct URLs. The sidebar hides these links as well, but
 * the URL is user input and must not fall through to a page the admin cannot
 * read (its queries would all fail with 403).
 */
export function RequireSection({
  section,
  children,
}: {
  section: NavSection
  children: ReactNode
}) {
  const { canAccess } = useAdminAccess()
  if (!canAccess(section)) return <ForbiddenPage />
  return <>{children}</>
}
