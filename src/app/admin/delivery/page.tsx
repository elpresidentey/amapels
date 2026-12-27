'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import { useRouter } from 'next/navigation'
import {
  AlertTriangle,
  Check,
  MapPin,
  Pencil,
  Plus,
  RefreshCw,
  Trash2,
  Truck,
  X,
} from 'lucide-react'
import { getAdminAuthHeaders } from '@/lib/admin-api'
import {
  NIGERIAN_STATES,
  defaultZoneInput,
  formatEtaLabel,
  type SerializedDeliveryZone,
} from '@/lib/delivery'

interface ZoneForm {
  name: string
  states: string[]
  standardFee: string
  expressFee: string
  standardMinDays: string
  standardMaxDays: string
  expressMinDays: string
  expressMaxDays: string
  expressEnabled: boolean
  isActive: boolean
  sortOrder: string
}

function formFromZone(zone: SerializedDeliveryZone): ZoneForm {
  return {
    name: zone.name,
    states: zone.states || [],
    standardFee: String(zone.standardFee),
    expressFee: String(zone.expressFee),
    standardMinDays: String(zone.standardMinDays),
    standardMaxDays: String(zone.standardMaxDays),
    expressMinDays: String(zone.expressMinDays),
    expressMaxDays: String(zone.expressMaxDays),
    expressEnabled: zone.expressEnabled,
    isActive: zone.isActive,
    sortOrder: String(zone.sortOrder),
  }
}

function blankForm(): ZoneForm {
  const base = defaultZoneInput()
  return {
    name: base.name,
    states: base.states,
    standardFee: String(base.standardFee),
    expressFee: String(base.expressFee),
    standardMinDays: String(base.standardMinDays),
    standardMaxDays: String(base.standardMaxDays),
    expressMinDays: String(base.expressMinDays),
    expressMaxDays: String(base.expressMaxDays),
    expressEnabled: base.expressEnabled,
    isActive: base.isActive,
    sortOrder: String(base.sortOrder),
  }
}

const inputClass =
  'w-full rounded-xl border border-gold/30 bg-white px-3.5 py-2.5 text-sm text-black-dark outline-none transition-colors focus:border-gold focus:ring-2 focus:ring-gold/20'

export default function AdminDeliveryPage() {
  const router = useRouter()
  const [zones, setZones] = useState<SerializedDeliveryZone[]>([])
  const [uncovered, setUncovered] = useState<string[]>([])
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)

  const [formOpen, setFormOpen] = useState(false)
  const [editingId, setEditingId] = useState<string | null>(null)
  const [form, setForm] = useState<ZoneForm>(blankForm())
  const [formError, setFormError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [deletingId, setDeletingId] = useState<string | null>(null)

  const fetchZones = useCallback(
    async (isRefresh = false) => {
      if (isRefresh) setRefreshing(true)
      else setLoading(true)
      setError(null)
      try {
        const response = await fetch('/api/admin/delivery-zones', {
          headers: getAdminAuthHeaders(),
          cache: 'no-store',
        })
        if (response.status === 401) {
          router.push('/admin/login')
          return
        }
        const result = await response.json().catch(() => ({}))
        if (!response.ok) throw new Error(result?.error || 'Could not load delivery zones')
        setZones(Array.isArray(result.zones) ? result.zones : [])
        setUncovered(Array.isArray(result.uncoveredStates) ? result.uncoveredStates : [])
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Could not load delivery zones')
      } finally {
        setLoading(false)
        setRefreshing(false)
      }
    },
    [router]
  )

  useEffect(() => {
    void fetchZones()
  }, [fetchZones])

  const coveredCount = useMemo(
    () => NIGERIAN_STATES.length - uncovered.length,
    [uncovered.length]
  )

  const openCreate = () => {
    setEditingId(null)
    setForm(blankForm())
    setFormError(null)
    setFormOpen(true)
  }

  const openEdit = (zone: SerializedDeliveryZone) => {
    setEditingId(zone.id)
    setForm(formFromZone(zone))
    setFormError(null)
    setFormOpen(true)
  }

  const closeForm = () => {
    if (saving) return
    setFormOpen(false)
    setFormError(null)
  }

  const toggleState = (state: string) => {
    setForm((prev) => ({
      ...prev,
      states: prev.states.includes(state)
        ? prev.states.filter((value) => value !== state)
        : [...prev.states, state],
    }))
  }

  const saveZone = async (event: React.FormEvent) => {
    event.preventDefault()
    if (saving) return
    setFormError(null)
    setSaving(true)
    try {
      const response = await fetch(
        editingId ? `/api/admin/delivery-zones/${editingId}` : '/api/admin/delivery-zones',
        {
          method: editingId ? 'PATCH' : 'POST',
          headers: { 'Content-Type': 'application/json', ...getAdminAuthHeaders() },
          body: JSON.stringify(form),
        }
      )
      if (response.status === 401) {
        router.push('/admin/login')
        return
      }
      const result = await response.json().catch(() => ({}))
      if (!response.ok) {
        const details = Array.isArray(result.details) ? ` (${result.details.join('; ')})` : ''
        throw new Error(`${result?.error || 'Could not save the delivery zone'}${details}`)
      }
      setNotice(editingId ? 'Delivery zone updated.' : 'Delivery zone created.')
      setFormOpen(false)
      setEditingId(null)
      await fetchZones(true)
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Could not save the delivery zone')
    } finally {
      setSaving(false)
    }
  }

  const deleteZone = async (zone: SerializedDeliveryZone) => {
    if (
      !window.confirm(
        `Delete the "${zone.name}" delivery zone?\n\nStates assigned only to this zone will have no delivery fee and checkout will be blocked for them until you assign another zone.`
      )
    ) {
      return
    }
    setDeletingId(zone.id)
    setError(null)
    setNotice(null)
    try {
      const response = await fetch(`/api/admin/delivery-zones/${zone.id}`, {
        method: 'DELETE',
        headers: getAdminAuthHeaders(),
      })
      if (response.status === 401) {
        router.push('/admin/login')
        return
      }
      const result = await response.json().catch(() => ({}))
      if (!response.ok) throw new Error(result?.error || 'Could not delete the delivery zone')
      setNotice(`Deleted "${zone.name}".`)
      await fetchZones(true)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not delete the delivery zone')
    } finally {
      setDeletingId(null)
    }
  }

  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-white pb-16 pt-24">
        <div className="text-center">
          <div className="mx-auto mb-4 h-8 w-8 animate-spin rounded-full border-2 border-black border-t-transparent" />
          <p className="text-black/70">Loading delivery zones...</p>
        </div>
      </div>
    )
  }

  return (
    <div className="min-h-screen bg-white px-0 pb-16 pt-8 sm:pt-12">
      <div className="section-shell mx-auto max-w-6xl">
        <div className="mb-7 flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <p className="mb-2 flex items-center gap-2 text-[10px] font-medium uppercase tracking-[0.22em] text-gold-dark">
              <Truck size={12} /> Checkout settings
            </p>
            <h1 className="font-serif text-3xl text-black-dark sm:text-4xl">Delivery Zones &amp; Fees</h1>
            <p className="mt-2 max-w-2xl text-sm leading-relaxed text-black/60">
              Customers are matched to a zone by their delivery state. Each zone sets a standard
              fee, an optional express fee and estimated delivery days. Checkout is blocked for
              states that are not covered by an active zone.
            </p>
          </div>
          <div className="flex flex-shrink-0 items-center gap-2">
            <button
              type="button"
              onClick={() => void fetchZones(true)}
              disabled={refreshing}
              className="inline-flex items-center gap-2 rounded-xl border border-gold/40 px-4 py-2.5 text-xs font-medium text-black-dark transition-colors hover:bg-gold/10 disabled:opacity-50"
            >
              <RefreshCw size={14} className={refreshing ? 'animate-spin' : ''} /> Refresh
            </button>
            <button
              type="button"
              onClick={openCreate}
              className="inline-flex items-center gap-2 rounded-xl bg-black px-4 py-2.5 text-xs font-medium text-white transition-colors hover:bg-gold hover:text-black-dark"
            >
              <Plus size={14} /> Add zone
            </button>
          </div>
        </div>

        {error && (
          <div className="mb-5 flex items-start gap-2.5 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
            <AlertTriangle size={16} className="mt-0.5 flex-shrink-0" />
            <span className="flex-1">{error}</span>
            <button type="button" onClick={() => setError(null)} aria-label="Dismiss error">
              <X size={15} />
            </button>
          </div>
        )}

        {notice && (
          <div className="mb-5 flex items-start gap-2.5 rounded-xl border border-green-200 bg-green-50 px-4 py-3 text-sm text-green-800">
            <Check size={16} className="mt-0.5 flex-shrink-0" />
            <span className="flex-1">{notice}</span>
            <button type="button" onClick={() => setNotice(null)} aria-label="Dismiss message">
              <X size={15} />
            </button>
          </div>
        )}

        {uncovered.length > 0 && (
          <div className="mb-6 rounded-2xl border border-amber-300 bg-amber-50 p-4 sm:p-5">
            <div className="flex items-start gap-3">
              <AlertTriangle size={18} className="mt-0.5 flex-shrink-0 text-amber-700" />
              <div>
                <p className="text-sm font-medium text-amber-900">
                  {uncovered.length} state{uncovered.length === 1 ? ' is' : 's are'} not covered by an
                  active zone
                </p>
                <p className="mt-1 text-xs leading-relaxed text-amber-800">
                  Customers in these states will see a &ldquo;we don&apos;t deliver here yet&rdquo; message
                  and cannot pay until you add them to a zone.
                </p>
                <div className="mt-3 flex flex-wrap gap-1.5">
                  {uncovered.map((state) => (
                    <span
                      key={state}
                      className="rounded-full border border-amber-300 bg-white px-2.5 py-1 text-[11px] font-medium text-amber-900"
                    >
                      {state}
                    </span>
                  ))}
                </div>
              </div>
            </div>
          </div>
        )}

        <div className="mb-5 flex flex-wrap items-center gap-x-5 gap-y-1 text-xs text-black/55">
          <span className="inline-flex items-center gap-1.5">
            <MapPin size={13} className="text-gold-dark" />
            {coveredCount} of {NIGERIAN_STATES.length} states covered
          </span>
          <span>{zones.length} zone{zones.length === 1 ? '' : 's'} configured</span>
          <span>VAT (7.5%) is calculated on items only — never on delivery.</span>
        </div>

        {zones.length === 0 ? (
          <div className="rounded-3xl border border-dashed border-gold/40 bg-gold/5 p-10 text-center">
            <Truck size={28} className="mx-auto mb-3 text-gold-dark" strokeWidth={1.5} />
            <h2 className="mb-2 font-serif text-2xl text-black-dark">No delivery zones yet</h2>
            <p className="mx-auto mb-5 max-w-md text-sm text-black/60">
              Add your first zone and assign the states it serves. Until then, checkout cannot
              calculate a delivery fee.
            </p>
            <button
              type="button"
              onClick={openCreate}
              className="inline-flex items-center gap-2 rounded-xl bg-black px-5 py-3 text-xs font-medium text-white transition-colors hover:bg-gold hover:text-black-dark"
            >
              <Plus size={14} /> Create first zone
            </button>
          </div>
        ) : (
          <div className="grid gap-4 md:grid-cols-2">
            {zones.map((zone) => (
              <article
                key={zone.id}
                className={`rounded-2xl border bg-white p-5 transition-shadow hover:shadow-[0_18px_45px_-32px_rgba(0,0,0,0.4)] ${
                  zone.isActive ? 'border-gold/35' : 'border-black/10 opacity-80'
                }`}
              >
                <div className="mb-4 flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <h2 className="font-serif text-xl text-black-dark">{zone.name}</h2>
                      <span
                        className={`rounded-full px-2 py-0.5 text-[10px] font-medium uppercase tracking-wider ${
                          zone.isActive
                            ? 'bg-green-100 text-green-800'
                            : 'bg-black/8 text-black/55'
                        }`}
                      >
                        {zone.isActive ? 'Active' : 'Inactive'}
                      </span>
                    </div>
                    <p className="mt-1 text-[11px] text-black/50">
                      {zone.states.length} state{zone.states.length === 1 ? '' : 's'} · sort order{' '}
                      {zone.sortOrder}
                    </p>
                  </div>
                  <div className="flex flex-shrink-0 items-center gap-1">
                    <button
                      type="button"
                      onClick={() => openEdit(zone)}
                      className="rounded-lg p-2 text-black/60 transition-colors hover:bg-gold/10 hover:text-black-dark"
                      aria-label={`Edit ${zone.name}`}
                    >
                      <Pencil size={15} />
                    </button>
                    <button
                      type="button"
                      onClick={() => void deleteZone(zone)}
                      disabled={deletingId === zone.id}
                      className="rounded-lg p-2 text-black/45 transition-colors hover:bg-red-50 hover:text-red-700 disabled:opacity-40"
                      aria-label={`Delete ${zone.name}`}
                    >
                      {deletingId === zone.id ? (
                        <span className="block h-4 w-4 animate-spin rounded-full border-2 border-red-700 border-t-transparent" />
                      ) : (
                        <Trash2 size={15} />
                      )}
                    </button>
                  </div>
                </div>

                <div className="mb-4 grid gap-2.5 sm:grid-cols-2">
                  <div className="rounded-xl border border-gold/20 bg-gold/5 p-3">
                    <p className="text-[10px] font-medium uppercase tracking-[0.16em] text-black/50">
                      Standard
                    </p>
                    <p className="mt-1 font-serif text-xl text-black-dark">
                      ₦{zone.standardFee.toLocaleString()}
                    </p>
                    <p className="mt-0.5 text-xs text-black/55">
                      {formatEtaLabel(zone.standardMinDays, zone.standardMaxDays)}
                    </p>
                  </div>
                  <div className="rounded-xl border border-black/10 bg-black/[0.02] p-3">
                    <p className="text-[10px] font-medium uppercase tracking-[0.16em] text-black/50">
                      Express
                    </p>
                    {zone.expressEnabled ? (
                      <>
                        <p className="mt-1 font-serif text-xl text-black-dark">
                          ₦{zone.expressFee.toLocaleString()}
                        </p>
                        <p className="mt-0.5 text-xs text-black/55">
                          {formatEtaLabel(zone.expressMinDays, zone.expressMaxDays)}
                        </p>
                      </>
                    ) : (
                      <p className="mt-2 text-xs text-black/45">Not offered</p>
                    )}
                  </div>
                </div>

                <div className="flex flex-wrap gap-1.5">
                  {zone.states.map((state) => (
                    <span
                      key={state}
                      className="rounded-full border border-gold/25 bg-white px-2.5 py-1 text-[11px] text-black/70"
                    >
                      {state}
                    </span>
                  ))}
                </div>
              </article>
            ))}
          </div>
        )}
      </div>

      {formOpen && (
        <div
          className="fixed inset-0 z-50 flex items-end justify-center bg-black/55 p-0 sm:items-center sm:p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="zone-form-title"
        >
          <form
            onSubmit={saveZone}
            className="flex max-h-[92vh] w-full max-w-2xl flex-col overflow-hidden rounded-t-3xl border border-gold/30 bg-white sm:rounded-3xl"
          >
            <div className="flex items-center justify-between border-b border-gold/20 px-5 py-4 sm:px-6">
              <div>
                <h2 id="zone-form-title" className="font-serif text-2xl text-black-dark">
                  {editingId ? 'Edit delivery zone' : 'New delivery zone'}
                </h2>
                <p className="mt-0.5 text-xs text-black/55">
                  Fees are in Nigerian Naira (₦). Estimated days include the delivery window shown at checkout.
                </p>
              </div>
              <button
                type="button"
                onClick={closeForm}
                disabled={saving}
                className="rounded-lg p-2 text-black/60 hover:bg-black/5 hover:text-black-dark disabled:opacity-40"
                aria-label="Close form"
              >
                <X size={19} />
              </button>
            </div>

            <div className="flex-1 space-y-5 overflow-y-auto px-5 py-5 sm:px-6">
              {formError && (
                <div className="flex items-start gap-2.5 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
                  <AlertTriangle size={16} className="mt-0.5 flex-shrink-0" />
                  <span>{formError}</span>
                </div>
              )}

              <div className="grid gap-4 sm:grid-cols-[minmax(0,1fr)_140px]">
                <label className="block">
                  <span className="mb-1.5 block text-xs font-medium text-black-dark">Zone name</span>
                  <input
                    type="text"
                    value={form.name}
                    onChange={(event) => setForm((prev) => ({ ...prev, name: event.target.value }))}
                    placeholder="e.g. Abuja, Nearby States, Remote Areas"
                    maxLength={80}
                    required
                    className={inputClass}
                  />
                </label>
                <label className="block">
                  <span className="mb-1.5 block text-xs font-medium text-black-dark">Sort order</span>
                  <input
                    type="number"
                    min={0}
                    max={9999}
                    value={form.sortOrder}
                    onChange={(event) => setForm((prev) => ({ ...prev, sortOrder: event.target.value }))}
                    className={inputClass}
                  />
                  <span className="mt-1 block text-[11px] text-black/45">Lower shows first</span>
                </label>
              </div>

              <div>
                <div className="mb-2 flex items-center justify-between gap-3">
                  <span className="text-xs font-medium text-black-dark">
                    States served ({form.states.length})
                  </span>
                  <div className="flex items-center gap-2 text-[11px]">
                    <button
                      type="button"
                      onClick={() => setForm((prev) => ({ ...prev, states: [...NIGERIAN_STATES] }))}
                      className="text-gold-dark underline-offset-2 hover:underline"
                    >
                      Select all
                    </button>
                    <span className="text-black/25">|</span>
                    <button
                      type="button"
                      onClick={() => setForm((prev) => ({ ...prev, states: [] }))}
                      className="text-black/55 underline-offset-2 hover:underline"
                    >
                      Clear
                    </button>
                  </div>
                </div>
                <div className="grid max-h-56 grid-cols-2 gap-1.5 overflow-y-auto rounded-xl border border-gold/25 bg-black/[0.015] p-3 sm:grid-cols-3">
                  {NIGERIAN_STATES.map((state) => {
                    const checked = form.states.includes(state)
                    return (
                      <label
                        key={state}
                        className={`flex cursor-pointer items-center gap-2 rounded-lg px-2 py-1.5 text-xs transition-colors ${
                          checked ? 'bg-gold/15 text-black-dark' : 'text-black/65 hover:bg-black/[0.04]'
                        }`}
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => toggleState(state)}
                          className="h-3.5 w-3.5 accent-[#b8860b]"
                        />
                        <span className="truncate">{state}</span>
                      </label>
                    )
                  })}
                </div>
                <p className="mt-1.5 text-[11px] text-black/45">
                  An active state can belong to only one active zone. To move a state, remove it from its current zone first.
                </p>
              </div>

              <div className="grid gap-4 sm:grid-cols-2">
                <div className="rounded-2xl border border-gold/25 bg-gold/5 p-4">
                  <h3 className="mb-3 text-xs font-medium uppercase tracking-[0.16em] text-black/65">
                    Standard delivery
                  </h3>
                  <div className="grid grid-cols-2 gap-3">
                    <label className="block">
                      <span className="mb-1 block text-[11px] text-black/60">Fee (₦)</span>
                      <input
                        type="number"
                        min={0}
                        step="0.01"
                        value={form.standardFee}
                        onChange={(event) =>
                          setForm((prev) => ({ ...prev, standardFee: event.target.value }))
                        }
                        className={inputClass}
                      />
                    </label>
                    <div className="grid grid-cols-2 gap-2">
                      <label className="block">
                        <span className="mb-1 block text-[11px] text-black/60">Min days</span>
                        <input
                          type="number"
                          min={0}
                          max={90}
                          step={1}
                          value={form.standardMinDays}
                          onChange={(event) =>
                            setForm((prev) => ({ ...prev, standardMinDays: event.target.value }))
                          }
                          className={inputClass}
                        />
                      </label>
                      <label className="block">
                        <span className="mb-1 block text-[11px] text-black/60">Max days</span>
                        <input
                          type="number"
                          min={0}
                          max={90}
                          step={1}
                          value={form.standardMaxDays}
                          onChange={(event) =>
                            setForm((prev) => ({ ...prev, standardMaxDays: event.target.value }))
                          }
                          className={inputClass}
                        />
                      </label>
                    </div>
                  </div>
                  <p className="mt-2 text-[11px] text-black/50">
                    ETA shown: {formatEtaLabel(form.standardMinDays, form.standardMaxDays)}
                  </p>
                </div>

                <div className="rounded-2xl border border-black/10 bg-black/[0.02] p-4">
                  <div className="mb-3 flex items-center justify-between gap-3">
                    <h3 className="text-xs font-medium uppercase tracking-[0.16em] text-black/65">
                      Express delivery
                    </h3>
                    <label className="inline-flex cursor-pointer items-center gap-2 text-[11px] text-black/65">
                      <input
                        type="checkbox"
                        checked={form.expressEnabled}
                        onChange={(event) =>
                          setForm((prev) => ({ ...prev, expressEnabled: event.target.checked }))
                        }
                        className="h-3.5 w-3.5 accent-[#b8860b]"
                      />
                      Offered
                    </label>
                  </div>
                  <div className={form.expressEnabled ? '' : 'pointer-events-none opacity-45'}>
                    <div className="grid grid-cols-2 gap-3">
                      <label className="block">
                        <span className="mb-1 block text-[11px] text-black/60">Fee (₦)</span>
                        <input
                          type="number"
                          min={0}
                          step="0.01"
                          value={form.expressFee}
                          onChange={(event) =>
                            setForm((prev) => ({ ...prev, expressFee: event.target.value }))
                          }
                          className={inputClass}
                        />
                      </label>
                      <div className="grid grid-cols-2 gap-2">
                        <label className="block">
                          <span className="mb-1 block text-[11px] text-black/60">Min days</span>
                          <input
                            type="number"
                            min={0}
                            max={90}
                            step={1}
                            value={form.expressMinDays}
                            onChange={(event) =>
                              setForm((prev) => ({ ...prev, expressMinDays: event.target.value }))
                            }
                            className={inputClass}
                          />
                        </label>
                        <label className="block">
                          <span className="mb-1 block text-[11px] text-black/60">Max days</span>
                          <input
                            type="number"
                            min={0}
                            max={90}
                            step={1}
                            value={form.expressMaxDays}
                            onChange={(event) =>
                              setForm((prev) => ({ ...prev, expressMaxDays: event.target.value }))
                            }
                            className={inputClass}
                          />
                        </label>
                      </div>
                    </div>
                    <p className="mt-2 text-[11px] text-black/50">
                      ETA shown: {formatEtaLabel(form.expressMinDays, form.expressMaxDays)}
                    </p>
                  </div>
                </div>
              </div>

              <label className="flex cursor-pointer items-start gap-3 rounded-xl border border-gold/25 bg-gold/5 p-4">
                <input
                  type="checkbox"
                  checked={form.isActive}
                  onChange={(event) => setForm((prev) => ({ ...prev, isActive: event.target.checked }))}
                  className="mt-0.5 h-4 w-4 accent-[#b8860b]"
                />
                <span>
                  <span className="block text-sm font-medium text-black-dark">Active zone</span>
                  <span className="mt-0.5 block text-xs leading-relaxed text-black/55">
                    Inactive zones are ignored at checkout. Customers in their states will be blocked from paying unless another active zone covers them.
                  </span>
                </span>
              </label>
            </div>

            <div className="flex items-center justify-end gap-3 border-t border-gold/20 bg-white px-5 py-4 sm:px-6">
              <button
                type="button"
                onClick={closeForm}
                disabled={saving}
                className="rounded-xl border border-black/15 px-5 py-2.5 text-xs font-medium text-black-dark transition-colors hover:border-black/35 disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={saving}
                className="inline-flex items-center gap-2 rounded-xl bg-black px-5 py-2.5 text-xs font-medium text-white transition-colors hover:bg-gold hover:text-black-dark disabled:opacity-50"
              >
                {saving && <span className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-current border-t-transparent" />}
                {saving ? 'Saving…' : editingId ? 'Save changes' : 'Create zone'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  )
}
