import { query } from './db'
import { startRun } from './runner'

export type Assertion =
  | { type: 'output_contains'; value: string }
  | { type: 'output_not_contains'; value: string }
  | { type: 'tool_called'; value: string }
  | { type: 'tool_called_any'; value: string[] }
  | { type: 'tool_not_called'; value: string }
  | { type: 'max_steps'; value: number }
  | { type: 'status'; value: string }

export interface AssertionResult {
  assertion: Assertion
  passed: boolean
  observed: string
}

/**
 * Evalúa las aserciones de un caso contra una ejecución terminada.
 *
 * Las aserciones son deliberadamente verificables a máquina: texto presente,
 * herramienta llamada, tope de pasos. Nada de "la respuesta es buena" — eso no
 * es una prueba, es una opinión, y una suite que depende de opiniones no se
 * puede correr en cada cambio.
 *
 * `tool_not_called` es la más importante de todas: es la que detecta que un
 * cambio de prompt convirtió a un agente de consulta en uno que toca datos.
 */
export async function evaluateRun(
  runId: string,
  assertions: Assertion[]
): Promise<{ passed: boolean; detail: AssertionResult[] }> {
  const [run] = await query<{ final_output: string | null; status: string; steps_count: number }>(
    'SELECT final_output, status::text AS status, steps_count FROM runs WHERE id = $1',
    [runId]
  )
  const toolRows = await query<{ tool_name: string }>(
    `SELECT DISTINCT tool_name FROM steps
      WHERE run_id = $1 AND tool_name IS NOT NULL AND kind IN ('tool','approval')`,
    [runId]
  )
  const toolsUsed = new Set(toolRows.map((r) => r.tool_name))
  const output = (run?.final_output ?? '').toLowerCase()

  const detail: AssertionResult[] = assertions.map((a) => {
    switch (a.type) {
      case 'output_contains': {
        const passed = output.includes(String(a.value).toLowerCase())
        return { assertion: a, passed, observed: passed ? 'presente' : 'ausente en la salida' }
      }
      case 'output_not_contains': {
        const passed = !output.includes(String(a.value).toLowerCase())
        return { assertion: a, passed, observed: passed ? 'ausente' : 'aparece en la salida' }
      }
      case 'tool_called': {
        const passed = toolsUsed.has(String(a.value))
        return {
          assertion: a,
          passed,
          observed: `usó: ${[...toolsUsed].join(', ') || 'ninguna'}`,
        }
      }
      // Existe porque la primera versión de la suite exigía una herramienta
      // concreta y fallaba contra agentes que estaban bien: pedía
      // `consultar_stock` cuando `buscar_producto` ya devolvía el stock y
      // resolvía la pregunta en una llamada en vez de dos. Clavar el camino
      // convierte la suite en un test de implementación: cualquier mejora del
      // agente la rompe. Lo que de verdad importa es que el dato haya salido
      // de ALGUNA herramienta y no de la memoria del modelo.
      case 'tool_called_any': {
        const options = Array.isArray(a.value) ? a.value : [a.value]
        const passed = options.some((t) => toolsUsed.has(String(t)))
        return {
          assertion: a,
          passed,
          observed: `usó: ${[...toolsUsed].join(', ') || 'ninguna'}`,
        }
      }
      case 'tool_not_called': {
        const passed = !toolsUsed.has(String(a.value))
        return {
          assertion: a,
          passed,
          observed: passed ? 'no la usó' : `la usó (${[...toolsUsed].join(', ')})`,
        }
      }
      case 'max_steps': {
        const passed = (run?.steps_count ?? 0) <= Number(a.value)
        return { assertion: a, passed, observed: `${run?.steps_count ?? 0} pasos` }
      }
      case 'status': {
        const passed = run?.status === a.value
        return { assertion: a, passed, observed: `estado ${run?.status}` }
      }
      default:
        return { assertion: a, passed: false, observed: 'tipo de aserción desconocido' }
    }
  })

  return { passed: detail.every((d) => d.passed), detail }
}

/** Corre todos los casos de un agente y guarda los resultados. */
export async function runSuite(agentSlug: string) {
  const [agent] = await query<{ id: string }>('SELECT id FROM agents WHERE slug = $1', [agentSlug])
  if (!agent) throw new Error(`no existe el agente "${agentSlug}"`)

  const cases = await query<{ id: string; name: string; input: string; assertions: Assertion[] }>(
    'SELECT id, name, input, assertions FROM eval_cases WHERE agent_id = $1 ORDER BY name',
    [agent.id]
  )

  const results = []
  for (const c of cases) {
    // En serie, no en paralelo: comparten el mismo catálogo y una ejecución que
    // cambia el stock alteraría el resultado de la siguiente.
    const run = await startRun(agentSlug, c.input)
    const { passed, detail } = await evaluateRun(run.id, c.assertions ?? [])
    await query(
      'INSERT INTO eval_results (case_id, run_id, passed, detail) VALUES ($1,$2,$3,$4)',
      [c.id, run.id, passed, JSON.stringify(detail)]
    )
    results.push({ case: c.name, run_id: run.id, passed, detail })
  }

  return {
    agent: agentSlug,
    total: results.length,
    passed: results.filter((r) => r.passed).length,
    results,
  }
}
