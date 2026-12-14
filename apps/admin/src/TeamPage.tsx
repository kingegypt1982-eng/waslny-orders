import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Check, KeyRound, PencilLine, Plus, ShieldCheck, X } from 'lucide-react'
import { ApiError, api } from './api-client'
import { useAdminAccess } from './useAdminAccess'
import {
  ADMIN_SECTIONS,
  ADMIN_SECTION_LABELS,
  adminErrorText,
  type AdminLevelName,
  type AdminSectionName,
} from './admin-access'

type SectionGrant = { section: AdminSectionName; level: AdminLevelName }

export type TeamAdmin = {
  userId: string
  name: string
  email: string
  isOwner: boolean
  implicitOwner: boolean
  disabled: boolean
  disabledAt: string | null
  suspended: boolean
  sections: SectionGrant[]
  lastActivityAt: string | null
  createdAt: string
}

type TeamResponse = { items: TeamAdmin[] }
type SectionDraft = Record<AdminSectionName, AdminLevelName | 'NONE'>

type CreatePayload = {
  name: string
  email: string
  phone?: string
  password: string
  sections: SectionGrant[]
}

type UpdatePayload = {
  sections?: SectionGrant[]
  isOwner?: boolean
  disabled?: boolean
}

const EMPTY_DRAFT = Object.fromEntries(
  ADMIN_SECTIONS.map((section) => [section, 'NONE']),
) as SectionDraft

function draftFrom(admin?: TeamAdmin): SectionDraft {
  const draft = { ...EMPTY_DRAFT }
  for (const grant of admin?.sections ?? []) draft[grant.section] = grant.level
  return draft
}

function sectionsFromDraft(draft: SectionDraft): SectionGrant[] {
  return ADMIN_SECTIONS.filter((section) => draft[section] !== 'NONE').map(
    (section) => ({ section, level: draft[section] as AdminLevelName }),
  )
}

const fmtDate = (value?: string | null) =>
  value ? new Date(value).toLocaleString('en-GB') : '—'

function SectionGrants({
  draft,
  onChange,
  disabled,
}: {
  draft: SectionDraft
  onChange: (section: AdminSectionName, level: AdminLevelName | 'NONE') => void
  disabled?: boolean
}) {
  return (
    <div className="section-grant-grid">
      {ADMIN_SECTIONS.map((section) => (
        <label key={section} className="section-grant-row">
          <span>{ADMIN_SECTION_LABELS[section]}</span>
          <select
            aria-label={`${ADMIN_SECTION_LABELS[section]} access level`}
            value={draft[section]}
            disabled={disabled}
            onChange={(event) =>
              onChange(section, event.target.value as AdminLevelName | 'NONE')
            }
          >
            <option value="NONE">No access</option>
            <option value="VIEW">View only</option>
            <option value="EDIT">Full edit</option>
          </select>
        </label>
      ))}
    </div>
  )
}

export default function TeamPage() {
  const cache = useQueryClient()
  const { isOwner } = useAdminAccess()
  const canManage = isOwner
  const team = useQuery<TeamResponse, ApiError>({
    queryKey: ['admin-admins'],
    queryFn: () => api<TeamResponse>('/admin/admins'),
  })
  const items = team.data?.items ?? []
  const activeOwners = items.filter(
    (admin) => admin.isOwner && !admin.disabled && !admin.suspended,
  ).length

  const [notice, setNotice] = useState('')
  const [actionError, setActionError] = useState('')

  const [createOpen, setCreateOpen] = useState(false)
  const [createDraft, setCreateDraft] = useState<SectionDraft>(EMPTY_DRAFT)
  const [form, setForm] = useState({ name: '', email: '', phone: '', password: '' })
  const [formError, setFormError] = useState('')

  const [editing, setEditing] = useState<TeamAdmin | null>(null)
  const [editDraft, setEditDraft] = useState<SectionDraft>(EMPTY_DRAFT)
  const [editOwner, setEditOwner] = useState(false)
  const [editDisabled, setEditDisabled] = useState(false)
  const [confirmOwner, setConfirmOwner] = useState(false)

  const [resetting, setResetting] = useState<TeamAdmin | null>(null)
  const [newPassword, setNewPassword] = useState('')
  const [resetError, setResetError] = useState('')

  const createAdmin = useMutation<TeamAdmin, ApiError, CreatePayload>({
    mutationFn: (body) =>
      api<TeamAdmin>('/admin/admins', {
        method: 'POST',
        body: JSON.stringify(body),
      }),
    onSuccess: (created) => {
      setCreateOpen(false)
      setForm({ name: '', email: '', phone: '', password: '' })
      setCreateDraft(EMPTY_DRAFT)
      setFormError('')
      setActionError('')
      setNotice(`تمت إضافة ${created.name} إلى فريق الإدارة.`)
      void cache.invalidateQueries({ queryKey: ['admin-admins'] })
    },
    onError: (error) => setFormError(adminErrorText(error.code, error.status)),
  })

  const updateAdmin = useMutation<
    TeamAdmin,
    ApiError,
    { userId: string; changes: UpdatePayload }
  >({
    mutationFn: ({ userId, changes }) =>
      api<TeamAdmin>(`/admin/admins/${userId}`, {
        method: 'PATCH',
        body: JSON.stringify(changes),
      }),
    onSuccess: (updated) => {
      setEditing(null)
      setFormError('')
      setActionError('')
      setNotice(`تم تحديث صلاحيات ${updated.name}.`)
      void cache.invalidateQueries({ queryKey: ['admin-admins'] })
      void cache.invalidateQueries({ queryKey: ['admin-me'] })
    },
    onError: (error) => setFormError(adminErrorText(error.code, error.status)),
  })

  const resetPassword = useMutation<
    { userId: string; reset: boolean },
    ApiError,
    { userId: string; password: string }
  >({
    mutationFn: ({ userId, password }) =>
      api(`/admin/admins/${userId}/reset-password`, {
        method: 'POST',
        body: JSON.stringify({ password }),
      }),
    onSuccess: () => {
      setResetting(null)
      setNewPassword('')
      setResetError('')
      setNotice('تم تعيين كلمة مرور جديدة. أعلم المسؤول بها عبر قناة آمنة.')
    },
    onError: (error) => setResetError(adminErrorText(error.code, error.status)),
  })

  const openCreate = () => {
    setCreateOpen(true)
    setForm({ name: '', email: '', phone: '', password: '' })
    setCreateDraft(EMPTY_DRAFT)
    setFormError('')
    setActionError('')
    setNotice('')
  }

  const openEdit = (admin: TeamAdmin) => {
    setEditing(admin)
    setEditDraft(draftFrom(admin))
    setEditOwner(admin.isOwner)
    setEditDisabled(admin.disabled || admin.suspended)
    setConfirmOwner(false)
    setFormError('')
    setActionError('')
    setNotice('')
  }

  const openReset = (admin: TeamAdmin) => {
    setResetting(admin)
    setNewPassword('')
    setResetError('')
    setActionError('')
    setNotice('')
  }

  const submitCreate = (event: React.FormEvent) => {
    event.preventDefault()
    const name = form.name.trim()
    const email = form.email.trim()
    const phone = form.phone.trim()
    if (name.length < 2) return setFormError('اكتب اسم المسؤول الكامل (حرفان على الأقل).')
    if (!/^\S+@\S+\.\S+$/.test(email)) return setFormError('اكتب بريدًا إلكترونيًا صحيحًا.')
    if (phone && !/^\+\d{10,15}$/.test(phone)) {
      return setFormError('رقم الهاتف يجب أن يكون بالصيغة الدولية، مثل +201012345678.')
    }
    if (form.password.length < 12) {
      return setFormError('كلمة المرور يجب أن تكون 12 حرفًا على الأقل.')
    }
    createAdmin.mutate({
      name,
      email,
      password: form.password,
      ...(phone ? { phone } : {}),
      sections: sectionsFromDraft(createDraft),
    })
  }

  const submitEdit = (event: React.FormEvent) => {
    event.preventDefault()
    if (!editing) return
    if (editOwner && !editing.isOwner && !confirmOwner) {
      return setFormError('أكد منح صلاحية المالك قبل الحفظ.')
    }
    if (editing.isOwner && activeOwners <= 1) {
      if (!editOwner) return setFormError('لا يمكن إزالة ملكية آخر مالك للنظام.')
      if (editDisabled) return setFormError('لا يمكن تعطيل آخر مالك للنظام.')
    }
    updateAdmin.mutate({
      userId: editing.userId,
      changes: {
        isOwner: editOwner,
        disabled: editDisabled,
        sections: sectionsFromDraft(editDraft),
      },
    })
  }

  const submitReset = (event: React.FormEvent) => {
    event.preventDefault()
    if (!resetting) return
    if (newPassword.length < 12) {
      return setResetError('كلمة المرور يجب أن تكون 12 حرفًا على الأقل.')
    }
    resetPassword.mutate({ userId: resetting.userId, password: newPassword })
  }

  return (
    <>
      <div className="page-heading">
        <div>
          <div className="eyebrow">ACCESS CONTROL</div>
          <h1>Team</h1>
          <p>Manage administrator accounts, section permissions and owner access.</p>
        </div>
        <div className="heading-actions">
          {canManage && (
            <button className="button button-primary" onClick={openCreate}>
              <Plus size={15} /> Add administrator
            </button>
          )}
        </div>
      </div>

      {team.error && (
        <div className="error-banner" role="alert">
          <span><strong>Data not loaded:</strong> {adminErrorText(team.error.code, team.error.status)}</span>
          <button className="button button-outline" onClick={() => team.refetch()}>Retry</button>
        </div>
      )}
      {actionError && <div className="error-banner" role="alert"><span><strong>Action failed:</strong> {actionError}</span></div>}
      {notice && <div className="success-banner" role="status">{notice}</div>}

      <section className="panel table-panel">
        <div className="panel-heading table-heading">
          <div>
            <div className="panel-kicker">ADMINISTRATORS</div>
            <h2>{items.length} account{items.length === 1 ? '' : 's'}</h2>
          </div>
          <span className="settings-copy" style={{ margin: 0 }}>
            Only owners can change this page.
          </span>
        </div>
        <div className="table-scroll">
          <table>
            <thead>
              <tr>
                <th>ADMIN</th>
                <th>ROLE</th>
                <th>SECTIONS</th>
                <th>STATUS</th>
                <th>LAST ACTIVITY</th>
                <th>ACTIONS</th>
              </tr>
            </thead>
            <tbody>
              {items.map((admin) => {
                const disabled = admin.disabled || admin.suspended
                return (
                  <tr key={admin.userId}>
                    <td>
                      <strong>{admin.name}</strong>
                      <small>{admin.email}</small>
                    </td>
                    <td>
                      {admin.isOwner ? (
                        <span className="section-chip section-chip-owner">
                          {admin.implicitOwner ? 'Implicit owner' : 'Owner'}
                        </span>
                      ) : (
                        'Admin'
                      )}
                    </td>
                    <td>
                      {admin.isOwner ? (
                        <span className="section-chip section-chip-owner">كل الأقسام</span>
                      ) : admin.sections.length === 0 ? (
                        <span className="muted">No access</span>
                      ) : (
                        <div className="section-chips">
                          {admin.sections.map((grant) => (
                            <span key={grant.section} className="section-chip">
                              {ADMIN_SECTION_LABELS[grant.section]} ·{' '}
                              {grant.level === 'EDIT' ? 'تعديل' : 'عرض'}
                            </span>
                          ))}
                        </div>
                      )}
                    </td>
                    <td>
                      <span className={`status ${disabled ? 'status-suspended' : 'status-active'}`}>
                        <i /> {disabled ? 'Disabled' : 'Active'}
                      </span>
                    </td>
                    <td>{fmtDate(admin.lastActivityAt)}</td>
                    <td>
                      {canManage ? (
                        <div className="inline-actions">
                          <button
                            className="button button-outline"
                            onClick={() => openEdit(admin)}
                          >
                            <PencilLine size={14} /> Edit access
                          </button>
                          <button
                            className="button button-outline"
                            onClick={() => openReset(admin)}
                          >
                            <KeyRound size={14} /> Reset password
                          </button>
                        </div>
                      ) : (
                        <span className="muted">Owner only</span>
                      )}
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
        {!team.error && items.length === 0 && (
          <div className="empty-inline">
            {team.isPending ? 'Loading…' : 'No administrator accounts yet.'}
          </div>
        )}
      </section>

      {createOpen && (
        <div className="modal-scrim" role="dialog" aria-modal="true">
          <div className="modal-card modal-card-wide">
            <div className="panel-heading">
              <div>
                <div className="panel-kicker">NEW ADMIN</div>
                <h2>Add an administrator</h2>
              </div>
              <button className="icon-button" aria-label="Close" onClick={() => setCreateOpen(false)}>
                <X size={16} />
              </button>
            </div>
            <p className="settings-copy">
              The account can sign in immediately. Grant only the sections this person needs.
            </p>
            <form className="access-form" onSubmit={submitCreate}>
              <label>Full name
                <input
                  required
                  value={form.name}
                  onChange={(event) => setForm({ ...form, name: event.target.value })}
                  placeholder="Ahmed Hassan"
                />
              </label>
              <label>Email
                <input
                  type="email"
                  required
                  autoComplete="off"
                  value={form.email}
                  onChange={(event) => setForm({ ...form, email: event.target.value })}
                  placeholder="admin@wasalny.app"
                />
              </label>
              <label>Phone (optional)
                <input
                  type="tel"
                  value={form.phone}
                  onChange={(event) => setForm({ ...form, phone: event.target.value })}
                  placeholder="+201012345678"
                />
              </label>
              <label>Password
                <input
                  type="password"
                  required
                  minLength={12}
                  autoComplete="new-password"
                  value={form.password}
                  onChange={(event) => setForm({ ...form, password: event.target.value })}
                  placeholder="At least 12 characters"
                />
              </label>
              <div>
                <div className="panel-kicker" style={{ marginBottom: 7 }}>SECTION ACCESS</div>
                <SectionGrants
                  draft={createDraft}
                  onChange={(section, level) =>
                    setCreateDraft((current) => ({ ...current, [section]: level }))
                  }
                />
              </div>
              {formError && <p className="form-message error-text" role="alert">{formError}</p>}
              <div className="modal-actions">
                <button type="button" className="button button-outline" onClick={() => setCreateOpen(false)}>
                  Cancel
                </button>
                <button type="submit" className="button button-primary" disabled={createAdmin.isPending}>
                  <Check size={15} /> {createAdmin.isPending ? 'Creating…' : 'Create administrator'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {editing && (
        <div className="modal-scrim" role="dialog" aria-modal="true">
          <div className="modal-card modal-card-wide">
            <div className="panel-heading">
              <div>
                <div className="panel-kicker">ACCESS</div>
                <h2>{editing.name}</h2>
              </div>
              <button className="icon-button" aria-label="Close" onClick={() => setEditing(null)}>
                <X size={16} />
              </button>
            </div>
            <p className="settings-copy">{editing.email}</p>
            <form className="access-form" onSubmit={submitEdit}>
              <label className="toggle-row">
                <input
                  type="checkbox"
                  checked={editOwner}
                  disabled={!canManage}
                  onChange={(event) => {
                    setEditOwner(event.target.checked)
                    if (!event.target.checked) setConfirmOwner(false)
                  }}
                />
                <span>Owner — full access to every section and this page</span>
              </label>
              {editOwner && !editing.isOwner && (
                <label className="toggle-row owner-confirm">
                  <input
                    type="checkbox"
                    checked={confirmOwner}
                    disabled={!canManage}
                    onChange={(event) => setConfirmOwner(event.target.checked)}
                  />
                  <span>
                    أؤكد منح هذا الحساب صلاحية المالك الكاملة: وصول لكل الأقسام،
                    وإدارة الفريق وسجل التدقيق، دون الحاجة إلى منح أقسام.
                  </span>
                </label>
              )}
              <label className="toggle-row">
                <input
                  type="checkbox"
                  checked={editDisabled}
                  disabled={!canManage}
                  onChange={(event) => setEditDisabled(event.target.checked)}
                />
                <span>Disabled — blocks sign-in and ends existing sessions</span>
              </label>
              <div>
                <div className="panel-kicker" style={{ marginBottom: 7 }}>SECTION ACCESS</div>
                <SectionGrants
                  draft={editDraft}
                  disabled={editOwner || !canManage}
                  onChange={(section, level) =>
                    setEditDraft((current) => ({ ...current, [section]: level }))
                  }
                />
                {editOwner && (
                  <p className="settings-copy" style={{ margin: '8px 0 0' }}>
                    Owners ignore section grants; every page is available.
                  </p>
                )}
              </div>
              {formError && <p className="form-message error-text" role="alert">{formError}</p>}
              <div className="modal-actions">
                <button type="button" className="button button-outline" onClick={() => setEditing(null)}>
                  Cancel
                </button>
                <button type="submit" className="button button-primary" disabled={!canManage || updateAdmin.isPending || (editOwner && !editing.isOwner && !confirmOwner)}>
                  <Check size={15} /> {updateAdmin.isPending ? 'Saving…' : 'Save access'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {resetting && (
        <div className="modal-scrim" role="dialog" aria-modal="true">
          <div className="modal-card">
            <div className="panel-heading">
              <div>
                <div className="panel-kicker">RESET PASSWORD</div>
                <h2>{resetting.name}</h2>
              </div>
              <button className="icon-button" aria-label="Close" onClick={() => setResetting(null)}>
                <X size={16} />
              </button>
            </div>
            <p className="settings-copy">
              The new password is sent to the API once and never shown again. Share it over a
              secure channel.
            </p>
            <form className="access-form" onSubmit={submitReset}>
              <label>New password
                <input
                  type="password"
                  required
                  minLength={12}
                  autoComplete="new-password"
                  value={newPassword}
                  onChange={(event) => setNewPassword(event.target.value)}
                  placeholder="At least 12 characters"
                />
              </label>
              {resetError && <p className="form-message error-text" role="alert">{resetError}</p>}
              <div className="modal-actions">
                <button type="button" className="button button-outline" onClick={() => setResetting(null)}>
                  Cancel
                </button>
                <button type="submit" className="button button-primary" disabled={resetPassword.isPending}>
                  <ShieldCheck size={15} /> {resetPassword.isPending ? 'Resetting…' : 'Reset password'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </>
  )
}
