/**
 * Database schema, versioned. Each migration runs once, in order, inside a transaction.
 * Every business table carries org_id; every query filters on it (directive 4.3).
 * Never edit a released migration: add a new one.
 */
import { CHART_SOURCE, REFERENCE_CHART } from './accounting/chart.js'
import type { Db } from './db.js'

const q = (s: string) => `'${s.replace(/'/g, "''")}'`

export const MIGRATIONS: Array<{ version: number; name: string; sql: string }> = [
  {
    version: 1,
    name: 'initial schema',
    sql: `
  CREATE TABLE users (
    id uuid PRIMARY KEY,
    email text NOT NULL UNIQUE CHECK (email = lower(email)),
    first_name text, last_name text, phone text,
    locale text NOT NULL DEFAULT 'fr',
    timezone text NOT NULL DEFAULT 'Africa/Lubumbashi',
    created_at timestamptz NOT NULL DEFAULT now()
  );

  CREATE TABLE login_codes (
    id uuid PRIMARY KEY,
    email text NOT NULL,
    code_hash text NOT NULL,
    expires_at timestamptz NOT NULL,
    attempts integer NOT NULL DEFAULT 0,
    consumed_at timestamptz,
    created_at timestamptz NOT NULL DEFAULT now()
  );
  CREATE INDEX login_codes_email ON login_codes (email, created_at DESC);

  CREATE TABLE organizations (
    id uuid PRIMARY KEY,
    kind text NOT NULL CHECK (kind IN ('company', 'individual')),
    name text NOT NULL,
    plan text NOT NULL CHECK (plan IN ('solo', 'entreprise')),
    data_mode text NOT NULL DEFAULT 'standard' CHECK (data_mode IN ('standard', 'souverain')),
    sector text, city text, province text,
    currency text NOT NULL DEFAULT 'USD' CHECK (currency IN ('USD', 'CDF')),
    secondary_currencies text, team_size text,
    rccm text, id_nat text, nif text, address text,
    vat_status text NOT NULL DEFAULT 'unknown' CHECK (vat_status IN ('yes', 'no', 'unknown')),
    accounting_software text, reports_channel text, bank_details text,
    logo_blob_id uuid,
    onboarding_step integer NOT NULL DEFAULT 1,
    onboarding_done_at timestamptz,
    created_at timestamptz NOT NULL DEFAULT now()
  );

  CREATE TABLE sessions (
    id uuid PRIMARY KEY,
    token_hash text NOT NULL UNIQUE,
    user_id uuid NOT NULL REFERENCES users (id),
    current_org_id uuid REFERENCES organizations (id),
    user_agent text,
    created_at timestamptz NOT NULL DEFAULT now(),
    last_seen_at timestamptz NOT NULL DEFAULT now(),
    expires_at timestamptz NOT NULL,
    revoked_at timestamptz
  );
  CREATE INDEX sessions_user ON sessions (user_id);

  CREATE TABLE memberships (
    user_id uuid NOT NULL REFERENCES users (id),
    org_id uuid NOT NULL REFERENCES organizations (id),
    role text NOT NULL CHECK (role IN ('owner', 'admin', 'operator', 'reader', 'accountant')),
    created_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (user_id, org_id)
  );
  CREATE INDEX memberships_org ON memberships (org_id);

  CREATE TABLE consents (
    seq bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    id uuid NOT NULL UNIQUE,
    org_id uuid NOT NULL REFERENCES organizations (id),
    user_id uuid NOT NULL REFERENCES users (id),
    type text NOT NULL CHECK (type IN ('terms', 'privacy', 'external_model')),
    version text NOT NULL,
    granted boolean NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now()
  );
  CREATE INDEX consents_org ON consents (org_id, type, seq DESC);

  CREATE TABLE audit_log (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    org_id uuid,
    user_id uuid,
    action text NOT NULL,
    target_type text, target_id text,
    detail jsonb,
    created_at timestamptz NOT NULL DEFAULT now()
  );
  CREATE INDEX audit_org ON audit_log (org_id, id DESC);

  CREATE TABLE blobs (
    id uuid PRIMARY KEY,
    org_id uuid NOT NULL REFERENCES organizations (id),
    sha256 text NOT NULL,
    size integer NOT NULL,
    kind text NOT NULL,
    filename text NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now()
  );
  CREATE INDEX blobs_hash ON blobs (org_id, sha256);

  CREATE TABLE credit_ledger (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    org_id uuid NOT NULL REFERENCES organizations (id),
    kind text NOT NULL CHECK (kind IN ('topup', 'consume', 'adjust')),
    amount integer NOT NULL,
    ref text NOT NULL,
    document_id uuid,
    user_id uuid,
    created_at timestamptz NOT NULL DEFAULT now(),
    CHECK ((kind = 'topup' AND amount > 0) OR (kind = 'consume' AND amount < 0) OR kind = 'adjust')
  );
  CREATE INDEX credit_ledger_org ON credit_ledger (org_id, id DESC);
  CREATE UNIQUE INDEX credit_once_per_document ON credit_ledger (org_id, document_id) WHERE kind = 'consume';

  CREATE TABLE agents (
    id uuid PRIMARY KEY,
    org_id uuid NOT NULL REFERENCES organizations (id),
    pack_id text NOT NULL,
    name text NOT NULL,
    language text NOT NULL DEFAULT 'fr' CHECK (language IN ('fr', 'en', 'sw')),
    status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'paused')),
    created_at timestamptz NOT NULL DEFAULT now(),
    last_action_at timestamptz
  );
  CREATE INDEX agents_org ON agents (org_id);

  CREATE TABLE clients (
    id uuid PRIMARY KEY,
    org_id uuid NOT NULL REFERENCES organizations (id),
    name text NOT NULL,
    address text, nif text, rccm text, email text,
    vat_applicable boolean NOT NULL DEFAULT true,
    created_at timestamptz NOT NULL DEFAULT now()
  );
  CREATE INDEX clients_org ON clients (org_id);

  CREATE TABLE contracts (
    id uuid PRIMARY KEY,
    org_id uuid NOT NULL REFERENCES organizations (id),
    client_id uuid NOT NULL REFERENCES clients (id),
    reference text NOT NULL,
    po_number text NOT NULL,
    currency text NOT NULL CHECK (currency IN ('USD', 'CDF')),
    payment_terms_days integer NOT NULL CHECK (payment_terms_days BETWEEN 0 AND 365),
    rates jsonb NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now()
  );
  CREATE UNIQUE INDEX contracts_po ON contracts (org_id, upper(po_number));

  CREATE TABLE chat_sessions (
    id uuid PRIMARY KEY,
    org_id uuid NOT NULL REFERENCES organizations (id),
    user_id uuid NOT NULL REFERENCES users (id),
    agent_id uuid REFERENCES agents (id),
    title text NOT NULL,
    status text NOT NULL DEFAULT 'open',
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now()
  );
  CREATE INDEX chat_sessions_org ON chat_sessions (org_id, updated_at DESC);

  CREATE TABLE chat_events (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    org_id uuid NOT NULL,
    session_id uuid NOT NULL REFERENCES chat_sessions (id),
    role text NOT NULL CHECK (role IN ('user', 'agent', 'tool', 'system')),
    content jsonb NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now()
  );
  CREATE INDEX chat_events_session ON chat_events (session_id, id);

  CREATE TABLE documents (
    id uuid PRIMARY KEY,
    org_id uuid NOT NULL REFERENCES organizations (id),
    agent_id uuid NOT NULL REFERENCES agents (id),
    blob_id uuid NOT NULL REFERENCES blobs (id),
    filename text NOT NULL,
    kind text NOT NULL CHECK (kind IN ('pdf', 'xlsx', 'csv')),
    status text NOT NULL CHECK (status IN ('queued', 'processing', 'waiting_credits', 'done', 'duplicate', 'failed')),
    report_number text,
    extracted jsonb,
    error text,
    invoice_id uuid,
    created_at timestamptz NOT NULL DEFAULT now(),
    processed_at timestamptz
  );
  CREATE INDEX documents_org ON documents (org_id, created_at DESC);
  CREATE INDEX documents_report ON documents (org_id, report_number);

  CREATE TABLE document_sessions (
    document_id uuid PRIMARY KEY REFERENCES documents (id),
    org_id uuid NOT NULL,
    session_id uuid NOT NULL REFERENCES chat_sessions (id)
  );
  CREATE INDEX document_sessions_session ON document_sessions (session_id);

  CREATE TABLE invoices (
    id uuid PRIMARY KEY,
    org_id uuid NOT NULL REFERENCES organizations (id),
    document_id uuid NOT NULL REFERENCES documents (id),
    agent_id uuid NOT NULL REFERENCES agents (id),
    client_id uuid NOT NULL REFERENCES clients (id),
    contract_id uuid NOT NULL REFERENCES contracts (id),
    number text NOT NULL,
    status text NOT NULL CHECK (status IN ('draft', 'validated', 'rejected')),
    currency text NOT NULL,
    lines jsonb NOT NULL,
    subtotal_cents bigint NOT NULL,
    vat_rate_bp integer NOT NULL,
    vat_cents bigint NOT NULL,
    total_cents bigint NOT NULL,
    issue_date date NOT NULL,
    due_date date NOT NULL,
    po_number text NOT NULL,
    period text,
    checks jsonb NOT NULL,
    decided_by uuid REFERENCES users (id),
    decided_at timestamptz,
    reject_reason text,
    corrections jsonb NOT NULL DEFAULT '[]',
    created_at timestamptz NOT NULL DEFAULT now(),
    UNIQUE (org_id, number)
  );
  CREATE INDEX invoices_org_status ON invoices (org_id, status, created_at);

  CREATE TABLE invoice_counters (
    org_id uuid NOT NULL REFERENCES organizations (id),
    series text NOT NULL,
    year integer NOT NULL,
    next integer NOT NULL,
    PRIMARY KEY (org_id, series, year)
  );

  CREATE TABLE jobs (
    id uuid PRIMARY KEY,
    org_id uuid NOT NULL,
    type text NOT NULL,
    ref_id uuid NOT NULL,
    status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'running', 'done', 'waiting_credits', 'failed')),
    attempts integer NOT NULL DEFAULT 0,
    error text,
    run_after timestamptz NOT NULL DEFAULT now(),
    created_at timestamptz NOT NULL DEFAULT now()
  );
  CREATE INDEX jobs_pending ON jobs (status, run_after) WHERE status = 'pending';

  CREATE TABLE idempotency (
    org_id uuid NOT NULL,
    user_id uuid NOT NULL,
    key uuid NOT NULL,
    body jsonb NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (org_id, user_id, key)
  );
  `,
  },
  {
    version: 2,
    name: 'credit wallets and append-only credit transactions',
    sql: `
  CREATE TABLE credit_wallets (
    org_id uuid PRIMARY KEY REFERENCES organizations (id),
    balance integer NOT NULL DEFAULT 0 CHECK (balance >= 0),
    total_purchased integer NOT NULL DEFAULT 0,
    total_consumed integer NOT NULL DEFAULT 0,
    total_refunded integer NOT NULL DEFAULT 0,
    total_allocated integer NOT NULL DEFAULT 0,
    total_corrected integer NOT NULL DEFAULT 0,
    low_balance_threshold integer NOT NULL DEFAULT 10 CHECK (low_balance_threshold >= 0),
    updated_at timestamptz NOT NULL DEFAULT now()
  );

  CREATE TABLE credit_transactions (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    public_id uuid NOT NULL UNIQUE,
    org_id uuid NOT NULL REFERENCES organizations (id),
    type text NOT NULL CHECK (type IN ('purchase', 'consumption', 'refund', 'admin_allocation', 'admin_correction')),
    amount integer NOT NULL CHECK (amount <> 0),
    balance_before integer NOT NULL CHECK (balance_before >= 0),
    balance_after integer NOT NULL CHECK (balance_after >= 0),
    operation_key text NOT NULL,
    document_id uuid,
    invoice_id uuid,
    payment_id uuid,
    payment_reference text,
    actor_user_id uuid,
    reason text,
    status text NOT NULL DEFAULT 'completed' CHECK (status IN ('completed')),
    created_at timestamptz NOT NULL DEFAULT now(),
    UNIQUE (org_id, operation_key),
    CHECK (balance_after = balance_before + amount),
    CHECK ((type IN ('purchase', 'refund', 'admin_allocation') AND amount > 0) OR (type = 'consumption' AND amount < 0) OR type = 'admin_correction')
  );
  CREATE INDEX credit_transactions_org ON credit_transactions (org_id, id DESC);
  CREATE INDEX credit_transactions_document ON credit_transactions (org_id, document_id) WHERE document_id IS NOT NULL;

  CREATE FUNCTION akili_append_only() RETURNS trigger LANGUAGE plpgsql AS $fn$
  BEGIN
    RAISE EXCEPTION '% is append-only: record a compensating transaction instead', TG_TABLE_NAME;
  END
  $fn$;
  CREATE TRIGGER credit_transactions_append_only BEFORE UPDATE OR DELETE ON credit_transactions
    FOR EACH ROW EXECUTE FUNCTION akili_append_only();
  CREATE TRIGGER credit_transactions_no_truncate BEFORE TRUNCATE ON credit_transactions
    FOR EACH STATEMENT EXECUTE FUNCTION akili_append_only();

  -- Take over the first ledger: same history, now with balances before and after.
  INSERT INTO credit_transactions (public_id, org_id, type, amount, balance_before, balance_after, operation_key,
    document_id, payment_reference, actor_user_id, reason, created_at)
  SELECT gen_random_uuid(), org_id,
    CASE kind WHEN 'consume' THEN 'consumption' WHEN 'adjust' THEN 'admin_correction' ELSE 'admin_allocation' END,
    amount, running - amount, running,
    CASE WHEN kind = 'consume' THEN 'document:' || document_id::text ELSE 'legacy:' || id::text END,
    document_id, CASE WHEN kind = 'topup' AND ref <> 'BIENVENUE' THEN ref END, user_id,
    CASE WHEN ref = 'BIENVENUE' THEN 'Crédits de bienvenue' WHEN kind = 'topup' THEN 'Recharge après paiement reçu' ELSE ref END,
    created_at
  FROM (SELECT l.*, SUM(amount) OVER (PARTITION BY org_id ORDER BY id) AS running FROM credit_ledger l) s
  WHERE amount <> 0
  ORDER BY id;

  INSERT INTO credit_wallets (org_id, balance, total_purchased, total_consumed, total_refunded, total_allocated, total_corrected)
  SELECT o.id, COALESCE(SUM(t.amount), 0), 0,
    COALESCE(-SUM(t.amount) FILTER (WHERE t.type = 'consumption'), 0), 0,
    COALESCE(SUM(t.amount) FILTER (WHERE t.type = 'admin_allocation'), 0),
    COALESCE(SUM(t.amount) FILTER (WHERE t.type = 'admin_correction'), 0)
  FROM organizations o LEFT JOIN credit_transactions t ON t.org_id = o.id GROUP BY o.id;

  ALTER TABLE credit_ledger RENAME TO credit_ledger_legacy;
  CREATE TRIGGER credit_ledger_legacy_append_only BEFORE UPDATE OR DELETE ON credit_ledger_legacy
    FOR EACH ROW EXECUTE FUNCTION akili_append_only();
  `,
  },
  {
    version: 3,
    name: 'credit packages and payments',
    sql: `
  CREATE TABLE credit_packages (
    id uuid PRIMARY KEY,
    name text NOT NULL,
    credits integer NOT NULL CHECK (credits > 0),
    price_cents bigint CHECK (price_cents IS NULL OR price_cents > 0),
    currency text NOT NULL DEFAULT 'USD' CHECK (currency IN ('USD', 'CDF')),
    description text,
    active boolean NOT NULL DEFAULT false,
    promotional boolean NOT NULL DEFAULT false,
    sort_order integer NOT NULL DEFAULT 0,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    CHECK (NOT active OR price_cents IS NOT NULL)
  );
  -- Examples only (DIRECTIVES §5 D): inactive and without a price until an administrator sets one.
  INSERT INTO credit_packages (id, name, credits, sort_order, description) VALUES
    (gen_random_uuid(), 'Essentiel', 100, 1, '100 documents transformés en factures'),
    (gen_random_uuid(), 'Pro', 500, 2, '500 documents transformés en factures'),
    (gen_random_uuid(), 'Cabinet', 1000, 3, '1 000 documents transformés en factures'),
    (gen_random_uuid(), 'Entreprise', 5000, 4, '5 000 documents transformés en factures');

  CREATE TABLE payments (
    id uuid PRIMARY KEY,
    org_id uuid NOT NULL REFERENCES organizations (id),
    package_id uuid REFERENCES credit_packages (id),
    package_name text NOT NULL,
    credits integer NOT NULL CHECK (credits > 0),
    amount_cents bigint NOT NULL CHECK (amount_cents > 0),
    currency text NOT NULL CHECK (currency IN ('USD', 'CDF')),
    provider text NOT NULL DEFAULT 'saspay',
    status text NOT NULL CHECK (status IN ('created', 'pending', 'succeeded', 'failed', 'cancelled', 'expired')),
    provider_session_id text UNIQUE,
    checkout_url text,
    provider_transaction_id text,
    provider_reference text,
    provider_status text,
    idempotency_key text NOT NULL,
    created_by uuid NOT NULL REFERENCES users (id),
    failure_reason text,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    verified_at timestamptz,
    credited_at timestamptz,
    UNIQUE (org_id, created_by, idempotency_key)
  );
  CREATE INDEX payments_org ON payments (org_id, created_at DESC);
  CREATE INDEX payments_open ON payments (status, created_at) WHERE status IN ('created', 'pending');

  CREATE TABLE payment_events (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    provider text NOT NULL,
    event_type text,
    signature_valid boolean NOT NULL,
    payload jsonb,
    result text,
    received_at timestamptz NOT NULL DEFAULT now()
  );
  `,
  },
  {
    version: 4,
    name: 'any business document, review before invoicing, manual invoices, payment status, sharing',
    sql: `
  ALTER TABLE documents DROP CONSTRAINT documents_kind_check;
  ALTER TABLE documents ADD CONSTRAINT documents_kind_check CHECK (kind IN ('pdf', 'xlsx', 'csv', 'png', 'jpeg', 'webp', 'docx', 'txt'));
  ALTER TABLE documents DROP CONSTRAINT documents_status_check;
  ALTER TABLE documents ADD CONSTRAINT documents_status_check
    CHECK (status IN ('queued', 'processing', 'waiting_credits', 'needs_review', 'done', 'duplicate', 'failed', 'dismissed'));
  ALTER TABLE documents ADD COLUMN extracted_invoice jsonb;
  ALTER TABLE documents ADD COLUMN extraction_method text;
  ALTER TABLE documents ADD COLUMN ocr_used boolean NOT NULL DEFAULT false;
  ALTER TABLE documents ADD COLUMN ocr_confidence integer CHECK (ocr_confidence BETWEEN 0 AND 100);
  ALTER TABLE documents ADD COLUMN pages integer;
  ALTER TABLE documents ADD COLUMN size integer;

  ALTER TABLE invoices ALTER COLUMN document_id DROP NOT NULL;
  ALTER TABLE invoices ALTER COLUMN agent_id DROP NOT NULL;
  ALTER TABLE invoices ALTER COLUMN contract_id DROP NOT NULL;
  ALTER TABLE invoices ALTER COLUMN po_number DROP NOT NULL;
  ALTER TABLE invoices ADD COLUMN source text NOT NULL DEFAULT 'report' CHECK (source IN ('report', 'document', 'manual'));
  ALTER TABLE invoices ADD COLUMN discount_cents bigint NOT NULL DEFAULT 0 CHECK (discount_cents >= 0);
  ALTER TABLE invoices ADD COLUMN payment_status text NOT NULL DEFAULT 'unpaid' CHECK (payment_status IN ('unpaid', 'partial', 'paid'));
  ALTER TABLE invoices ADD COLUMN amount_paid_cents bigint NOT NULL DEFAULT 0 CHECK (amount_paid_cents >= 0);
  ALTER TABLE invoices ADD COLUMN paid_at timestamptz;
  ALTER TABLE invoices ADD COLUMN notes text;
  ALTER TABLE invoices ADD COLUMN created_by uuid REFERENCES users (id);
  ALTER TABLE invoices ADD COLUMN reference text;
  CREATE UNIQUE INDEX invoices_one_per_document ON invoices (org_id, document_id) WHERE document_id IS NOT NULL;
  CREATE INDEX invoices_org_client ON invoices (org_id, client_id);

  CREATE TABLE invoice_shares (
    id uuid PRIMARY KEY,
    org_id uuid NOT NULL REFERENCES organizations (id),
    invoice_id uuid NOT NULL REFERENCES invoices (id),
    token_hash text NOT NULL UNIQUE,
    expires_at timestamptz NOT NULL,
    revoked_at timestamptz,
    created_by uuid NOT NULL REFERENCES users (id),
    views integer NOT NULL DEFAULT 0,
    created_at timestamptz NOT NULL DEFAULT now()
  );
  CREATE INDEX invoice_shares_invoice ON invoice_shares (org_id, invoice_id);

  -- Payments received from the customer (not credits): partial or full.
  CREATE TABLE invoice_payments (
    id uuid PRIMARY KEY,
    org_id uuid NOT NULL REFERENCES organizations (id),
    invoice_id uuid NOT NULL REFERENCES invoices (id),
    -- A mistake is undone by a reversal (negative amount pointing at the original), never by deletion.
    amount_cents bigint NOT NULL CHECK (amount_cents <> 0),
    reversal_of uuid UNIQUE REFERENCES invoice_payments (id),
    paid_on date NOT NULL,
    method text,
    note text,
    created_by uuid NOT NULL REFERENCES users (id),
    created_at timestamptz NOT NULL DEFAULT now(),
    CHECK ((reversal_of IS NULL) = (amount_cents > 0))
  );
  CREATE INDEX invoice_payments_invoice ON invoice_payments (org_id, invoice_id);
  CREATE TRIGGER invoice_payments_append_only BEFORE UPDATE OR DELETE ON invoice_payments
    FOR EACH ROW EXECUTE FUNCTION akili_append_only();
  `,
  },
  {
    version: 5,
    name: 'AI harness: settings, versioned prompts, runs, cache, knowledge, MCP, approvals, connectors',
    sql: `
  -- Rule 5: no call to a model provider until the organization switches it on (and consents, for an external one).
  CREATE TABLE ai_settings (
    org_id uuid PRIMARY KEY REFERENCES organizations (id),
    enabled boolean NOT NULL DEFAULT false,
    mode text NOT NULL DEFAULT 'external' CHECK (mode IN ('external', 'local')),
    use_for_extraction boolean NOT NULL DEFAULT true,
    use_for_chat boolean NOT NULL DEFAULT true,
    whatsapp_drafts boolean NOT NULL DEFAULT false,
    monthly_token_limit integer CHECK (monthly_token_limit IS NULL OR monthly_token_limit > 0),
    updated_by uuid REFERENCES users (id),
    updated_at timestamptz NOT NULL DEFAULT now()
  );

  -- System prompts: one immutable row per version; the agent points at its active version.
  CREATE TABLE agent_prompts (
    id uuid PRIMARY KEY,
    org_id uuid NOT NULL REFERENCES organizations (id),
    agent_id uuid NOT NULL REFERENCES agents (id),
    version integer NOT NULL CHECK (version > 0),
    identity text NOT NULL,
    instructions text NOT NULL,
    style text NOT NULL,
    restrictions text NOT NULL,
    note text,
    created_by uuid REFERENCES users (id),
    created_at timestamptz NOT NULL DEFAULT now(),
    UNIQUE (agent_id, version)
  );
  CREATE TRIGGER agent_prompts_append_only BEFORE UPDATE OR DELETE ON agent_prompts
    FOR EACH ROW EXECUTE FUNCTION akili_append_only();
  ALTER TABLE agents ADD COLUMN active_prompt_id uuid REFERENCES agent_prompts (id);
  ALTER TABLE agents ADD COLUMN use_knowledge boolean NOT NULL DEFAULT true;
  ALTER TABLE agents ADD COLUMN tools text[] NOT NULL DEFAULT '{}';

  -- Observability: every model run and its steps (prompts stored pseudonymised and truncated).
  CREATE TABLE ai_runs (
    id uuid PRIMARY KEY,
    org_id uuid NOT NULL REFERENCES organizations (id),
    user_id uuid,
    agent_id uuid,
    session_id uuid,
    document_id uuid,
    purpose text NOT NULL CHECK (purpose IN ('chat', 'extraction', 'embedding', 'eval', 'whatsapp')),
    status text NOT NULL CHECK (status IN ('running', 'ok', 'error', 'blocked', 'refused', 'awaiting_approval')),
    provider text,
    model text,
    tier text,
    prompt_version integer,
    input_tokens integer NOT NULL DEFAULT 0,
    output_tokens integer NOT NULL DEFAULT 0,
    cache_read_tokens integer NOT NULL DEFAULT 0,
    cache_write_tokens integer NOT NULL DEFAULT 0,
    cost_micro_usd bigint NOT NULL DEFAULT 0,
    cached boolean NOT NULL DEFAULT false,
    duration_ms integer,
    error text,
    request_excerpt text,
    response_excerpt text,
    created_at timestamptz NOT NULL DEFAULT now(),
    finished_at timestamptz
  );
  CREATE INDEX ai_runs_org ON ai_runs (org_id, created_at DESC);
  CREATE INDEX ai_runs_created ON ai_runs (created_at DESC);
  CREATE TABLE ai_run_steps (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    run_id uuid NOT NULL REFERENCES ai_runs (id),
    org_id uuid NOT NULL,
    kind text NOT NULL,
    name text NOT NULL,
    status text NOT NULL,
    detail jsonb,
    duration_ms integer,
    created_at timestamptz NOT NULL DEFAULT now()
  );
  CREATE INDEX ai_run_steps_run ON ai_run_steps (run_id, id);

  -- Response cache, per organization, encrypted with the organization's key.
  CREATE TABLE ai_cache (
    org_id uuid NOT NULL REFERENCES organizations (id),
    key_hash text NOT NULL,
    payload bytea NOT NULL,
    hits integer NOT NULL DEFAULT 0,
    created_at timestamptz NOT NULL DEFAULT now(),
    expires_at timestamptz NOT NULL,
    PRIMARY KEY (org_id, key_hash)
  );

  CREATE TABLE ai_evals (
    id uuid PRIMARY KEY,
    org_id uuid REFERENCES organizations (id),
    suite text NOT NULL,
    method text NOT NULL,
    cases integer NOT NULL,
    score numeric(5, 4) NOT NULL,
    details jsonb NOT NULL,
    created_by uuid REFERENCES users (id),
    created_at timestamptz NOT NULL DEFAULT now()
  );

  -- Knowledge base (RAG), per organization.
  CREATE TABLE knowledge_documents (
    id uuid PRIMARY KEY,
    org_id uuid NOT NULL REFERENCES organizations (id),
    title text NOT NULL,
    filename text NOT NULL,
    kind text NOT NULL,
    blob_id uuid REFERENCES blobs (id),
    status text NOT NULL CHECK (status IN ('queued', 'processing', 'ready', 'failed')),
    version integer NOT NULL DEFAULT 1,
    chunks integer NOT NULL DEFAULT 0,
    embedded boolean NOT NULL DEFAULT false,
    embedding_model text,
    ocr_used boolean NOT NULL DEFAULT false,
    flagged boolean NOT NULL DEFAULT false,
    error text,
    created_by uuid REFERENCES users (id),
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now()
  );
  CREATE INDEX knowledge_documents_org ON knowledge_documents (org_id, updated_at DESC);
  CREATE TABLE knowledge_chunks (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    org_id uuid NOT NULL,
    document_id uuid NOT NULL REFERENCES knowledge_documents (id) ON DELETE CASCADE,
    ordinal integer NOT NULL,
    heading text,
    content text NOT NULL,
    tsv tsvector GENERATED ALWAYS AS (to_tsvector('french', coalesce(heading, '') || ' ' || content)) STORED,
    embedding_model text,
    created_at timestamptz NOT NULL DEFAULT now()
  );
  CREATE INDEX knowledge_chunks_tsv ON knowledge_chunks USING gin (tsv);
  CREATE INDEX knowledge_chunks_doc ON knowledge_chunks (org_id, document_id, ordinal);
  -- Vectors when pgvector is installed (deploy/postgres); full-text search works without it.
  DO $pgv$ BEGIN
    CREATE EXTENSION IF NOT EXISTS vector WITH SCHEMA public;
    EXECUTE 'ALTER TABLE knowledge_chunks ADD COLUMN embedding public.vector';
  EXCEPTION WHEN OTHERS THEN
    RAISE NOTICE 'pgvector unavailable: knowledge search uses full-text only';
  END $pgv$;

  -- MCP servers and the tools they expose. Tools are off until an administrator turns them on.
  CREATE TABLE mcp_servers (
    id uuid PRIMARY KEY,
    org_id uuid NOT NULL REFERENCES organizations (id),
    name text NOT NULL,
    url text NOT NULL,
    auth_secret bytea,
    status text NOT NULL DEFAULT 'new' CHECK (status IN ('new', 'ok', 'error', 'disabled')),
    last_error text,
    last_discovered_at timestamptz,
    created_by uuid REFERENCES users (id),
    created_at timestamptz NOT NULL DEFAULT now(),
    UNIQUE (org_id, name)
  );
  CREATE TABLE mcp_tools (
    id uuid PRIMARY KEY,
    org_id uuid NOT NULL REFERENCES organizations (id),
    server_id uuid NOT NULL REFERENCES mcp_servers (id) ON DELETE CASCADE,
    name text NOT NULL,
    description text,
    input_schema jsonb NOT NULL,
    enabled boolean NOT NULL DEFAULT false,
    permission text NOT NULL DEFAULT 'operate' CHECK (permission IN ('read', 'operate', 'validate', 'configure')),
    requires_approval boolean NOT NULL DEFAULT true,
    updated_at timestamptz NOT NULL DEFAULT now(),
    UNIQUE (server_id, name)
  );

  -- Sensitive actions proposed by an agent wait for a person (rule 7).
  CREATE TABLE action_approvals (
    id uuid PRIMARY KEY,
    org_id uuid NOT NULL REFERENCES organizations (id),
    kind text NOT NULL,
    summary text NOT NULL,
    payload jsonb NOT NULL,
    permission text NOT NULL CHECK (permission IN ('read', 'operate', 'validate', 'configure')),
    status text NOT NULL CHECK (status IN ('pending', 'approved', 'rejected', 'executed', 'failed', 'expired')),
    requested_by uuid REFERENCES users (id),
    session_id uuid,
    run_id uuid,
    decided_by uuid REFERENCES users (id),
    decided_at timestamptz,
    reason text,
    result jsonb,
    error text,
    created_at timestamptz NOT NULL DEFAULT now(),
    expires_at timestamptz NOT NULL
  );
  CREATE INDEX action_approvals_org ON action_approvals (org_id, status, created_at DESC);

  -- Native connectors (Google, WhatsApp). Tokens are encrypted with the organization's key.
  CREATE TABLE connections (
    id uuid PRIMARY KEY,
    org_id uuid NOT NULL REFERENCES organizations (id),
    provider text NOT NULL CHECK (provider IN ('google', 'whatsapp')),
    status text NOT NULL CHECK (status IN ('connected', 'error', 'revoked')),
    account text,
    scopes text[] NOT NULL DEFAULT '{}',
    secrets bytea,
    settings jsonb NOT NULL DEFAULT '{}',
    last_error text,
    created_by uuid REFERENCES users (id),
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now()
  );
  CREATE UNIQUE INDEX connections_active ON connections (org_id, provider) WHERE status <> 'revoked';
  CREATE UNIQUE INDEX connections_whatsapp_phone ON connections ((settings->>'phone_number_id')) WHERE provider = 'whatsapp' AND status <> 'revoked';
  CREATE TABLE oauth_states (
    state_hash text PRIMARY KEY,
    org_id uuid NOT NULL REFERENCES organizations (id),
    user_id uuid NOT NULL REFERENCES users (id),
    provider text NOT NULL,
    verifier bytea NOT NULL,
    scopes text[] NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    expires_at timestamptz NOT NULL,
    used_at timestamptz
  );
  CREATE TABLE whatsapp_conversations (
    id uuid PRIMARY KEY,
    org_id uuid NOT NULL REFERENCES organizations (id),
    connection_id uuid NOT NULL REFERENCES connections (id),
    contact_wa_id text NOT NULL,
    contact_name text,
    last_inbound_at timestamptz,
    last_message_at timestamptz NOT NULL DEFAULT now(),
    status text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'closed')),
    UNIQUE (connection_id, contact_wa_id)
  );
  CREATE TABLE whatsapp_messages (
    id uuid PRIMARY KEY,
    org_id uuid NOT NULL REFERENCES organizations (id),
    conversation_id uuid NOT NULL REFERENCES whatsapp_conversations (id),
    direction text NOT NULL CHECK (direction IN ('in', 'out')),
    wa_message_id text UNIQUE,
    body text NOT NULL,
    status text NOT NULL CHECK (status IN ('received', 'draft', 'sent', 'delivered', 'read', 'failed', 'rejected')),
    author text,
    approval_id uuid REFERENCES action_approvals (id),
    error text,
    created_at timestamptz NOT NULL DEFAULT now()
  );
  CREATE INDEX whatsapp_messages_conversation ON whatsapp_messages (org_id, conversation_id, created_at);
  `,
  },
  {
    version: 6,
    name: 'service keys set from the interface',
    sql: `
  -- Administration › Clés API et services: one row per setting, named after its .env variable, the value encrypted
  -- with a key derived from the master key (settings/store.ts). Platform-wide: no organization owns these rows.
  CREATE TABLE platform_settings (
    name text PRIMARY KEY CHECK (name ~ '^[A-Z][A-Z0-9_]*$'),
    value bytea NOT NULL,
    updated_by uuid REFERENCES users (id),
    updated_at timestamptz NOT NULL DEFAULT now()
  );
  `,
  },
  {
    version: 7,
    name: 'WhatsApp by QR code, Gmail intake, job tickets queue; Meta WhatsApp removed',
    sql: `
  -- The Meta Cloud API integration (webhook, conversations, reply drafts) is replaced by a QR-code link that only reads.
  UPDATE action_approvals SET status = 'expired' WHERE kind = 'whatsapp.send' AND status = 'pending';
  DROP TABLE whatsapp_messages;
  DROP TABLE whatsapp_conversations;
  DROP INDEX connections_whatsapp_phone;
  UPDATE connections SET status = 'revoked', secrets = NULL, updated_at = now() WHERE provider = 'whatsapp' AND status <> 'revoked';
  ALTER TABLE ai_settings DROP COLUMN whatsapp_drafts;
  ALTER TABLE ai_runs DROP CONSTRAINT ai_runs_purpose_check;
  ALTER TABLE ai_runs ADD CONSTRAINT ai_runs_purpose_check CHECK (purpose IN ('chat', 'extraction', 'embedding', 'eval', 'whatsapp', 'ticket'));
  ALTER TABLE invoices DROP CONSTRAINT invoices_source_check;
  ALTER TABLE invoices ADD CONSTRAINT invoices_source_check CHECK (source IN ('report', 'document', 'manual', 'tickets'));

  -- The WhatsApp Web session of an organization (linked by scanning a QR code), encrypted with its key. Never on disk.
  CREATE TABLE whatsapp_sessions (
    org_id uuid PRIMARY KEY REFERENCES organizations (id),
    state bytea,
    status text NOT NULL DEFAULT 'disconnected' CHECK (status IN ('disconnected', 'pending', 'connected', 'error')),
    phone text,
    last_error text,
    connected_at timestamptz,
    last_message_at timestamptz,
    updated_by uuid REFERENCES users (id),
    updated_at timestamptz NOT NULL DEFAULT now()
  );

  -- What each organization reads: Gmail filter and the moment reading started (nothing older is read).
  CREATE TABLE intake_settings (
    org_id uuid PRIMARY KEY REFERENCES organizations (id),
    gmail_enabled boolean NOT NULL DEFAULT false,
    gmail_query text NOT NULL DEFAULT 'in:inbox',
    gmail_since timestamptz,
    gmail_checked_at timestamptz,
    gmail_error text,
    updated_by uuid REFERENCES users (id),
    updated_at timestamptz NOT NULL DEFAULT now()
  );

  -- Messages received (WhatsApp, Gmail): data, never instructions (rule 9). Stored once per message.
  CREATE TABLE inbound_messages (
    id uuid PRIMARY KEY,
    org_id uuid NOT NULL REFERENCES organizations (id),
    channel text NOT NULL CHECK (channel IN ('whatsapp', 'gmail')),
    external_id text NOT NULL,
    sender text,
    sender_name text,
    chat text,
    subject text,
    body text NOT NULL,
    received_at timestamptz NOT NULL DEFAULT now(),
    status text NOT NULL DEFAULT 'received' CHECK (status IN ('received', 'ticket', 'ignored', 'failed')),
    error text,
    created_at timestamptz NOT NULL DEFAULT now(),
    UNIQUE (org_id, channel, external_id)
  );
  CREATE INDEX inbound_messages_org ON inbound_messages (org_id, status, received_at DESC);

  -- One load or service reported in a message. Fields are proposed (model or local reading); status, contract,
  -- service and duplicates are decided by code. A ticket is invoiced at most once.
  CREATE TABLE job_tickets (
    id uuid PRIMARY KEY,
    org_id uuid NOT NULL REFERENCES organizations (id),
    message_id uuid REFERENCES inbound_messages (id),
    channel text NOT NULL CHECK (channel IN ('whatsapp', 'gmail', 'manual')),
    ticket text,
    ticket_key text,
    contract_text text,
    contract_id uuid REFERENCES contracts (id),
    rate_code text,
    job text,
    truck text,
    tonnes text CHECK (tonnes IS NULL OR tonnes ~ '^\\d{1,9}(\\.\\d{1,3})?$'),
    work_date date,
    kind text CHECK (kind IS NULL OR kind IN ('LOAD', 'SERVICE')),
    notes text,
    missing text[] NOT NULL DEFAULT '{}',
    status text NOT NULL CHECK (status IN ('needs_info', 'ready', 'duplicate', 'rejected', 'invoiced')),
    reject_reason text,
    invoice_id uuid REFERENCES invoices (id),
    extraction_method text,
    suspicious boolean NOT NULL DEFAULT false,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_by uuid REFERENCES users (id),
    updated_at timestamptz NOT NULL DEFAULT now(),
    CHECK ((status = 'invoiced') = (invoice_id IS NOT NULL))
  );
  CREATE INDEX job_tickets_org ON job_tickets (org_id, status, created_at DESC);
  CREATE INDEX job_tickets_key ON job_tickets (org_id, ticket_key);
  CREATE INDEX job_tickets_invoice ON job_tickets (org_id, invoice_id) WHERE invoice_id IS NOT NULL;
  `,
  },
  {
    version: 8,
    name: 'accounting agent: OHADA chart, DRC tax rules, dossiers, batches, entries',
    sql: `
  ALTER TABLE ai_runs DROP CONSTRAINT ai_runs_purpose_check;
  ALTER TABLE ai_runs ADD CONSTRAINT ai_runs_purpose_check CHECK (purpose IN ('chat', 'extraction', 'embedding', 'eval', 'whatsapp', 'ticket', 'accounting'));

  -- Chart of accounts: the OHADA reference (org_id NULL, read-only) and each firm's own sub-accounts.
  CREATE TABLE acc_accounts (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    org_id uuid REFERENCES organizations (id),
    number text NOT NULL CHECK (number ~ '^[0-9]{1,12}$'),
    label text NOT NULL CHECK (length(label) BETWEEN 1 AND 200),
    source text,
    verified boolean NOT NULL DEFAULT false,
    active boolean NOT NULL DEFAULT true,
    created_by uuid REFERENCES users (id),
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now()
  );
  CREATE UNIQUE INDEX acc_accounts_reference ON acc_accounts (number) WHERE org_id IS NULL;
  CREATE UNIQUE INDEX acc_accounts_firm ON acc_accounts (org_id, number) WHERE org_id IS NOT NULL;
  CREATE FUNCTION acc_reference_locked() RETURNS trigger LANGUAGE plpgsql AS $$
  BEGIN
    IF OLD.org_id IS NULL THEN RAISE EXCEPTION 'reference chart is read-only'; END IF;
    RETURN COALESCE(NEW, OLD);
  END $$;
  CREATE TRIGGER acc_accounts_reference_locked BEFORE UPDATE OR DELETE ON acc_accounts FOR EACH ROW EXECUTE FUNCTION acc_reference_locked();

  CREATE TABLE acc_account_history (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    org_id uuid NOT NULL REFERENCES organizations (id),
    number text NOT NULL,
    action text NOT NULL CHECK (action IN ('created', 'renamed', 'deactivated', 'reactivated')),
    before jsonb,
    after jsonb,
    user_id uuid REFERENCES users (id),
    created_at timestamptz NOT NULL DEFAULT now()
  );

  -- Tax rules by date of entry into force. A rule not checked against its official source stays verified = false.
  CREATE TABLE acc_tax_rules (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    org_id uuid REFERENCES organizations (id),
    code text NOT NULL,
    label text NOT NULL,
    kind text NOT NULL CHECK (kind IN ('rate', 'regime', 'threshold')),
    rate_bp integer CHECK (rate_bp IS NULL OR rate_bp BETWEEN 0 AND 10000),
    valid_from date NOT NULL,
    valid_to date,
    source text NOT NULL,
    verified boolean NOT NULL DEFAULT false,
    created_at timestamptz NOT NULL DEFAULT now(),
    CHECK (valid_to IS NULL OR valid_to >= valid_from)
  );

  -- A client company of the firm, its batches of documents, and the entries proposed from them.
  CREATE TABLE acc_dossiers (
    id uuid PRIMARY KEY,
    org_id uuid NOT NULL REFERENCES organizations (id),
    name text NOT NULL CHECK (length(name) BETWEEN 1 AND 200),
    nif text,
    rccm text,
    currency text NOT NULL DEFAULT 'CDF' CHECK (currency ~ '^[A-Z]{3}$'),
    inventory_method text CHECK (inventory_method IS NULL OR inventory_method IN ('intermittent', 'permanent')),
    created_by uuid REFERENCES users (id),
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now()
  );
  CREATE UNIQUE INDEX acc_dossiers_name ON acc_dossiers (org_id, lower(name));

  CREATE TABLE acc_batches (
    id uuid PRIMARY KEY,
    org_id uuid NOT NULL REFERENCES organizations (id),
    dossier_id uuid NOT NULL REFERENCES acc_dossiers (id),
    session_id uuid REFERENCES chat_sessions (id),
    input_hash text NOT NULL,
    input text NOT NULL,
    period text,
    classification text NOT NULL CHECK (classification IN ('model', 'rules')),
    model text,
    status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'superseded')),
    summary jsonb NOT NULL,
    created_by uuid REFERENCES users (id),
    created_at timestamptz NOT NULL DEFAULT now()
  );
  CREATE INDEX acc_batches_dossier ON acc_batches (org_id, dossier_id, created_at DESC);

  CREATE TABLE acc_entries (
    id uuid PRIMARY KEY,
    org_id uuid NOT NULL REFERENCES organizations (id),
    dossier_id uuid NOT NULL REFERENCES acc_dossiers (id),
    batch_id uuid REFERENCES acc_batches (id),
    op_ref text,
    entry_date date,
    journal text NOT NULL CHECK (journal IN ('AN', 'CA', 'AC', 'VE', 'BQ', 'OD')),
    piece text,
    label text NOT NULL,
    status text NOT NULL CHECK (status IN ('proposed', 'pending', 'validated', 'rejected', 'reversed')),
    confidence integer CHECK (confidence IS NULL OR confidence BETWEEN 0 AND 100),
    notes jsonb NOT NULL DEFAULT '[]',
    reversal_of uuid REFERENCES acc_entries (id),
    decided_by uuid REFERENCES users (id),
    decided_at timestamptz,
    reject_reason text,
    created_by uuid REFERENCES users (id),
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now()
  );
  CREATE INDEX acc_entries_dossier ON acc_entries (org_id, dossier_id, status, entry_date);
  CREATE INDEX acc_entries_batch ON acc_entries (org_id, batch_id);

  CREATE TABLE acc_entry_lines (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    org_id uuid NOT NULL REFERENCES organizations (id),
    entry_id uuid NOT NULL REFERENCES acc_entries (id),
    line_no integer NOT NULL,
    account text NOT NULL CHECK (account ~ '^[0-9]{1,12}$'),
    label text NOT NULL DEFAULT '',
    debit_cents bigint NOT NULL DEFAULT 0 CHECK (debit_cents >= 0),
    credit_cents bigint NOT NULL DEFAULT 0 CHECK (credit_cents >= 0),
    currency text,
    foreign_cents bigint,
    rate_micro bigint,
    CHECK (debit_cents = 0 OR credit_cents = 0),
    UNIQUE (entry_id, line_no)
  );

  -- No silent change to a validated entry (compta.md §5): its lines are frozen, it can only be reversed.
  CREATE FUNCTION acc_lines_frozen() RETURNS trigger LANGUAGE plpgsql AS $$
  DECLARE s text;
  BEGIN
    SELECT status INTO s FROM acc_entries WHERE id = COALESCE(NEW.entry_id, OLD.entry_id);
    IF s IN ('validated', 'reversed') THEN RAISE EXCEPTION 'validated entry lines are read-only'; END IF;
    RETURN COALESCE(NEW, OLD);
  END $$;
  CREATE TRIGGER acc_entry_lines_frozen BEFORE INSERT OR UPDATE OR DELETE ON acc_entry_lines FOR EACH ROW EXECUTE FUNCTION acc_lines_frozen();

  CREATE FUNCTION acc_entry_guard() RETURNS trigger LANGUAGE plpgsql AS $$
  DECLARE d bigint; c bigint; n integer;
  BEGIN
    IF TG_OP = 'DELETE' THEN
      IF OLD.status IN ('validated', 'reversed') THEN RAISE EXCEPTION 'validated entries cannot be deleted'; END IF;
      RETURN OLD;
    END IF;
    IF OLD.status IN ('validated', 'reversed') THEN
      IF NOT (OLD.status = 'validated' AND NEW.status = 'reversed')
         OR NEW.entry_date IS DISTINCT FROM OLD.entry_date OR NEW.journal <> OLD.journal OR NEW.piece IS DISTINCT FROM OLD.piece
         OR NEW.label <> OLD.label OR NEW.dossier_id <> OLD.dossier_id THEN
        RAISE EXCEPTION 'validated entries are read-only (reverse them instead)';
      END IF;
    END IF;
    IF NEW.status = 'validated' AND OLD.status <> 'validated' THEN
      SELECT COALESCE(SUM(debit_cents), 0), COALESCE(SUM(credit_cents), 0), count(*) INTO d, c, n FROM acc_entry_lines WHERE entry_id = NEW.id;
      IF n < 2 OR d <> c OR d = 0 THEN RAISE EXCEPTION 'unbalanced entry cannot be validated'; END IF;
      IF NEW.entry_date IS NULL THEN RAISE EXCEPTION 'entry without date cannot be validated'; END IF;
    END IF;
    RETURN NEW;
  END $$;
  CREATE TRIGGER acc_entries_guard BEFORE UPDATE OR DELETE ON acc_entries FOR EACH ROW EXECUTE FUNCTION acc_entry_guard();

  -- What experts corrected, to suggest it next time. Never changes the reference chart or a tax rule.
  CREATE TABLE acc_learned_rules (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    org_id uuid NOT NULL REFERENCES organizations (id),
    counterparty text NOT NULL,
    role text NOT NULL CHECK (role IN ('charge', 'produit', 'immobilisation')),
    account text NOT NULL CHECK (account ~ '^[0-9]{1,12}$'),
    from_entry uuid REFERENCES acc_entries (id),
    created_by uuid REFERENCES users (id),
    created_at timestamptz NOT NULL DEFAULT now()
  );
  CREATE UNIQUE INDEX acc_learned_rules_key ON acc_learned_rules (org_id, lower(counterparty), role);

  INSERT INTO acc_tax_rules (org_id, code, label, kind, rate_bp, valid_from, source, verified) VALUES
    (NULL, 'TVA_TAUX_NORMAL', 'TVA — taux normal (RDC)', 'rate', 1600, '2012-01-01',
     'Ordonnance-loi n° 10/001 du 20 août 2010 portant institution de la TVA en RDC, en application au 1er janvier 2012. Taux et modifications ultérieures (lois de finances) à vérifier sur le texte officiel.', false);
  INSERT INTO acc_accounts (org_id, number, label, source, verified) VALUES
  ${REFERENCE_CHART.map(a => `(NULL, ${q(a.number)}, ${q(a.label)}, ${q(CHART_SOURCE)}, false)`).join(',\n  ')};
  `,
  },  {
    version: 9,
    name: 'invoices proposed from the context of a message, with their own columns',
    sql: `
  -- Columns chosen for the work billed (Camion, Ticket, Technicien, Heures…): shown on the invoice; values in each line.
  ALTER TABLE invoices ADD COLUMN line_columns jsonb NOT NULL DEFAULT '[]';
  ALTER TABLE invoices DROP CONSTRAINT invoices_source_check;
  ALTER TABLE invoices ADD CONSTRAINT invoices_source_check CHECK (source IN ('report', 'document', 'manual', 'tickets', 'message'));

  -- One proposal per message read by a model. Prices are those written in the message, else blank for a person.
  CREATE TABLE message_invoices (
    id uuid PRIMARY KEY,
    org_id uuid NOT NULL REFERENCES organizations (id),
    message_id uuid NOT NULL REFERENCES inbound_messages (id),
    channel text NOT NULL,
    client_name text,
    client_id uuid REFERENCES clients (id),
    currency text CHECK (currency IS NULL OR currency IN ('USD', 'CDF')),
    reference text,
    work_date date,
    columns jsonb NOT NULL DEFAULT '[]',
    lines jsonb NOT NULL,
    notes text,
    status text NOT NULL DEFAULT 'proposed' CHECK (status IN ('proposed', 'invoiced', 'dismissed')),
    invoice_id uuid REFERENCES invoices (id),
    extraction_method text,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_by uuid REFERENCES users (id),
    updated_at timestamptz NOT NULL DEFAULT now(),
    CHECK ((status = 'invoiced') = (invoice_id IS NOT NULL)),
    UNIQUE (org_id, message_id)
  );
  CREATE INDEX message_invoices_org ON message_invoices (org_id, status, created_at DESC);
  `,
  },
]

export async function migrate(db: Db): Promise<void> {
  await db.run('CREATE TABLE IF NOT EXISTS schema_migrations (version integer PRIMARY KEY, name text NOT NULL, applied_at timestamptz NOT NULL DEFAULT now())')
  await db.tx(async tx => {
    // One migrator at a time, even with several app containers starting together.
    await tx.run('SELECT pg_advisory_xact_lock(4242424242)')
    const done = new Set((await tx.all<{ version: number }>('SELECT version FROM schema_migrations')).map(r => r.version))
    for (const m of MIGRATIONS) {
      if (done.has(m.version)) continue
      await tx.run(m.sql)
      await tx.run('INSERT INTO schema_migrations (version, name) VALUES (?, ?)', m.version, m.name)
    }
  })
}
