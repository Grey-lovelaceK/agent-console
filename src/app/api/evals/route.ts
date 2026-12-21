import { NextRequest, NextResponse } from 'next/server'
import { runSuite } from '@/lib/evals'
import { query } from '@/lib/db'

export const runtime = 'nodejs'
export const maxDuration = 300

/** Corre la suite de evaluación de un agente. */
export async function POST(req: NextRequest) {
  const slug = req.nextUrl.searchParams.get('agent')
  if (!slug) return NextResponse.json({ error: 'falta ?agent=' }, { status: 400 })

  try {
    return NextResponse.json(await runSuite(slug))
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : String(err) },
      { status: 500 }
    )
  }
}

/** Último resultado de cada caso. */
export async function GET() {
  const rows = await query(
    `SELECT DISTINCT ON (c.id)
            c.id, c.name, c.input, c.assertions, a.slug AS agent_slug,
            r.passed, r.detail, r.run_id, r.created_at
       FROM eval_cases c
       JOIN agents a ON a.id = c.agent_id
       LEFT JOIN eval_results r ON r.case_id = c.id
      ORDER BY c.id, r.created_at DESC NULLS LAST`
  )
  return NextResponse.json({ cases: rows }, { headers: { 'cache-control': 'no-store' } })
}
