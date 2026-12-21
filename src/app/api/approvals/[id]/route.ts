import { NextRequest, NextResponse } from 'next/server'
import { resolveApproval } from '@/lib/runner'

export const runtime = 'nodejs'
export const maxDuration = 60

/**
 * Aprueba o rechaza una acción pendiente y continúa la ejecución.
 *
 * La decisión llega desde fuera del proceso del agente, posiblemente mucho
 * después: todo el estado está en la base, así que reanudar no necesita que
 * nada haya quedado vivo en memoria.
 */
export async function POST(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params

  let body: { decision?: string }
  try {
    body = await req.json()
  } catch {
    return NextResponse.json({ error: 'el cuerpo debe ser JSON' }, { status: 400 })
  }

  const decision = body.decision
  if (decision !== 'approved' && decision !== 'rejected') {
    return NextResponse.json(
      { error: 'decision debe ser "approved" o "rejected"' },
      { status: 400 }
    )
  }

  try {
    const run = await resolveApproval(id, decision)
    return NextResponse.json({ run_id: run.id, status: run.status, output: run.final_output })
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : String(err) },
      { status: 409 }
    )
  }
}
