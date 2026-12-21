import { NextRequest, NextResponse } from 'next/server'
import { startRun } from '@/lib/runner'
import { query } from '@/lib/db'

export const runtime = 'nodejs'
export const maxDuration = 60

/** Lanza una ejecución. Devuelve el estado final o 'awaiting_approval'. */
export async function POST(req: NextRequest) {
  let body: { agent?: string; input?: string }
  try {
    body = await req.json()
  } catch {
    return NextResponse.json({ error: 'el cuerpo debe ser JSON' }, { status: 400 })
  }

  const agent = body.agent?.trim()
  const input = body.input?.trim()
  if (!agent || !input) {
    return NextResponse.json({ error: 'faltan "agent" o "input"' }, { status: 400 })
  }
  if (input.length > 2000) {
    return NextResponse.json({ error: 'la instrucción supera los 2000 caracteres' }, { status: 413 })
  }

  try {
    const run = await startRun(agent, input)
    return NextResponse.json({ run_id: run.id, status: run.status, output: run.final_output })
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : String(err) },
      { status: 500 }
    )
  }
}

/** Últimas ejecuciones, para el panel. */
export async function GET() {
  const runs = await query(
    `SELECT r.id, r.input, r.status::text AS status, r.final_output, r.steps_count,
            r.tokens_in, r.tokens_out, r.cost_usd, r.duration_ms, r.started_at,
            a.name AS agent_name, a.slug AS agent_slug
       FROM runs r JOIN agents a ON a.id = r.agent_id
      ORDER BY r.started_at DESC LIMIT 25`
  )
  return NextResponse.json({ runs }, { headers: { 'cache-control': 'no-store' } })
}
