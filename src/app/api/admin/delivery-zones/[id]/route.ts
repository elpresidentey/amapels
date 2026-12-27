import { NextRequest, NextResponse } from 'next/server'
import { requireAdmin } from '@/lib/admin-guard'
import {
  deleteDeliveryZone,
  getDeliveryZone,
  getDeliveryZones,
  updateDeliveryZone,
} from '@/lib/supabase'
import {
  findActiveStateConflicts,
  parseDeliveryZoneInput,
  rowToZoneInput,
  serializeDeliveryZone,
  uncoveredStates,
} from '@/lib/delivery'

export const dynamic = 'force-dynamic'

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

function badId() {
  return NextResponse.json({ error: 'Delivery zone not found' }, { status: 404 })
}

/** GET /api/admin/delivery-zones/[id] */
export async function GET(
  request: NextRequest,
  { params }: { params: { id: string } }
) {
  const authError = requireAdmin(request)
  if (authError) return authError
  if (!UUID_PATTERN.test(params.id)) return badId()

  try {
    const zone = await getDeliveryZone(params.id)
    if (!zone) return badId()
    return NextResponse.json({ zone: serializeDeliveryZone(zone) })
  } catch (error) {
    console.error('Delivery zone fetch error:', error)
    return NextResponse.json({ error: 'Failed to load delivery zone' }, { status: 500 })
  }
}

async function updateZone(request: NextRequest, id: string) {
  const authError = requireAdmin(request)
  if (authError) return authError
  if (!UUID_PATTERN.test(id)) return badId()

  let body: unknown
  try {
    body = await request.json()
  } catch {
    return NextResponse.json({ error: 'Invalid JSON in request body' }, { status: 400 })
  }

  try {
    const existing = await getDeliveryZone(id)
    if (!existing) return badId()

    const parsed = parseDeliveryZoneInput(body, rowToZoneInput(existing))
    if (!parsed.ok) {
      return NextResponse.json(
        { error: parsed.errors[0], details: parsed.errors, code: 'INVALID_ZONE' },
        { status: 400 }
      )
    }

    const zones = await getDeliveryZones()
    const conflicts = findActiveStateConflicts(zones, {
      id,
      states: parsed.value.states,
      isActive: parsed.value.isActive,
    })
    if (conflicts.length > 0) {
      return NextResponse.json(
        {
          error: `${conflicts[0].state} is already covered by "${conflicts[0].zoneName}". Remove it there first.`,
          code: 'STATE_CONFLICT',
          conflicts,
        },
        { status: 409 }
      )
    }

    const updated = await updateDeliveryZone(id, parsed.value)
    if (!updated) return badId()

    const after = await getDeliveryZones()
    return NextResponse.json({
      success: true,
      zone: serializeDeliveryZone(updated),
      uncoveredStates: uncoveredStates(after),
    })
  } catch (error) {
    console.error('Delivery zone update error:', error)
    return NextResponse.json({ error: 'Failed to update delivery zone' }, { status: 500 })
  }
}

/** PATCH/PUT /api/admin/delivery-zones/[id] — partial or full update. */
export async function PATCH(
  request: NextRequest,
  { params }: { params: { id: string } }
) {
  return updateZone(request, params.id)
}

export async function PUT(
  request: NextRequest,
  { params }: { params: { id: string } }
) {
  return updateZone(request, params.id)
}

/** DELETE /api/admin/delivery-zones/[id] */
export async function DELETE(
  request: NextRequest,
  { params }: { params: { id: string } }
) {
  const authError = requireAdmin(request)
  if (authError) return authError
  if (!UUID_PATTERN.test(params.id)) return badId()

  try {
    const existing = await getDeliveryZone(params.id)
    if (!existing) return badId()

    await deleteDeliveryZone(params.id)
    const after = await getDeliveryZones()
    return NextResponse.json({
      success: true,
      uncoveredStates: uncoveredStates(after),
    })
  } catch (error) {
    console.error('Delivery zone delete error:', error)
    return NextResponse.json({ error: 'Failed to delete delivery zone' }, { status: 500 })
  }
}
