import { query } from './db'
import { complete, estimateCost, type Message, type ToolCall } from './llm'
import { TOOLS_BY_NAME, toolSchemas } from './tools'

export interface Agent {
  id: string
  slug: string
  name: string
  system_prompt: string
  model: string
  temperature: number
  max_steps: number
  tools: string[]
}

export interface Run {
  id: string
  agent_id: string
  input: string
  status: string
  messages: Message[]
  steps_count: number
  tokens_in: number
  tokens_out: number
  cost_usd: string
  final_output: string | null
}

async function recordStep(
  runId: string,
  idx: number,
  kind: 'model' | 'tool' | 'approval',
  fields: Record<string, unknown>
) {
  await query(
    `INSERT INTO steps (run_id, idx, kind, content, tokens_in, tokens_out,
                        tool_name, tool_args, tool_result, tool_error, duration_ms)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
     ON CONFLICT (run_id, idx) DO NOTHING`,
    [
      runId,
      idx,
      kind,
      fields.content ?? null,
      fields.tokensIn ?? null,
      fields.tokensOut ?? null,
      fields.toolName ?? null,
      fields.toolArgs === undefined ? null : JSON.stringify(fields.toolArgs),
      fields.toolResult === undefined ? null : JSON.stringify(fields.toolResult),
      fields.toolError ?? null,
      fields.durationMs ?? null,
    ]
  )
}

function parseArgs(call: ToolCall): Record<string, unknown> {
  try {
    const parsed = JSON.parse(call.function.arguments || '{}')
    return typeof parsed === 'object' && parsed !== null ? parsed : {}
  } catch {
    // Un modelo puede devolver JSON roto. No es una excepción del sistema: es
    // un resultado del paso, y el agente debe poder verlo y corregirse.
    return { __parse_error: call.function.arguments }
  }
}

/**
 * Ejecuta (o reanuda) una ejecución hasta que termine, se quede sin pasos o
 * choque con una herramienta que necesita aprobación.
 *
 * Reanudar es el mismo camino que empezar: el estado vive entero en
 * `runs.messages` y en `steps`, nunca en memoria del proceso. Es lo que permite
 * que una aprobación llegue media hora después, desde otra invocación, y la
 * ejecución siga exactamente donde estaba.
 */
export async function advanceRun(runId: string): Promise<Run> {
  const [run] = await query<Run>('SELECT * FROM runs WHERE id = $1', [runId])
  if (!run) throw new Error(`no existe la ejecución ${runId}`)
  if (run.status !== 'running') return run

  const [agent] = await query<Agent>('SELECT * FROM agents WHERE id = $1', [run.agent_id])
  if (!agent) throw new Error('el agente de esta ejecución ya no existe')

  const messages: Message[] = Array.isArray(run.messages) ? [...run.messages] : []
  let idx = run.steps_count
  let tokensIn = run.tokens_in
  let tokensOut = run.tokens_out
  const startedAt = Date.now()

  const schemas = toolSchemas(agent.tools)

  while (idx < agent.max_steps) {
    let completion
    try {
      completion = await complete({
        model: agent.model,
        temperature: agent.temperature,
        messages,
        tools: schemas,
      })
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      await query(
        `UPDATE runs SET status='failed', error=$2, finished_at=now(),
                         messages=$3, steps_count=$4, duration_ms=duration_ms+$5
          WHERE id=$1`,
        [runId, message, JSON.stringify(messages), idx, Date.now() - startedAt]
      )
      const [failed] = await query<Run>('SELECT * FROM runs WHERE id=$1', [runId])
      return failed
    }

    tokensIn += completion.tokensIn
    tokensOut += completion.tokensOut

    await recordStep(runId, idx, 'model', {
      content: completion.content,
      tokensIn: completion.tokensIn,
      tokensOut: completion.tokensOut,
      durationMs: completion.durationMs,
    })
    idx++

    messages.push({
      role: 'assistant',
      content: completion.content,
      ...(completion.toolCalls.length > 0 ? { tool_calls: completion.toolCalls } : {}),
    })

    // Sin herramientas pedidas, el agente terminó.
    if (completion.toolCalls.length === 0) {
      const cost = estimateCost(agent.model, tokensIn, tokensOut)
      await query(
        `UPDATE runs SET status='completed', final_output=$2, messages=$3, steps_count=$4,
                         tokens_in=$5, tokens_out=$6, cost_usd=$7,
                         duration_ms=duration_ms+$8, finished_at=now()
          WHERE id=$1`,
        [
          runId,
          completion.content ?? '',
          JSON.stringify(messages),
          idx,
          tokensIn,
          tokensOut,
          cost,
          Date.now() - startedAt,
        ]
      )
      const [done] = await query<Run>('SELECT * FROM runs WHERE id=$1', [runId])
      return done
    }

    for (const call of completion.toolCalls) {
      const tool = TOOLS_BY_NAME.get(call.function.name)
      const args = parseArgs(call)

      // El agente pidió una herramienta que no tiene concedida. No se ejecuta,
      // y se le dice por qué: el modelo puede corregirse en el paso siguiente.
      if (!tool || !agent.tools.includes(call.function.name)) {
        const error = `la herramienta "${call.function.name}" no está habilitada para este agente`
        await recordStep(runId, idx, 'tool', {
          toolName: call.function.name,
          toolArgs: args,
          toolError: error,
        })
        idx++
        messages.push({
          role: 'tool',
          tool_call_id: call.id,
          name: call.function.name,
          content: JSON.stringify({ error }),
        })
        continue
      }

      // AQUÍ está la regla: lo que cambia datos se detiene y espera a una
      // persona. La ejecución se guarda completa y vuelve en otra invocación.
      if (tool.mutates) {
        await query(
          `INSERT INTO approvals (run_id, step_idx, tool_name, tool_args, tool_call_id)
           VALUES ($1,$2,$3,$4,$5)`,
          [runId, idx, tool.name, JSON.stringify(args), call.id]
        )
        await recordStep(runId, idx, 'approval', {
          toolName: tool.name,
          toolArgs: args,
        })
        idx++
        await query(
          `UPDATE runs SET status='awaiting_approval', messages=$2, steps_count=$3,
                           tokens_in=$4, tokens_out=$5, cost_usd=$6, duration_ms=duration_ms+$7
            WHERE id=$1`,
          [
            runId,
            JSON.stringify(messages),
            idx,
            tokensIn,
            tokensOut,
            estimateCost(agent.model, tokensIn, tokensOut),
            Date.now() - startedAt,
          ]
        )
        const [paused] = await query<Run>('SELECT * FROM runs WHERE id=$1', [runId])
        return paused
      }

      const toolStart = Date.now()
      let result: unknown
      let toolError: string | null = null
      try {
        result = await tool.run(args, { runId })
      } catch (err) {
        toolError = err instanceof Error ? err.message : String(err)
        result = { error: toolError }
      }

      await recordStep(runId, idx, 'tool', {
        toolName: tool.name,
        toolArgs: args,
        toolResult: result,
        toolError,
        durationMs: Date.now() - toolStart,
      })
      idx++

      messages.push({
        role: 'tool',
        tool_call_id: call.id,
        name: tool.name,
        content: JSON.stringify(result),
      })
    }
  }

  // Tope de pasos alcanzado. Es un final legítimo, no un error: un agente sin
  // techo de pasos puede girar indefinidamente y gastar sin control.
  await query(
    `UPDATE runs SET status='max_steps', messages=$2, steps_count=$3, tokens_in=$4,
                     tokens_out=$5, cost_usd=$6, duration_ms=duration_ms+$7, finished_at=now()
      WHERE id=$1`,
    [
      runId,
      JSON.stringify(messages),
      idx,
      tokensIn,
      tokensOut,
      estimateCost(agent.model, tokensIn, tokensOut),
      Date.now() - startedAt,
    ]
  )
  const [capped] = await query<Run>('SELECT * FROM runs WHERE id=$1', [runId])
  return capped
}

/** Crea una ejecución y la arranca. */
export async function startRun(agentSlug: string, input: string): Promise<Run> {
  const [agent] = await query<Agent>('SELECT * FROM agents WHERE slug = $1', [agentSlug])
  if (!agent) throw new Error(`no existe el agente "${agentSlug}"`)

  const messages: Message[] = [
    { role: 'system', content: agent.system_prompt },
    { role: 'user', content: input },
  ]

  const [run] = await query<{ id: string }>(
    `INSERT INTO runs (agent_id, input, messages) VALUES ($1,$2,$3) RETURNING id`,
    [agent.id, input, JSON.stringify(messages)]
  )
  return advanceRun(run.id)
}

/**
 * Resuelve una aprobación pendiente y continúa (o corta) la ejecución.
 *
 * Al rechazar NO se corta en seco: se le devuelve al agente el rechazo como
 * resultado de la herramienta, para que pueda explicar o proponer otra cosa.
 * Cortar sin decir nada deja una ejecución muda que nadie puede interpretar.
 */
export async function resolveApproval(
  approvalId: string,
  decision: 'approved' | 'rejected'
): Promise<Run> {
  const [approval] = await query<{
    id: string
    run_id: string
    step_idx: number
    tool_name: string
    tool_args: Record<string, unknown>
    tool_call_id: string
    status: string
  }>('SELECT * FROM approvals WHERE id = $1', [approvalId])

  if (!approval) throw new Error('no existe esa aprobación')
  if (approval.status !== 'pending') throw new Error('esa aprobación ya fue resuelta')

  const [run] = await query<Run>('SELECT * FROM runs WHERE id = $1', [approval.run_id])
  const messages: Message[] = Array.isArray(run.messages) ? [...run.messages] : []
  let idx = run.steps_count

  let result: unknown
  if (decision === 'approved') {
    const tool = TOOLS_BY_NAME.get(approval.tool_name)
    if (!tool) throw new Error(`la herramienta "${approval.tool_name}" ya no existe`)
    const startedAt = Date.now()
    try {
      result = await tool.run(approval.tool_args, { runId: approval.run_id })
      await recordStep(approval.run_id, idx, 'tool', {
        toolName: tool.name,
        toolArgs: approval.tool_args,
        toolResult: result,
        durationMs: Date.now() - startedAt,
      })
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      result = { error: message }
      await recordStep(approval.run_id, idx, 'tool', {
        toolName: tool.name,
        toolArgs: approval.tool_args,
        toolError: message,
        durationMs: Date.now() - startedAt,
      })
    }
  } else {
    result = {
      rechazado: true,
      motivo: 'una persona rechazó esta acción; no se ejecutó y no se cambió ningún dato',
    }
    await recordStep(approval.run_id, idx, 'tool', {
      toolName: approval.tool_name,
      toolArgs: approval.tool_args,
      toolResult: result,
    })
  }
  idx++

  messages.push({
    role: 'tool',
    tool_call_id: approval.tool_call_id,
    name: approval.tool_name,
    content: JSON.stringify(result),
  })

  await query('UPDATE approvals SET status=$2, decided_at=now() WHERE id=$1', [
    approvalId,
    decision,
  ])
  await query(`UPDATE runs SET status='running', messages=$2, steps_count=$3 WHERE id=$1`, [
    approval.run_id,
    JSON.stringify(messages),
    idx,
  ])

  return advanceRun(approval.run_id)
}
