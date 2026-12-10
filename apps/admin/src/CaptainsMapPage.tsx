import { useEffect, useMemo, useRef, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Link } from 'react-router-dom'
import { ExternalLink, LocateFixed, RefreshCw, Search, Star } from 'lucide-react'
import { CircleMarker, MapContainer, Popup, TileLayer, useMap } from 'react-leaflet'
import type { CircleMarker as LeafletCircleMarker } from 'leaflet'
import 'leaflet/dist/leaflet.css'
import './captains-map.css'
import { API_BASE_URL } from './api-config'
import {
  captainStatusLabel,
  captainStatusShortLabel,
  CAPTAIN_MAP_CENTER,
  CAPTAIN_MAP_DEFAULT_ZOOM,
  CAPTAIN_MAP_FOCUS_ZOOM,
  CAPTAIN_MAP_MAX_ZOOM,
  CAPTAIN_MAP_PATH,
  CAPTAIN_MAP_REFRESH_MS,
  CAPTAIN_MAP_SEARCH_DEBOUNCE_MS,
  filterCaptains,
  lastUpdatedText,
  ratingLabel,
  relativeTime,
  sanitizeCaptainMapResponse,
  summaryItems,
  vehicleTypeLabel,
  type CaptainMapCaptain,
  type CaptainMapFocus,
  type CaptainMapResponse,
  type CaptainMapStatus,
} from './captain-map-view'

const OSM_TILES = 'https://tile.openstreetmap.org/{z}/{x}/{y}.png'
const OSM_ATTRIBUTION =
  '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">OpenStreetMap</a> contributors'

const MARKER_COLORS: Record<CaptainMapStatus, string> = {
  ACTIVE: '#2f9e6f',
  BUSY: '#e08a3c',
  INACTIVE: '#a7b0a9',
}

const EMPTY_CAPTAINS: CaptainMapCaptain[] = []

class CaptainMapApiError extends Error {
  status: number
  constructor(message: string, status: number) {
    super(message)
    this.status = status
  }
}

async function request<T>(path: string): Promise<T> {
  const token = localStorage.getItem('wasalny-admin-token')
  let response: Response
  try {
    response = await fetch(`${API_BASE_URL}${path}`, {
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
    })
  } catch {
    throw new CaptainMapApiError(`Cannot reach the API at ${API_BASE_URL}.`, 0)
  }
  if (response.status === 401) {
    localStorage.removeItem('wasalny-admin-token')
    if (window.location.pathname !== '/login') window.location.assign('/login')
    throw new CaptainMapApiError('Your session has expired.', 401)
  }
  if (!response.ok) {
    const body = (await response.json().catch(() => ({}))) as { message?: unknown }
    throw new CaptainMapApiError(
      typeof body.message === 'string' ? body.message : `Request failed (${response.status})`,
      response.status,
    )
  }
  return response.json() as Promise<T>
}

function markerPath(status: CaptainMapStatus, selected: boolean) {
  return {
    color: selected ? '#1d372e' : '#ffffff',
    weight: selected ? 3 : 2,
    fillColor: MARKER_COLORS[status],
    fillOpacity: status === 'INACTIVE' ? 0.55 : 0.92,
    opacity: status === 'INACTIVE' ? 0.75 : 1,
  }
}

function CaptainPopup({ captain, now }: { captain: CaptainMapCaptain; now: number }) {
  const seen = captain.lastSeenAt
    ? new Date(captain.lastSeenAt).toLocaleString('ar-EG')
    : null
  return (
    <div className="captains-popup" dir="rtl">
      <strong className="captains-popup-name" dir="auto">{captain.name}</strong>
      <div className="captains-popup-meta">
        <span>{vehicleTypeLabel(captain.vehicleType, 'ar')}</span>
        <span className="captains-popup-rating" title="التقييم">
          <Star size={12} aria-hidden="true" /> {ratingLabel(captain.rating)}
        </span>
      </div>
      <span className={`captains-pill captains-pill-${captain.status.toLowerCase()}`}>
        {captainStatusLabel(captain.status, captain.inactiveReason, 'ar')}
      </span>
      <small className="captains-popup-seen" title={seen ?? undefined}>
        آخر ظهور: {relativeTime(captain.lastSeenAt, now, 'ar')}
      </small>
      {captain.activeOrderId && (
        <small className="captains-popup-order">
          الطلب النشط: <code>{captain.activeOrderId}</code>
        </small>
      )}
      <Link className="captains-popup-link" to={`/captains/${captain.id}`}>
        فتح صفحة الكابتن <ExternalLink size={12} aria-hidden="true" />
      </Link>
    </div>
  )
}

function MapViewport({
  captains,
  fitNonce,
  focus,
  selectedId,
  now,
  onSelect,
}: {
  captains: CaptainMapCaptain[]
  fitNonce: number
  focus: CaptainMapFocus | null
  selectedId: string
  now: number
  onSelect: (id: string) => void
}) {
  const map = useMap()
  const markers = useRef(new Map<string, LeafletCircleMarker>())
  const fittedOnce = useRef(false)
  const fittedNonce = useRef(0)

  // Fit only on the first non-empty payload and when the admin presses
  // "عرض الكل", never on the 10-second refresh, so the admin's pan and zoom are
  // never lost. The initial centre already is the Giza fallback.
  useEffect(() => {
    const firstLoad = !fittedOnce.current && captains.length > 0
    const showAll = fitNonce !== fittedNonce.current
    if (!firstLoad && !showAll) return
    fittedOnce.current = true
    fittedNonce.current = fitNonce
    if (captains.length === 0) {
      map.setView([CAPTAIN_MAP_CENTER.lat, CAPTAIN_MAP_CENTER.lng], CAPTAIN_MAP_DEFAULT_ZOOM)
      return
    }
    map.fitBounds(
      captains.map((captain) => [captain.lat, captain.lng] as [number, number]),
      { padding: [36, 36], maxZoom: 15 },
    )
  }, [captains, fitNonce, map])

  // Selecting a captain (sidebar click) only pans/focuses; it does not rebuild
  // the map or reset the zoom of the other markers.
  useEffect(() => {
    if (!focus) return
    map.setView([focus.lat, focus.lng], Math.max(map.getZoom(), CAPTAIN_MAP_FOCUS_ZOOM), { animate: false })
    markers.current.get(focus.id)?.openPopup()
  }, [focus, map])

  return (
    <>
      {captains.map((captain) => (
        <CircleMarker
          key={captain.id}
          center={[captain.lat, captain.lng]}
          radius={captain.status === 'BUSY' ? 9 : 7}
          pathOptions={markerPath(captain.status, selectedId === captain.id)}
          eventHandlers={{ click: () => onSelect(captain.id) }}
          ref={(marker) => {
            if (marker) markers.current.set(captain.id, marker)
            else markers.current.delete(captain.id)
          }}
        >
          <Popup>
            <CaptainPopup captain={captain} now={now} />
          </Popup>
        </CircleMarker>
      ))}
    </>
  )
}

export default function CaptainsMapPage() {
  const [hidden, setHidden] = useState<Set<CaptainMapStatus>>(new Set())
  const [search, setSearch] = useState('')
  const [debouncedSearch, setDebouncedSearch] = useState('')
  const [selectedId, setSelectedId] = useState('')
  const [focus, setFocus] = useState<CaptainMapFocus | null>(null)
  const [fitNonce, setFitNonce] = useState(0)
  const [now, setNow] = useState(() => Date.now())

  const query = useQuery<CaptainMapResponse, CaptainMapApiError>({
    queryKey: ['captain-map'],
    queryFn: () => request<CaptainMapResponse>(CAPTAIN_MAP_PATH),
    refetchInterval: CAPTAIN_MAP_REFRESH_MS,
    refetchIntervalInBackground: false,
    refetchOnWindowFocus: true,
    retry: false,
  })

  // React Query keeps the last successful payload when a poll fails, so the map
  // never blanks out. Sanitising is derived, not stored, to avoid a second copy
  // of the coordinates in component state.
  const snapshot = useMemo(
    () => (query.data ? sanitizeCaptainMapResponse(query.data) : null),
    [query.data],
  )
  const lastUpdated = query.dataUpdatedAt ? new Date(query.dataUpdatedAt) : null

  // Keep "منذ …" fresh between polls without re-fetching the API.
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 30_000)
    return () => window.clearInterval(timer)
  }, [])

  // Pause while the tab is hidden (refetchIntervalInBackground=false) and poll
  // immediately when the admin returns.
  const { refetch } = query
  useEffect(() => {
    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible') void refetch()
    }
    document.addEventListener('visibilitychange', onVisibilityChange)
    return () => document.removeEventListener('visibilitychange', onVisibilityChange)
  }, [refetch])

  useEffect(() => {
    const timer = window.setTimeout(
      () => setDebouncedSearch(search),
      CAPTAIN_MAP_SEARCH_DEBOUNCE_MS,
    )
    return () => window.clearTimeout(timer)
  }, [search])

  const captains = snapshot?.captains ?? EMPTY_CAPTAINS
  const visible = useMemo(
    () => filterCaptains(captains, hidden, debouncedSearch),
    [captains, hidden, debouncedSearch],
  )
  const summary = snapshot?.summary ?? {
    active: 0,
    busy: 0,
    inactive: 0,
    noLocation: 0,
    total: 0,
  }

  const toggleStatus = (status: CaptainMapStatus) => {
    setHidden((current) => {
      const next = new Set(current)
      if (next.has(status)) next.delete(status)
      else next.add(status)
      return next
    })
  }

  const focusCaptain = (captain: CaptainMapCaptain) => {
    setSelectedId(captain.id)
    setFocus((current) => ({
      id: captain.id,
      lat: captain.lat,
      lng: captain.lng,
      nonce: (current?.nonce ?? 0) + 1,
    }))
  }

  const refetchAll = () => {
    setFitNonce((value) => value + 1)
  }

  const emptyMessage = captains.length === 0
    ? 'لا يوجد كباتن بمواقع حالياً'
    : 'لا يوجد كباتن مطابقون لهذا الفلتر.'

  return (
    <>
      <div className="page-heading">
        <div>
          <div className="eyebrow">LIVE FLEET</div>
          <h1>خريطة الكباتن</h1>
          <p>مواقع الكباتن المباشرة وحالة كل كابتن وآخر ظهور.</p>
        </div>
        <div className="heading-actions">
          <span className="sync-state">
            <i /> تحديث تلقائي كل 10 ثوانٍ
          </span>
          <button
            className="button button-outline"
            onClick={() => void refetch()}
            disabled={query.isFetching}
          >
            <RefreshCw size={14} /> {query.isFetching ? 'جارٍ التحديث…' : 'تحديث'}
          </button>
        </div>
      </div>

      {query.isError && (
        <div className="error-banner" role="alert">
          <span>
            <strong>تعذّر تحديث خريطة الكباتن.</strong> يتم عرض آخر بيانات متاحة.
            <small className="captains-error-detail">{query.error?.message}</small>
          </span>
          <button className="button button-outline" onClick={() => void refetch()}>إعادة المحاولة</button>
        </div>
      )}

      <div className="captains-counter-grid" role="group" aria-label="ملخص حالة الكباتن">
        {summaryItems(summary, 'ar').map((item) => {
          const isToggle = item.status !== null
          const active = item.status ? !hidden.has(item.status) : true
          return isToggle ? (
            <button
              key={item.key}
              type="button"
              className={`captains-counter${active ? '' : ' captains-counter-off'}`}
              aria-pressed={active}
              aria-label={`${item.label} ${item.count}`}
              title={active ? `إخفاء ${item.label}` : `إظهار ${item.label}`}
              onClick={() => toggleStatus(item.status as CaptainMapStatus)}
              disabled={item.count === 0}
            >
              <span className={`captains-counter-dot captains-dot-${item.status?.toLowerCase()}`} />
              <span className="captains-counter-label">{item.label}</span>
              <strong className="captains-counter-value">{item.count}</strong>
            </button>
          ) : (
            <div key={item.key} className="captains-counter captains-counter-static">
              <span className="captains-counter-dot captains-dot-empty" />
              <span className="captains-counter-label">{item.label}</span>
              <strong className="captains-counter-value">{item.count}</strong>
            </div>
          )
        })}
      </div>

      <div className="captains-toolbar">
        <label className="captains-search">
          <Search size={15} aria-hidden="true" />
          <input
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder="ابحث باسم الكابتن…"
            aria-label="البحث باسم الكابتن"
            dir="auto"
          />
        </label>
        <div className="captains-toolbar-actions">
          <span className="captains-last-updated">{lastUpdatedText(lastUpdated, 'ar')}</span>
          <button className="button button-outline" onClick={refetchAll}>
            <LocateFixed size={14} /> عرض الكل
          </button>
        </div>
      </div>

      <div className="captains-layout">
        <section className="panel captains-map-panel" aria-label="خريطة مواقع الكباتن">
          <MapContainer
            className="captains-leaflet"
            center={[CAPTAIN_MAP_CENTER.lat, CAPTAIN_MAP_CENTER.lng]}
            zoom={CAPTAIN_MAP_DEFAULT_ZOOM}
            minZoom={5}
            maxZoom={CAPTAIN_MAP_MAX_ZOOM}
            preferCanvas
            scrollWheelZoom
          >
            <TileLayer
              url={OSM_TILES}
              attribution={OSM_ATTRIBUTION}
              maxZoom={CAPTAIN_MAP_MAX_ZOOM}
            />
            <MapViewport
              captains={visible}
              fitNonce={fitNonce}
              focus={focus}
              selectedId={selectedId}
              now={now}
              onSelect={setSelectedId}
            />
          </MapContainer>
          {(!snapshot || visible.length === 0) && (
            <div className="captains-map-overlay" aria-live="polite">
              <span>{query.isPending && !snapshot ? 'جارٍ تحميل الخريطة…' : emptyMessage}</span>
            </div>
          )}
        </section>

        <aside className="panel captains-sidebar" aria-label="قائمة الكباتن">
          <div className="captains-sidebar-head">
            <div>
              <div className="panel-kicker">CAPTAINS</div>
              <h2>الكباتن ({visible.length})</h2>
            </div>
            <span className="captains-total">من {summary.total}</span>
          </div>
          <div className="captains-list" role="list" aria-label="قائمة الكباتن">
            {visible.map((captain) => (
              <div key={captain.id} role="listitem">
                <button
                  type="button"
                  className={`captains-list-item${selectedId === captain.id ? ' is-selected' : ''}`}
                  onClick={() => focusCaptain(captain)}
                >
                  <span className={`captains-dot captains-dot-${captain.status.toLowerCase()}`} />
                  <span className="captains-list-main">
                    <strong dir="auto">{captain.name}</strong>
                    <small>
                      {vehicleTypeLabel(captain.vehicleType, 'ar')} ·{' '}
                      {captainStatusShortLabel(captain.status, 'ar')}
                      {captain.inactiveReason === 'STALE' ? ' (آخر موقع قديم)' : ''}
                      {captain.inactiveReason === 'OFFLINE' ? ' (غير متصل)' : ''}
                    </small>
                  </span>
                  <span className="captains-list-time">
                    {relativeTime(captain.lastSeenAt, now, 'ar')}
                  </span>
                </button>
              </div>
            ))}
            {visible.length === 0 && (
              <div className="captains-list-empty">{emptyMessage}</div>
            )}
          </div>
        </aside>
      </div>
    </>
  )
}
