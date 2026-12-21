/**
 * Cliente del modelo (Groq, API compatible con OpenAI).
 *
 * Se habla HTTP directo en vez de un SDK a propósito: son 40 líneas, deja ver
 * el contrato real de tool-use —que es justo lo que este proyecto explica— y
 * evita una dependencia que habría que seguir versionando.
 */
const ENDPOINT = 'https://api.groq.com/openai/v1/chat/completions'

export interface ToolCall {
  id: string
  type: 'function'
  function: { name: string; arguments: string }
}

export type Message =
  | { role: 'system'; content: string }
  | { role: 'user'; content: string }
  | { role: 'assistant'; content: string | null; tool_calls?: ToolCall[] }
  | { role: 'tool'; tool_call_id: string; name: string; content: string }

export interface CompletionResult {
  content: string | null
  toolCalls: ToolCall[]
  tokensIn: number
  tokensOut: number
  finishReason: string
  durationMs: number
}

/**
 * Precio por millón de tokens, en USD. Vive aquí y no en la base porque es un
 * dato del proveedor, no del sistema; si cambia, cambia en un solo lugar y el
 * costo histórico ya registrado en `runs` no se altera.
 */
const PRICING: Record<string, { in: number; out: number }> = {
  'llama-3.3-70b-versatile': { in: 0.59, out: 0.79 },
  'llama-3.1-8b-instant': { in: 0.05, out: 0.08 },
  'openai/gpt-oss-120b': { in: 0.15, out: 0.75 },
}

export function estimateCost(model: string, tokensIn: number, tokensOut: number): number {
  const p = PRICING[model] ?? { in: 0, out: 0 }
  return (tokensIn / 1_000_000) * p.in + (tokensOut / 1_000_000) * p.out
}

export function isSimulated(): boolean {
  return !process.env.GROQ_API_KEY
}

export async function complete(args: {
  model: string
  temperature: number
  messages: Message[]
  tools?: ReturnType<typeof import('./tools').toolSchemas>
}): Promise<CompletionResult> {
  const apiKey = process.env.GROQ_API_KEY
  if (!apiKey) {
    throw new Error('Falta GROQ_API_KEY: el panel corre en modo lectura hasta configurarla.')
  }

  const startedAt = Date.now()
  const res = await fetch(ENDPOINT, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify({
      model: args.model,
      temperature: args.temperature,
      messages: args.messages,
      ...(args.tools && args.tools.length > 0 ? { tools: args.tools, tool_choice: 'auto' } : {}),
    }),
    signal: AbortSignal.timeout(45_000),
  })

  const durationMs = Date.now() - startedAt

  if (!res.ok) {
    const body = await res.text()
    throw new Error(`el modelo respondió ${res.status}: ${body.slice(0, 400)}`)
  }

  const data = (await res.json()) as {
    choices: {
      message: { content: string | null; tool_calls?: ToolCall[] }
      finish_reason: string
    }[]
    usage?: { prompt_tokens: number; completion_tokens: number }
  }

  const choice = data.choices?.[0]
  if (!choice) throw new Error('el modelo devolvió una respuesta sin opciones')

  return {
    content: choice.message.content,
    toolCalls: choice.message.tool_calls ?? [],
    tokensIn: data.usage?.prompt_tokens ?? 0,
    tokensOut: data.usage?.completion_tokens ?? 0,
    finishReason: choice.finish_reason,
    durationMs,
  }
}
