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
      <div className="rounded-lg border border-dashed border-ink-700 p-10 text-center">
        <p className="text-cream-400">
          La base está vacía. Siembra el catálogo, los dos agentes y sus casos de evaluación.
        </p>
        <button
          onClick={seed}
          disabled={busy}
          className="mt-4 rounded-md border border-anil/40 bg-anil/10 px-4 py-2 text-sm text-anil hover:bg-anil/20 disabled:opacity-40"
        >
          {busy ? 'Sembrando…' : 'Sembrar datos de demostración'}
        </button>
        {error ? <p className="mt-3 font-mono text-xs text-signal">{error}</p> : null}
      </div>
    )
  }

  return (
    <>
      <figure className="mb-14">
        <div className="rule" />
        <dl className="grid grid-cols-3 gap-x-8 py-7">
          <Dato label="ejecuciones" value={totals.runs} />
          <Dato label="acciones aprobadas" value={totals.approvals} tinta="text-savia" />
          <Dato
            label="costo acumulado"
            value={totals.cost > 0 ? `US$ ${totals.cost.toFixed(5)}` : 'US$ 0'}
            tinta="text-ambar"
          />
        </dl>
        <div className="rule" />
      </figure>

      <section className="grid gap-x-10 gap-y-8 lg:grid-cols-2">
        {agents.map((a) => (
          <button
            key={a.slug}
            onClick={() => setSlug(a.slug)}
            className={`border-t-2 pt-4 text-left transition-colors duration-200 ${
              a.slug === slug
                ? 'border-anil'
                : 'border-ink-800 hover:border-cream-600'
            }`}
          >
            <p
              className={`rotulo-suave text-lg transition-colors duration-200 ${
                a.slug === slug ? 'text-anil' : 'text-cream-200'
              }`}
            >
              {a.name}
            </p>
            <p className="mt-1.5 text-sm leading-relaxed text-cream-400">{a.description}</p>
            <div className="mt-3 flex flex-wrap gap-1">
              {a.tools.map((t) => {
                const mutates = t === 'crear_pedido' || t === 'ajustar_stock'
                return (
                  <span
                    key={t}
                    className={`rounded border px-1.5 py-0.5 font-mono text-[11px] ${
                      mutates
                        ? 'border-signal/50 text-signal'
                        : 'border-ink-700 text-cream-600'
                    }`}
                    title={mutates ? 'cambia datos: requiere aprobación' : 'solo lectura'}
                  >
                    {t}
                    {mutates ? ' ⚠' : ''}
                  </span>
                )
              })}
            </div>
            <p className="mt-3 font-mono text-[11px] text-cream-600">
              {a.model} · máx. {a.max_steps} pasos
            </p>
          </button>
        ))}
      </section>

      <section className="mt-8">
        <label className="block text-sm font-medium text-cream-200">
          Instrucción para {agent?.name ?? 'el agente'}
        </label>
        <textarea
          value={input}
          onChange={(e) => setInput(e.target.value)}
          rows={3}
          placeholder="Escribe una instrucción, o usa uno de los ejemplos de abajo"
          className="mt-2 w-full rounded-lg border border-ink-800 bg-ink-900/50 p-3 text-sm text-cream-50 placeholder:text-cream-600 focus:border-anil/50 focus:outline-none"
        />
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <button
            onClick={() => run(input)}
            disabled={busy || !input.trim()}
            className="rounded-md border border-anil/40 bg-anil/10 px-4 py-2 text-sm text-anil transition hover:bg-anil/20 disabled:cursor-not-allowed disabled:opacity-40"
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
              className="rounded-md border border-ink-800 px-3 py-2 text-left text-xs text-cream-400 transition hover:border-cream-600 hover:text-cream-200 disabled:opacity-40"
            >
              {s}
            </button>
          ))}
        </div>
        {error ? (
          <p className="mt-3 rounded border border-signal/30 bg-signal/5 p-3 font-mono text-xs text-signal">
            {error}
          </p>
        ) : null}
      </section>

      {runId ? <Trace runId={runId} /> : null}
    </>
  )
}

function Dato({
  label,
  value,
  tinta = 'text-cream-50',
}: {
  label: string
  value: number | string
  tinta?: string
}) {
  return (
    <div>
      <dd className={`font-mono text-[1.75rem] leading-none tracking-tight ${tinta}`}>{value}</dd>
      <dt className="mt-2.5 text-[13px] leading-snug text-cream-400">{label}</dt>
    </div>
  )
}
