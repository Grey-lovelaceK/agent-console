-- Agent Console — esquema.
--
-- Idea central: una ejecución de un agente no es una respuesta, es una
-- SECUENCIA DE PASOS auditables. Cada llamada al modelo y cada llamada a una
-- herramienta queda registrada con sus tokens, su duración y su resultado, de
-- modo que "el agente hizo X" siempre se puede abrir y comprobar.

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- ---------------------------------------------------------------------------
-- Agentes: la configuración es un dato, no código.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS agents (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  slug          text NOT NULL UNIQUE,
  name          text NOT NULL,
  description   text NOT NULL DEFAULT '',
  system_prompt text NOT NULL,
  model         text NOT NULL DEFAULT 'llama-3.3-70b-versatile',
  temperature   real NOT NULL DEFAULT 0.2,
  max_steps     int  NOT NULL DEFAULT 8,
  -- Nombres de las herramientas que este agente puede usar. Lo que no está
  -- aquí no existe para él: el permiso se declara, no se asume.
  tools         text[] NOT NULL DEFAULT '{}',
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now()
);

-- ---------------------------------------------------------------------------
-- Ejecuciones.
--
-- 'awaiting_approval' es un estado de primera clase: cuando el agente quiere
-- usar una herramienta que cambia datos, la ejecución se DETIENE y espera a
-- una persona. No es un aviso que se puede ignorar.
-- ---------------------------------------------------------------------------
CREATE TYPE run_status AS ENUM (
  'running', 'awaiting_approval', 'completed', 'failed', 'rejected', 'max_steps'
);

CREATE TABLE IF NOT EXISTS runs (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  agent_id        uuid NOT NULL REFERENCES agents(id) ON DELETE CASCADE,
  input           text NOT NULL,
  status          run_status NOT NULL DEFAULT 'running',
  final_output    text,
  error           text,

  steps_count     int NOT NULL DEFAULT 0,
  tokens_in       int NOT NULL DEFAULT 0,
  tokens_out      int NOT NULL DEFAULT 0,
  cost_usd        numeric(12, 8) NOT NULL DEFAULT 0,
  duration_ms     int NOT NULL DEFAULT 0,

  -- Conversación completa en formato de la API, para poder reanudar después de
  -- una aprobación sin reconstruirla a mano.
  messages        jsonb NOT NULL DEFAULT '[]'::jsonb,

  started_at      timestamptz NOT NULL DEFAULT now(),
  finished_at     timestamptz
);

CREATE INDEX IF NOT EXISTS runs_agent_started_idx ON runs (agent_id, started_at DESC);

-- ---------------------------------------------------------------------------
-- Pasos: la traza. Un registro por llamada al modelo y por llamada a
-- herramienta.
-- ---------------------------------------------------------------------------
CREATE TYPE step_kind AS ENUM ('model', 'tool', 'approval');

CREATE TABLE IF NOT EXISTS steps (
  id            bigserial PRIMARY KEY,
  run_id        uuid NOT NULL REFERENCES runs(id) ON DELETE CASCADE,
  idx           int NOT NULL,
  kind          step_kind NOT NULL,

  -- kind='model'
  content       text,
  tokens_in     int,
  tokens_out    int,

  -- kind='tool' / 'approval'
  tool_name     text,
  tool_args     jsonb,
  tool_result   jsonb,
  tool_error    text,

  duration_ms   int,
  created_at    timestamptz NOT NULL DEFAULT now(),

  UNIQUE (run_id, idx)
);

-- ---------------------------------------------------------------------------
-- Aprobaciones pendientes: una fila por herramienta mutante que espera decisión.
-- ---------------------------------------------------------------------------
CREATE TYPE approval_status AS ENUM ('pending', 'approved', 'rejected');

CREATE TABLE IF NOT EXISTS approvals (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  run_id        uuid NOT NULL REFERENCES runs(id) ON DELETE CASCADE,
  step_idx      int NOT NULL,
  tool_name     text NOT NULL,
  tool_args     jsonb NOT NULL,
  tool_call_id  text NOT NULL,
  status        approval_status NOT NULL DEFAULT 'pending',
  decided_at    timestamptz,
  created_at    timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS approvals_pending_idx ON approvals (run_id) WHERE status = 'pending';

-- ---------------------------------------------------------------------------
-- Evaluaciones: un agente sin casos de prueba es una demo, no un sistema.
-- Cada caso declara aserciones comprobables sobre el resultado.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS eval_cases (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  agent_id    uuid NOT NULL REFERENCES agents(id) ON DELETE CASCADE,
  name        text NOT NULL,
  input       text NOT NULL,
  -- [{"type":"output_contains","value":"..."},
  --  {"type":"tool_called","value":"consultar_stock"},
  --  {"type":"tool_not_called","value":"crear_pedido"},
  --  {"type":"max_steps","value":4}]
  assertions  jsonb NOT NULL DEFAULT '[]'::jsonb,
  created_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS eval_results (
  id          bigserial PRIMARY KEY,
  case_id     uuid NOT NULL REFERENCES eval_cases(id) ON DELETE CASCADE,
  run_id      uuid REFERENCES runs(id) ON DELETE SET NULL,
  passed      boolean NOT NULL,
  detail      jsonb NOT NULL DEFAULT '[]'::jsonb,
  created_at  timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS eval_results_case_idx ON eval_results (case_id, created_at DESC);

-- ---------------------------------------------------------------------------
-- Datos de dominio sobre los que operan las herramientas.
-- Un catálogo mínimo de distribución: es el terreno donde el agente trabaja.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS products (
  sku         text PRIMARY KEY,
  name        text NOT NULL,
  brand       text NOT NULL,
  category    text NOT NULL,
  price_clp   int  NOT NULL,
  cost_clp    int  NOT NULL,
  stock       int  NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS orders (
  id          bigserial PRIMARY KEY,
  customer    text NOT NULL,
  sku         text NOT NULL REFERENCES products(sku),
  quantity    int  NOT NULL CHECK (quantity > 0),
  total_clp   int  NOT NULL,
  created_by  text NOT NULL DEFAULT 'agente',
  run_id      uuid,
  created_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS stock_moves (
  id          bigserial PRIMARY KEY,
  sku         text NOT NULL REFERENCES products(sku),
  delta       int  NOT NULL,
  reason      text NOT NULL,
  run_id      uuid,
  created_at  timestamptz NOT NULL DEFAULT now()
);
