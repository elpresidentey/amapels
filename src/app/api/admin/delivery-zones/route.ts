import { NextRequest, NextResponse } from 'next/server'
import { requireAdmin } from '@/lib/admin-guard'
import {
  createDeliveryZone,
  getDeliveryZones,
} from '@/lib/supabase'
import {
  findActiveStateConflicts,
  parseDeliveryZoneInput,
  serializeDeliveryZone,
  uncoveredStates,
} from '@/lib/delivery'

export const dynamic = 'force-dynamic'

/** GET /api/admin/delivery-zones — all zones + states not covered by any active zone. */
export async function GET(request: NextRequest) {
  const authError = requireAdmin(request)
  if (authError) return authError

  try {
    const zones = await getDeliveryZones()
    return NextResponse.json({
      zones: zones.map(serializeDeliveryZone),
      uncoveredStates: uncoveredStates(zones),
    })
  } catch (error) {
    console.error('Delivery zones fetch error:', error)
    return NextResponse.json({ error: 'Failed to load delivery zones' }, { status: 500 })
  }
}

/** POST /api/admin/delivery-zones — create a zone. */
export async function POST(request: NextRequest) {
  const authError = requireAdmin(request)
  if (authError) return authError

  let body: unknown
  try {
    body = await request.json()
  } catch {
    return NextResponse.json({ error: 'Invalid JSON in request body' }, { status: 400 })
  }

  const parsed = parseDeliveryZoneInput(body)
  if (!parsed.ok) {
    return NextResponse.json(
      { error: parsed.errors[0], details: parsed.errors, code: 'INVALID_ZONE' },
      { status: 400 }
    )
  }

  try {
    const zones = await getDeliveryZones()
    const conflicts = findActiveStateConflicts(zones, {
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

    const created = await createDeliveryZone(parsed.value)
    const after = await getDeliveryZones()
    return NextResponse.json(
      {
        success: true,
        zone: serializeDeliveryZone(created),
        uncoveredStates: uncoveredStates(after),
      },
      { status: 201 }
    )
  } catch (error) {
    console.error('Delivery zone create error:', error)
    return NextResponse.json({ error: 'Failed to create delivery zone' }, { status: 500 })
  }
}
