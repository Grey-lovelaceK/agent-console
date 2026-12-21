import { NextRequest, NextResponse } from 'next/server'
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { query } from '@/lib/db'

export const runtime = 'nodejs'
export const maxDuration = 60

/**
 * Aplica db/schema.sql desde el propio servidor.
 *
 * Existe porque las variables que inyecta la integración de Neon están marcadas
 * como sensibles y no se pueden descargar: la cadena de conexión solo existe
 * dentro del runtime. En vez de sacarla de ahí (y multiplicar las copias de una
 * credencial), la migración se corre donde la credencial ya vive.
 *
 * Protegida por MIGRATE_SECRET. Sin esa variable la ruta no existe: en un repo
 * público, un endpoint que toca el esquema no puede quedar abierto ni un
 * minuto por descuido.
 */
export async function POST(req: NextRequest) {
  const secret = process.env.MIGRATE_SECRET
  if (!secret) {
    return NextResponse.json({ error: 'no encontrado' }, { status: 404 })
  }
  if (req.headers.get('authorization') !== `Bearer ${secret}`) {
    return NextResponse.json({ error: 'no autorizado' }, { status: 401 })
  }

  const file = path.join(process.cwd(), 'db', 'schema.sql')
  let sql: string
  try {
    sql = await readFile(file, 'utf8')
  } catch (err) {
    return NextResponse.json(
      { error: `no se pudo leer db/schema.sql: ${err instanceof Error ? err.message : err}` },
      { status: 500 }
    )
  }

  // CREATE TYPE no admite IF NOT EXISTS; se envuelve para que correr la
  // migración dos veces no falle.
  const guarded = sql.replace(
    /CREATE TYPE (\w+) AS ENUM \(([^)]+)\);/g,
    (_m, name, values) =>
      `DO $$ BEGIN CREATE TYPE ${name} AS ENUM (${values}); EXCEPTION WHEN duplicate_object THEN NULL; END $$;`
  )

  try {
    await query(guarded)
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : String(err) },
      { status: 500 }
    )
  }

  const tables = await query<{ table_name: string }>(
    `SELECT table_name FROM information_schema.tables
      WHERE table_schema = 'public' ORDER BY table_name`
  )
  return NextResponse.json({ ok: true, tables: tables.map((t) => t.table_name) })
}
