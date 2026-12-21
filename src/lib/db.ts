import { Pool, neonConfig } from '@neondatabase/serverless'
import ws from 'ws'

// El driver de Neon usa WebSockets para las conexiones con sesión (las que
// necesitan transacciones y FOR UPDATE SKIP LOCKED). En Node hay que darle la
// implementación; en el edge runtime el global ya existe.
if (typeof WebSocket === 'undefined') {
  neonConfig.webSocketConstructor = ws
}

declare global {
  // eslint-disable-next-line no-var
  var __agentConsolePool: Pool | undefined
}

function createPool(): Pool {
  const connectionString = process.env.DATABASE_URL
  if (!connectionString) {
    throw new Error('Falta DATABASE_URL. Copia .env.example a .env.local y pon la cadena de Neon.')
  }
  return new Pool({ connectionString, max: 3 })
}

/**
 * El pool se crea en el PRIMER USO, no al importar el módulo.
 *
 * Importa: durante `next build` las rutas se evalúan para recolectar su
 * configuración, y si el pool naciera en el import, un build sin DATABASE_URL
 * (CI, un clone recién hecho) fallaría aunque nadie vaya a consultar nada.
 * Además, en dev Next recarga el módulo en cada cambio; sin el global se abre
 * un pool nuevo por recarga hasta agotar las conexiones de Neon.
 */
export function getPool(): Pool {
  if (!global.__agentConsolePool) {
    global.__agentConsolePool = createPool()
  }
  return global.__agentConsolePool
}

export async function query<T = Record<string, unknown>>(
  text: string,
  params: unknown[] = []
): Promise<T[]> {
  const result = await getPool().query(text, params)
  return result.rows as T[]
}

/** Corre fn dentro de una transacción; hace rollback ante cualquier excepción. */
export async function transaction<T>(
  fn: (client: import('@neondatabase/serverless').PoolClient) => Promise<T>
): Promise<T> {
  const client = await getPool().connect()
  try {
    await client.query('BEGIN')
    const out = await fn(client)
    await client.query('COMMIT')
    return out
  } catch (err) {
    await client.query('ROLLBACK')
    throw err
  } finally {
    client.release()
  }
}
