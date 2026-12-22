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
    <main className="mx-auto w-full max-w-5xl px-6 pb-28 pt-20 sm:px-10">
      <header>
        <h1 className="rotulo max-w-[14ch] text-[clamp(2.25rem,6vw,4rem)] text-cream-50">
          Agent Console
        </h1>
        <p className="rotulo-suave mt-4 max-w-[32ch] text-[clamp(1.25rem,2.4vw,1.6rem)] text-cream-200">
          Agentes con herramientas, traza auditable y freno humano
        </p>
        <p className="mt-7 max-w-[72ch] text-pretty leading-relaxed text-cream-400">
          Cada ejecución queda registrada paso a paso: qué pidió el modelo, qué herramienta usó, con
          qué argumentos, qué devolvió y cuántos tokens costó. Y hay una regla que no depende del
          prompt:{' '}
          <strong className="text-cream-200">
            toda herramienta que cambia datos detiene la ejecución
          </strong>{' '}
          y espera que una persona apruebe. Un prompt se puede ignorar; una rama del código, no.
        </p>
      </header>

      {dbError ? (
        <div className="rounded-lg border border-ambar/30 bg-ambar/5 p-6">
          <h2 className="font-medium text-ambar">Falta conectar la base de datos</h2>
          <pre className="mt-3 overflow-x-auto rounded bg-black/40 p-3 font-mono text-xs text-ambar/60">
            {dbError}
          </pre>
        </div>
      ) : (
        <Console agents={agents} totals={totals} />
      )}

      <footer className="mt-20"><div className="rule" /><p className="pt-6 text-sm text-cream-600">
        Construido por{' '}
        <a
          className="text-cream-200 underline decoration-ink-700 underline-offset-4 transition-colors hover:text-anil hover:decoration-anil/50"
          href="https://github.com/Grey-lovelaceK"
        >
          Cristian Florez
        </a>
        . Código:{' '}
        <a
          className="text-cream-200 underline decoration-ink-700 underline-offset-4 transition-colors hover:text-anil hover:decoration-anil/50"
          href="https://github.com/Grey-lovelaceK/agent-console"
        >
          github.com/Grey-lovelaceK/agent-console
        </a>
        </p>
      </footer>
    </main>
  )
}
