import { query } from '@/lib/db'
import { Console } from '@/components/console'

export const dynamic = 'force-dynamic'
export const revalidate = 0

interface AgentRow {
  slug: string
  name: string
  description: string
  model: string
  max_steps: number
  tools: string[]
}

export default async function Home() {
  let agents: AgentRow[] = []
  let dbError: string | null = null
  let totals = { runs: 0, approvals: 0, cost: 0 }

  try {
    agents = await query<AgentRow>(
      'SELECT slug, name, description, model, max_steps, tools FROM agents ORDER BY slug'
    )
    const [t] = await query<{ runs: string; approvals: string; cost: string }>(
      `SELECT (SELECT count(*) FROM runs) AS runs,
              (SELECT count(*) FROM approvals WHERE status = 'approved') AS approvals,
              (SELECT coalesce(sum(cost_usd), 0) FROM runs) AS cost`
    )
    totals = { runs: Number(t.runs), approvals: Number(t.approvals), cost: Number(t.cost) }
  } catch (err) {
    dbError = err instanceof Error ? err.message : String(err)
  }

  return (
    <main className="mx-auto max-w-6xl px-6 py-12">
      <header className="mb-10">
        <p className="mb-2 font-mono text-xs tracking-widest text-violet-400">AGENT CONSOLE</p>
        <h1 className="text-3xl font-semibold tracking-tight text-zinc-50 sm:text-4xl">
          Agentes con herramientas, traza auditable y freno humano
        </h1>
        <p className="mt-4 max-w-3xl text-pretty text-zinc-400">
          Cada ejecución queda registrada paso a paso: qué pidió el modelo, qué herramienta usó, con
          qué argumentos, qué devolvió y cuántos tokens costó. Y hay una regla que no depende del
          prompt:{' '}
          <strong className="text-zinc-200">
            toda herramienta que cambia datos detiene la ejecución
          </strong>{' '}
          y espera que una persona apruebe. Un prompt se puede ignorar; una rama del código, no.
        </p>
      </header>

      {dbError ? (
        <div className="rounded-lg border border-amber-500/30 bg-amber-500/5 p-6">
          <h2 className="font-medium text-amber-300">Falta conectar la base de datos</h2>
          <pre className="mt-3 overflow-x-auto rounded bg-black/40 p-3 font-mono text-xs text-amber-200/60">
            {dbError}
          </pre>
        </div>
      ) : (
        <Console agents={agents} totals={totals} />
      )}

      <footer className="mt-16 border-t border-zinc-800 pt-6 text-sm text-zinc-500">
        Construido por{' '}
        <a
          className="text-zinc-300 underline-offset-4 hover:underline"
          href="https://github.com/Grey-lovelaceK"
        >
          Cristian Florez
        </a>
        . Código:{' '}
        <a
          className="text-zinc-300 underline-offset-4 hover:underline"
          href="https://github.com/Grey-lovelaceK/agent-console"
        >
          github.com/Grey-lovelaceK/agent-console
        </a>
      </footer>
    </main>
  )
}
