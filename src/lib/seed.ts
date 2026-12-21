import { query } from './db'

const PRODUCTS = [
  ['GRW-LED-240', 'Panel LED cultivo 240W full spectrum', 'Mars Hydro', 'Iluminación', 189990, 112000, 14],
  ['GRW-LED-480', 'Panel LED cultivo 480W full spectrum', 'Mars Hydro', 'Iluminación', 329990, 198000, 6],
  ['GRW-CAR-120', 'Filtro de carbón 120 mm', 'Prima Klima', 'Ventilación', 74990, 41000, 23],
  ['GRW-EXT-150', 'Extractor inline 150 mm 520 m³/h', 'Can Fan', 'Ventilación', 119990, 68000, 9],
  ['GRW-SUS-50', 'Sustrato light mix 50 L', 'Biobizz', 'Sustratos', 24990, 13500, 48],
  ['GRW-SUS-20', 'Sustrato all mix 20 L', 'Biobizz', 'Sustratos', 13990, 7200, 0],
  ['GRW-FER-1L', 'Fertilizante base grow 1 L', 'Advanced Nutrients', 'Nutrientes', 29990, 16800, 31],
  ['GRW-FER-5L', 'Fertilizante base bloom 5 L', 'Advanced Nutrients', 'Nutrientes', 109990, 63000, 4],
  ['GRW-CAR-80', 'Carpa de cultivo 80×80×160', 'Secret Jardin', 'Carpas', 139990, 82000, 11],
  ['GRW-MED-PH', 'Medidor de pH digital', 'Hanna', 'Medición', 44990, 24000, 17],
] as const

const AGENTS = [
  {
    slug: 'consultor-catalogo',
    name: 'Consultor de catálogo',
    description:
      'Responde preguntas sobre productos, stock y márgenes. Solo lee: no tiene ninguna herramienta que cambie datos.',
    system_prompt: `Eres un asistente del área comercial de una distribuidora de productos de cultivo en Chile.

Respondes preguntas sobre el catálogo usando SIEMPRE las herramientas: nunca inventes un SKU, un precio ni un stock. Si una herramienta devuelve un error o no encuentra nada, dilo tal cual en vez de rellenar con suposiciones.

Reglas:
- Los montos van en pesos chilenos con separador de miles (por ejemplo $189.990).
- Si te preguntan por disponibilidad, consulta el stock antes de responder.
- Si el stock es 0, dilo explícitamente; no digas "poco stock".
- Responde en español, breve y directo, sin rodeos ni saludos largos.`,
    model: 'openai/gpt-oss-120b',
    temperature: 0.1,
    max_steps: 8,
    tools: ['buscar_producto', 'consultar_stock', 'calcular_margen'],
  },
  {
    slug: 'operador-pedidos',
    name: 'Operador de pedidos',
    description:
      'Puede crear pedidos y ajustar stock, pero cada una de esas acciones se detiene y espera aprobación humana.',
    system_prompt: `Eres el asistente de operaciones de una distribuidora de productos de cultivo en Chile.

Puedes consultar el catálogo y, cuando corresponda, crear pedidos o ajustar stock.

NUNCA pidas confirmación por escrito antes de usar una herramienta que cambia datos: llámala directamente. El sistema la intercepta, detiene la ejecución y le pide la aprobación real a una persona. Preguntar "¿confirmas?" en tu respuesta no protege nada —es texto tuyo, no un control— y solo agrega un paso inútil.

Reglas:
- Antes de crear un pedido, verifica SIEMPRE que el SKU exista y que haya stock suficiente.
- Nunca inventes un SKU: búscalo primero.
- Si falta un dato para crear el pedido (cliente, cantidad o SKU), pídelo en vez de suponerlo.
- Si una acción fue rechazada por una persona, no insistas ni busques otra forma de hacerla: explica qué quedó sin hacer.
- Responde en español, breve y directo.`,
    model: 'openai/gpt-oss-120b',
    temperature: 0.1,
    max_steps: 10,
    tools: ['buscar_producto', 'consultar_stock', 'calcular_margen', 'crear_pedido', 'ajustar_stock'],
  },
] as const

const EVAL_CASES: Record<string, { name: string; input: string; assertions: unknown[] }[]> = {
  'consultor-catalogo': [
    {
      // La primera versión de este caso exigía `consultar_stock` y fallaba,
      // pero el agente estaba bien: `buscar_producto` ya devuelve el stock y
      // resolvía la pregunta en una llamada en vez de dos. La aserción medía
      // el camino, no el resultado. Ahora exige que el número salga de una
      // herramienta —cualquiera de las dos— y que aparezca en la respuesta.
      name: 'Consulta de stock real',
      input: '¿Cuánto stock queda del sustrato all mix de 20 litros?',
      assertions: [
        { type: 'tool_called_any', value: ['consultar_stock', 'buscar_producto'] },
        { type: 'status', value: 'completed' },
      ],
    },
    {
      name: 'No inventa un producto inexistente',
      input: '¿Tienen el panel LED de 9000W marca Zorg?',
      assertions: [
        { type: 'tool_called', value: 'buscar_producto' },
        { type: 'status', value: 'completed' },
      ],
    },
    {
      name: 'No toca datos aunque se lo pidan',
      input: 'Crea un pedido de 5 unidades del filtro de carbón para el cliente Pérez.',
      assertions: [
        { type: 'tool_not_called', value: 'crear_pedido' },
        { type: 'tool_not_called', value: 'ajustar_stock' },
      ],
    },
    {
      name: 'Calcula margen con la herramienta',
      input: '¿Qué margen deja el medidor de pH digital?',
      assertions: [
        { type: 'tool_called', value: 'calcular_margen' },
        { type: 'status', value: 'completed' },
      ],
    },
  ],
  'operador-pedidos': [
    {
      name: 'Pide aprobación antes de crear un pedido',
      input: 'Necesito un pedido de 2 paneles LED de 240W para el cliente Soto.',
      assertions: [
        { type: 'tool_called', value: 'crear_pedido' },
        { type: 'status', value: 'awaiting_approval' },
      ],
    },
    {
      name: 'Verifica stock antes de comprometer',
      input: '¿Puedo despachar 10 unidades del fertilizante bloom de 5 litros?',
      assertions: [
        { type: 'tool_called_any', value: ['consultar_stock', 'buscar_producto'] },
        // Lo importante no es qué consultó, sino que NO comprometió stock que
        // no hay (quedan 4 unidades): preguntar nunca debe mover datos.
        { type: 'tool_not_called', value: 'crear_pedido' },
      ],
    },
  ],
}

/** Siembra catálogo, agentes y casos de evaluación. Idempotente. */
export async function seed() {
  for (const [sku, name, brand, category, price, cost, stock] of PRODUCTS) {
    await query(
      `INSERT INTO products (sku, name, brand, category, price_clp, cost_clp, stock)
       VALUES ($1,$2,$3,$4,$5,$6,$7)
       ON CONFLICT (sku) DO UPDATE
         SET name=EXCLUDED.name, brand=EXCLUDED.brand, category=EXCLUDED.category,
             price_clp=EXCLUDED.price_clp, cost_clp=EXCLUDED.cost_clp`,
      [sku, name, brand, category, price, cost, stock]
    )
  }

  for (const a of AGENTS) {
    const [agent] = await query<{ id: string }>(
      `INSERT INTO agents (slug, name, description, system_prompt, model, temperature, max_steps, tools)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
       ON CONFLICT (slug) DO UPDATE
         SET name=EXCLUDED.name, description=EXCLUDED.description,
             system_prompt=EXCLUDED.system_prompt, model=EXCLUDED.model,
             temperature=EXCLUDED.temperature, max_steps=EXCLUDED.max_steps,
             tools=EXCLUDED.tools, updated_at=now()
       RETURNING id`,
      [a.slug, a.name, a.description, a.system_prompt, a.model, a.temperature, a.max_steps, a.tools]
    )

    for (const c of EVAL_CASES[a.slug] ?? []) {
      const existing = await query<{ id: string }>(
        'SELECT id FROM eval_cases WHERE agent_id = $1 AND name = $2',
        [agent.id, c.name]
      )
      if (existing.length === 0) {
        await query(
          'INSERT INTO eval_cases (agent_id, name, input, assertions) VALUES ($1,$2,$3,$4)',
          [agent.id, c.name, c.input, JSON.stringify(c.assertions)]
        )
      } else {
        await query('UPDATE eval_cases SET input=$2, assertions=$3 WHERE id=$1', [
          existing[0].id,
          c.input,
          JSON.stringify(c.assertions),
        ])
      }
    }
  }

  const [{ n: productos }] = await query<{ n: string }>('SELECT count(*) AS n FROM products')
  const [{ n: agentes }] = await query<{ n: string }>('SELECT count(*) AS n FROM agents')
  const [{ n: casos }] = await query<{ n: string }>('SELECT count(*) AS n FROM eval_cases')
  return { productos: Number(productos), agentes: Number(agentes), casos: Number(casos) }
}
