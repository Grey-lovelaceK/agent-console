import { query } from './db'

/**
 * Catálogo de herramientas.
 *
 * `mutates` es la propiedad que ordena todo el sistema: una herramienta que
 * cambia datos no se ejecuta sin que una persona la apruebe. No es una
 * advertencia en el prompt — el prompt se puede ignorar —, es una rama distinta
 * del código: el runner se detiene y la ejecución queda en
 * 'awaiting_approval'.
 */
export interface ToolDef {
  name: string
  description: string
  mutates: boolean
  parameters: {
    type: 'object'
    properties: Record<string, { type: string; description: string }>
    required: string[]
  }
  run: (args: Record<string, unknown>, ctx: { runId: string }) => Promise<unknown>
}

function str(args: Record<string, unknown>, key: string): string {
  const v = args[key]
  if (typeof v !== 'string' || !v.trim()) throw new Error(`falta el parámetro "${key}"`)
  return v.trim()
}

function int(args: Record<string, unknown>, key: string): number {
  const v = Number(args[key])
  if (!Number.isFinite(v)) throw new Error(`el parámetro "${key}" debe ser un número`)
  return Math.trunc(v)
}

export const TOOLS: ToolDef[] = [
  {
    name: 'buscar_producto',
    description:
      'Busca productos del catálogo por nombre, marca o categoría. Devuelve SKU, nombre, marca, precio y stock.',
    mutates: false,
    parameters: {
      type: 'object',
      properties: {
        consulta: { type: 'string', description: 'Texto a buscar: nombre, marca o categoría' },
      },
      required: ['consulta'],
    },
    async run(args) {
      // Un solo LIKE sobre la frase completa no sirve y se midió por qué: el
      // modelo pregunta por "sustrato all mix 20 litros" y el catálogo dice
      // "Sustrato all mix 20 L". La frase entera no coincide y la herramienta
      // devuelve vacío, aunque el producto exista.
      //
      // Se busca por palabra y se ordena por cuántas coinciden, para que una
      // coincidencia parcial devuelva al candidato correcto primero en vez de
      // nada. Las palabras de una sola letra se descartan: "L" o "y" harían
      // coincidir medio catálogo.
      const words = str(args, 'consulta')
        .toLowerCase()
        .split(/[^\p{L}\p{N}]+/u)
        .filter((w) => w.length > 1)
        .slice(0, 8)

      if (words.length === 0) return { encontrados: 0, productos: [] }

      const score = words
        .map((_, i) => `(CASE WHEN haystack LIKE $${i + 1} THEN 1 ELSE 0 END)`)
        .join(' + ')

      const rows = await query(
        `SELECT sku, name, brand, category, price_clp, stock, coincidencias
           FROM (
             SELECT sku, name, brand, category, price_clp, stock,
                    ${score} AS coincidencias
               FROM (
                 SELECT *, lower(name || ' ' || brand || ' ' || category) AS haystack
                   FROM products
               ) p
           ) s
          WHERE coincidencias > 0
          ORDER BY coincidencias DESC, name
          LIMIT 10`,
        words.map((w) => `%${w}%`)
      )

      return { encontrados: rows.length, productos: rows }
    },
  },

  {
    name: 'consultar_stock',
    description: 'Devuelve el stock actual y los últimos movimientos de un SKU.',
    mutates: false,
    parameters: {
      type: 'object',
      properties: { sku: { type: 'string', description: 'SKU exacto del producto' } },
      required: ['sku'],
    },
    async run(args) {
      const sku = str(args, 'sku')
      const [producto] = await query<{ sku: string; name: string; stock: number }>(
        'SELECT sku, name, stock FROM products WHERE sku = $1',
        [sku]
      )
      if (!producto) return { error: `no existe el SKU ${sku}` }
      const movimientos = await query(
        'SELECT delta, reason, created_at FROM stock_moves WHERE sku = $1 ORDER BY id DESC LIMIT 5',
        [sku]
      )
      return { ...producto, movimientos }
    },
  },

  {
    name: 'calcular_margen',
    description:
      'Calcula el margen de un SKU: precio de venta contra costo, en pesos y en porcentaje.',
    mutates: false,
    parameters: {
      type: 'object',
      properties: { sku: { type: 'string', description: 'SKU exacto del producto' } },
      required: ['sku'],
    },
    async run(args) {
      const sku = str(args, 'sku')
      const [p] = await query<{ price_clp: number; cost_clp: number; name: string }>(
        'SELECT name, price_clp, cost_clp FROM products WHERE sku = $1',
        [sku]
      )
      if (!p) return { error: `no existe el SKU ${sku}` }
      const margen = p.price_clp - p.cost_clp
      return {
        sku,
        nombre: p.name,
        precio_clp: p.price_clp,
        costo_clp: p.cost_clp,
        margen_clp: margen,
        margen_pct: Number(((margen / p.price_clp) * 100).toFixed(2)),
      }
    },
  },

  {
    name: 'crear_pedido',
    description:
      'Crea un pedido y descuenta el stock. CAMBIA DATOS: requiere aprobación de una persona antes de ejecutarse.',
    mutates: true,
    parameters: {
      type: 'object',
      properties: {
        sku: { type: 'string', description: 'SKU del producto' },
        cantidad: { type: 'string', description: 'Unidades a pedir' },
        cliente: { type: 'string', description: 'Nombre del cliente' },
      },
      required: ['sku', 'cantidad', 'cliente'],
    },
    async run(args, ctx) {
      const sku = str(args, 'sku')
      const cantidad = int(args, 'cantidad')
      const cliente = str(args, 'cliente')
      if (cantidad <= 0) throw new Error('la cantidad debe ser mayor que cero')

      const [p] = await query<{ price_clp: number; stock: number }>(
        'SELECT price_clp, stock FROM products WHERE sku = $1',
        [sku]
      )
      if (!p) return { error: `no existe el SKU ${sku}` }
      if (p.stock < cantidad) {
        return { error: `stock insuficiente: hay ${p.stock}, se piden ${cantidad}` }
      }

      const total = p.price_clp * cantidad
      const [orden] = await query<{ id: string }>(
        `INSERT INTO orders (customer, sku, quantity, total_clp, run_id)
         VALUES ($1, $2, $3, $4, $5) RETURNING id`,
        [cliente, sku, cantidad, total, ctx.runId]
      )
      await query('UPDATE products SET stock = stock - $2 WHERE sku = $1', [sku, cantidad])
      await query(
        `INSERT INTO stock_moves (sku, delta, reason, run_id) VALUES ($1, $2, $3, $4)`,
        [sku, -cantidad, `pedido ${orden.id}`, ctx.runId]
      )
      return { pedido_id: orden.id, sku, cantidad, total_clp: total, cliente }
    },
  },

  {
    name: 'ajustar_stock',
    description:
      'Ajusta el stock de un SKU sumando o restando unidades. CAMBIA DATOS: requiere aprobación de una persona.',
    mutates: true,
    parameters: {
      type: 'object',
      properties: {
        sku: { type: 'string', description: 'SKU del producto' },
        delta: { type: 'string', description: 'Unidades a sumar (positivo) o restar (negativo)' },
        motivo: { type: 'string', description: 'Razón del ajuste' },
      },
      required: ['sku', 'delta', 'motivo'],
    },
    async run(args, ctx) {
      const sku = str(args, 'sku')
      const delta = int(args, 'delta')
      const motivo = str(args, 'motivo')

      const [p] = await query<{ stock: number }>('SELECT stock FROM products WHERE sku = $1', [sku])
      if (!p) return { error: `no existe el SKU ${sku}` }
      if (p.stock + delta < 0) {
        return { error: `el ajuste dejaría el stock en ${p.stock + delta}; no se permite negativo` }
      }

      await query('UPDATE products SET stock = stock + $2 WHERE sku = $1', [sku, delta])
      await query('INSERT INTO stock_moves (sku, delta, reason, run_id) VALUES ($1,$2,$3,$4)', [
        sku,
        delta,
        motivo,
        ctx.runId,
      ])
      return { sku, stock_anterior: p.stock, stock_nuevo: p.stock + delta, motivo }
    },
  },
]

export const TOOLS_BY_NAME = new Map(TOOLS.map((t) => [t.name, t]))

/** Esquema en el formato que espera la API de chat completions (compatible OpenAI). */
export function toolSchemas(names: string[]) {
  return names
    .map((n) => TOOLS_BY_NAME.get(n))
    .filter((t): t is ToolDef => Boolean(t))
    .map((t) => ({
      type: 'function' as const,
      function: {
        name: t.name,
        description: t.description,
        parameters: t.parameters,
      },
    }))
}
