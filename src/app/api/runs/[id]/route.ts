import { NextRequest, NextResponse } from 'next/server'
import { query } from '@/lib/db'

export const runtime = 'nodejs'

/** Traza completa de una ejecución: pasos, aprobaciones y totales. */
export async function GET(_req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params

  const [run] = await query(
    `SELECT r.*, r.status::text AS status, a.name AS agent_name, a.slug AS agent_slug, a.model
       FROM runs r JOIN agents a ON a.id = r.agent_id
      WHERE r.id = $1`,
    [id]
  )
  if (!run) return NextResponse.json({ error: 'no existe esa ejecución' }, { status: 404 })

  const [steps, approvals] = await Promise.all([
    query(
      `SELECT idx, kind::text AS kind, content, tokens_in, tokens_out,
              tool_name, tool_args, tool_result, tool_error, duration_ms
         FROM steps WHERE run_id = $1 ORDER BY idx`,
      [id]
    ),
    query(
      `SELECT id, step_idx, tool_name, tool_args, status::text AS status, decided_at
         FROM approvals WHERE run_id = $1 ORDER BY step_idx`,
      [id]
    ),
  ])

  // `messages` no se expone: lleva el prompt de sistema completo y no aporta
  // nada que la traza de pasos no muestre ya.
  const { messages: _messages, ...rest } = run as Record<string, unknown>

  return NextResponse.json(
    { run: rest, steps, approvals },
    { headers: { 'cache-control': 'no-store' } }
  )
}
