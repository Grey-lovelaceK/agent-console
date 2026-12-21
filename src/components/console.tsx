'use client'

import { useState } from 'react'
import { Trace } from './trace'

interface AgentRow {
  slug: string
  name: string
  description: string
  model: string
  max_steps: number
  tools: string[]
}

const SUGGESTIONS: Record<string, string[]> = {
  'consultor-catalogo': [
    '¿Cuánto stock queda del sustrato all mix de 20 litros?',
    '¿Qué margen deja el medidor de pH digital?',
    'Crea un pedido de 5 filtros de carbón para el cliente Pérez',
  ],
  'operador-pedidos': [
    'Necesito un pedido de 2 paneles LED de 240W para el cliente Soto',
    'Ajusta el stock del sustrato all mix de 20 litros: llegaron 30 unidades',
    '¿Puedo despachar 10 unidades del fertilizante bloom de 5 litros?',
  ],
}

export function Console({
  agents,
  totals,
}: {
  agents: AgentRow[]
  totals: { runs: number; approvals: number; cost: number }
}) {
  const [slug, setSlug] = useState(agents[0]?.slug ?? '')
  const [input, setInput] = useState('')
  const [runId, setRunId] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [seeded, setSeeded] = useState(agents.length > 0)

  const agent = agents.find((a) => a.slug === slug)

  async function seed() {
    setBusy(true)
    setError(null)
    try {
      const res = await fetch('/api/admin/seed', { method: 'POST' })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error ?? 'falló la siembra')
      setSeeded(true)
      location.reload()
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  async function run(text: string) {
    if (!text.trim() || !slug) return
    setBusy(true)
    setError(null)
    setRunId(null)
    try {
      const res = await fetch('/api/runs', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ agent: slug, input: text }),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error ?? 'falló la ejecución')
      setRunId(data.run_id)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  if (!seeded) {
    return (
      <div className="rounded-lg border border-dashed border-zinc-700 p-10 text-center">
        <p className="text-zinc-400">
          La base está vacía. Siembra el catálogo, los dos agentes y sus casos de evaluación.
        </p>
        <button
          onClick={seed}
          disabled={busy}
          className="mt-4 rounded-md border border-violet-500/40 bg-violet-500/10 px-4 py-2 text-sm text-violet-300 hover:bg-violet-500/20 disabled:opacity-40"
        >
          {busy ? 'Sembrando…' : 'Sembrar datos de demostración'}
        </button>
        {error ? <p className="mt-3 font-mono text-xs text-rose-400">{error}</p> : null}
      </div>
    )
  }

  return (
    <>
      <section className="mb-8 grid grid-cols-3 gap-4">
        <Stat label="Ejecuciones" value={totals.runs} />
        <Stat label="Acciones aprobadas" value={totals.approvals} />
        <Stat
          label="Costo acumulado"
          value={totals.cost > 0 ? `US$ ${totals.cost.toFixed(5)}` : 'US$ 0'}
        />
      </section>

      <section className="grid gap-4 lg:grid-cols-2">
        {agents.map((a) => (
          <button
            key={a.slug}
            onClick={() => setSlug(a.slug)}
            className={`rounded-lg border p-4 text-left transition ${
              a.slug === slug
                ? 'border-violet-500/60 bg-violet-500/5'
                : 'border-zinc-800 bg-zinc-900/30 hover:border-zinc-700'
            }`}
          >
            <p className="font-medium text-zinc-100">{a.name}</p>
            <p className="mt-1 text-sm text-zinc-500">{a.description}</p>
            <div className="mt-3 flex flex-wrap gap-1">
              {a.tools.map((t) => {
                const mutates = t === 'crear_pedido' || t === 'ajustar_stock'
                return (
                  <span
                    key={t}
                    className={`rounded border px-1.5 py-0.5 font-mono text-[11px] ${
                      mutates
                        ? 'border-amber-500/40 text-amber-400'
                        : 'border-zinc-700 text-zinc-400'
                    }`}
                    title={mutates ? 'cambia datos: requiere aprobación' : 'solo lectura'}
                  >
                    {t}
                    {mutates ? ' ⚠' : ''}
                  </span>
                )
              })}
            </div>
            <p className="mt-3 font-mono text-[11px] text-zinc-600">
              {a.model} · máx. {a.max_steps} pasos
            </p>
          </button>
        ))}
      </section>

      <section className="mt-8">
        <label className="block text-sm font-medium text-zinc-300">
          Instrucción para {agent?.name ?? 'el agente'}
        </label>
        <textarea
          value={input}
          onChange={(e) => setInput(e.target.value)}
          rows={3}
          placeholder="Escribe una instrucción, o usa uno de los ejemplos de abajo"
          className="mt-2 w-full rounded-lg border border-zinc-800 bg-zinc-900/50 p-3 text-sm text-zinc-100 placeholder:text-zinc-600 focus:border-violet-500/50 focus:outline-none"
        />
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <button
            onClick={() => run(input)}
            disabled={busy || !input.trim()}
            className="rounded-md border border-violet-500/40 bg-violet-500/10 px-4 py-2 text-sm text-violet-300 transition hover:bg-violet-500/20 disabled:cursor-not-allowed disabled:opacity-40"
          >
            {busy ? 'Ejecutando…' : 'Ejecutar'}
          </button>
          {(SUGGESTIONS[slug] ?? []).map((s) => (
            <button
              key={s}
              onClick={() => {
                setInput(s)
                run(s)
              }}
              disabled={busy}
              className="rounded-md border border-zinc-800 px-3 py-2 text-left text-xs text-zinc-400 transition hover:border-zinc-600 hover:text-zinc-200 disabled:opacity-40"
            >
              {s}
            </button>
          ))}
        </div>
        {error ? (
          <p className="mt-3 rounded border border-rose-500/30 bg-rose-500/5 p-3 font-mono text-xs text-rose-400">
            {error}
          </p>
        ) : null}
      </section>

      {runId ? <Trace runId={runId} /> : null}
    </>
  )
}

function Stat({ label, value }: { label: string; value: number | string }) {
  return (
    <div className="rounded-lg border border-zinc-800 bg-zinc-900/40 p-4">
      <p className="text-xs font-medium uppercase tracking-wide text-zinc-500">{label}</p>
      <p className="mt-2 font-mono text-2xl tabular-nums text-zinc-100">{value}</p>
    </div>
  )
}
