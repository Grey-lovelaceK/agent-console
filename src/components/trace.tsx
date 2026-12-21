'use client'

import { useCallback, useEffect, useState } from 'react'

interface Step {
  idx: number
  kind: 'model' | 'tool' | 'approval'
  content: string | null
  tokens_in: number | null
  tokens_out: number | null
  tool_name: string | null
  tool_args: Record<string, unknown> | null
  tool_result: unknown
  tool_error: string | null
  duration_ms: number | null
}

interface Approval {
  id: string
  step_idx: number
  tool_name: string
  tool_args: Record<string, unknown>
  status: 'pending' | 'approved' | 'rejected'
}

interface RunData {
  run: {
    id: string
    input: string
    status: string
    final_output: string | null
    error: string | null
    steps_count: number
    tokens_in: number
    tokens_out: number
    cost_usd: string
    duration_ms: number
    agent_name: string
    model: string
  }
  steps: Step[]
  approvals: Approval[]
}

const STATUS_LABEL: Record<string, string> = {
  running: 'ejecutando',
  awaiting_approval: 'esperando aprobación',
  completed: 'completada',
  failed: 'con error',
  rejected: 'rechazada',
  max_steps: 'tope de pasos alcanzado',
}

const STATUS_STYLE: Record<string, string> = {
  running: 'border-sky-500/40 text-sky-400',
  awaiting_approval: 'border-amber-500/40 text-amber-400',
  completed: 'border-emerald-500/40 text-emerald-400',
  failed: 'border-rose-500/40 text-rose-400',
  rejected: 'border-rose-500/40 text-rose-400',
  max_steps: 'border-zinc-600 text-zinc-400',
}

export function Trace({ runId }: { runId: string }) {
  const [data, setData] = useState<RunData | null>(null)
  const [deciding, setDeciding] = useState(false)

  const load = useCallback(async () => {
    const res = await fetch(`/api/runs/${runId}`)
    if (res.ok) setData(await res.json())
  }, [runId])

  useEffect(() => {
    load()
  }, [load])

  async function decide(approvalId: string, decision: 'approved' | 'rejected') {
    setDeciding(true)
    try {
      await fetch(`/api/approvals/${approvalId}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ decision }),
      })
      await load()
    } finally {
      setDeciding(false)
    }
  }

  if (!data) {
    return <p className="mt-8 text-sm text-zinc-500">Cargando la traza…</p>
  }

  const { run, steps, approvals } = data
  const pending = approvals.find((a) => a.status === 'pending')

  return (
    <section className="mt-10">
      <div className="flex flex-wrap items-center gap-3">
        <h2 className="text-sm font-medium text-zinc-300">Traza de la ejecución</h2>
        <span
          className={`rounded border px-2 py-0.5 text-xs ${
            STATUS_STYLE[run.status] ?? 'border-zinc-700 text-zinc-400'
          }`}
        >
          {STATUS_LABEL[run.status] ?? run.status}
        </span>
        <span className="font-mono text-xs text-zinc-600">
          {run.steps_count} pasos · {run.tokens_in + run.tokens_out} tokens · US$
          {Number(run.cost_usd).toFixed(6)} · {run.duration_ms} ms
        </span>
      </div>

      {pending ? (
        <div className="mt-4 rounded-lg border border-amber-500/40 bg-amber-500/5 p-5">
          <p className="font-medium text-amber-300">
            El agente quiere ejecutar una acción que cambia datos
          </p>
          <p className="mt-1 text-sm text-amber-200/70">
            La ejecución está detenida. No se tocó ningún dato todavía.
          </p>
          <pre className="mt-3 overflow-x-auto rounded bg-black/40 p-3 font-mono text-xs text-amber-100/80">
            {pending.tool_name}({JSON.stringify(pending.tool_args, null, 2)})
          </pre>
          <div className="mt-4 flex gap-2">
            <button
              onClick={() => decide(pending.id, 'approved')}
              disabled={deciding}
              className="rounded-md border border-emerald-500/40 bg-emerald-500/10 px-4 py-2 text-sm text-emerald-300 hover:bg-emerald-500/20 disabled:opacity-40"
            >
              {deciding ? '…' : 'Aprobar y continuar'}
            </button>
            <button
              onClick={() => decide(pending.id, 'rejected')}
              disabled={deciding}
              className="rounded-md border border-rose-500/40 bg-rose-500/10 px-4 py-2 text-sm text-rose-300 hover:bg-rose-500/20 disabled:opacity-40"
            >
              Rechazar
            </button>
          </div>
        </div>
      ) : null}

      <ol className="mt-4 space-y-2">
        {steps.map((s) => (
          <li
            key={s.idx}
            className="rounded-lg border border-zinc-800 bg-zinc-900/30 p-4"
          >
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <span className="font-mono text-zinc-600">#{s.idx}</span>
              <span
                className={`rounded border px-1.5 py-0.5 font-mono ${
                  s.kind === 'model'
                    ? 'border-violet-500/40 text-violet-400'
                    : s.kind === 'approval'
                      ? 'border-amber-500/40 text-amber-400'
                      : 'border-sky-500/40 text-sky-400'
                }`}
              >
                {s.kind === 'model' ? 'modelo' : s.kind === 'approval' ? 'aprobación' : 'herramienta'}
              </span>
              {s.tool_name ? (
                <span className="font-mono text-zinc-300">{s.tool_name}</span>
              ) : null}
              {s.tokens_in !== null ? (
                <span className="text-zinc-600">
                  {s.tokens_in} in / {s.tokens_out} out
                </span>
              ) : null}
              {s.duration_ms !== null ? (
                <span className="text-zinc-600">{s.duration_ms} ms</span>
              ) : null}
            </div>

            {s.content ? (
              <p className="mt-2 whitespace-pre-wrap text-sm text-zinc-300">{s.content}</p>
            ) : null}

            {s.tool_args ? (
              <pre className="mt-2 overflow-x-auto rounded bg-black/30 p-2 font-mono text-[11px] text-zinc-500">
                argumentos: {JSON.stringify(s.tool_args)}
              </pre>
            ) : null}

            {s.tool_result !== null && s.tool_result !== undefined ? (
              <pre className="mt-1 max-h-48 overflow-auto rounded bg-black/30 p-2 font-mono text-[11px] text-zinc-400">
                {JSON.stringify(s.tool_result, null, 2)}
              </pre>
            ) : null}

            {s.tool_error ? (
              <p className="mt-2 font-mono text-xs text-rose-400">{s.tool_error}</p>
            ) : null}
          </li>
        ))}
      </ol>

      {run.final_output ? (
        <div className="mt-4 rounded-lg border border-emerald-500/30 bg-emerald-500/5 p-4">
          <p className="mb-2 text-xs font-medium uppercase tracking-wide text-emerald-400">
            Respuesta final
          </p>
          <p className="whitespace-pre-wrap text-sm text-zinc-200">{run.final_output}</p>
        </div>
      ) : null}

      {run.error ? (
        <p className="mt-4 rounded border border-rose-500/30 bg-rose-500/5 p-3 font-mono text-xs text-rose-400">
          {run.error}
        </p>
      ) : null}
    </section>
  )
}
