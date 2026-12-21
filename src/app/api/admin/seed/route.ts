import { NextResponse } from 'next/server'
import { seed } from '@/lib/seed'

export const runtime = 'nodejs'
export const maxDuration = 60

/** Siembra catálogo, agentes y casos de evaluación. Idempotente. */
export async function POST() {
  try {
    return NextResponse.json(await seed())
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : String(err) },
      { status: 500 }
    )
  }
}
