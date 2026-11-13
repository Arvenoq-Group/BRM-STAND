'use strict';
// Base de dados Postgres.
//   Com DATABASE_URL  → liga a um Postgres real (Supabase, Neon…). É o modo de produção.
//   Sem DATABASE_URL  → Postgres embutido (PGlite), só para desenvolvimento e testes no computador.

const path = require('node:path');

const SCHEMA = `
CREATE TABLE IF NOT EXISTS users (
  id SERIAL PRIMARY KEY,
  name TEXT NOT NULL,
  email TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('owner','seller')),
  active BOOLEAN NOT NULL DEFAULT TRUE,
  must_change_password BOOLEAN NOT NULL DEFAULT FALSE,
  last_login_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at TIMESTAMPTZ NOT NULL,
  last_seen_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);
CREATE TABLE IF NOT EXISTS audit (
  id SERIAL PRIMARY KEY,
  user_id INTEGER,
  action TEXT NOT NULL,
  detail TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_audit_action ON audit(action, id);
-- Limites de tentativas. Ficam na base de dados porque na Vercel não há memória partilhada entre pedidos.
CREATE TABLE IF NOT EXISTS rate_limits (
  key TEXT PRIMARY KEY,
  count INTEGER NOT NULL,
  window_start TIMESTAMPTZ NOT NULL
);
CREATE TABLE IF NOT EXISTS login_failures (
  account TEXT PRIMARY KEY,
  count INTEGER NOT NULL,
  last_at TIMESTAMPTZ NOT NULL
);
`;

class DbConfigError extends Error {}

async function connectPg() {
  const { Pool } = require('pg');
  const url = new URL(process.env.DATABASE_URL);
  url.searchParams.delete('sslmode'); // o TLS é decidido aqui em baixo, não pela URL
  // TLS sempre ligado e com verificação do certificado. O Supabase usa uma autoridade própria:
  // cole o certificado dela em DATABASE_CA_CERT, ou defina PG_SSL_NO_VERIFY=1 para cifrar sem verificar.
  const local = ['localhost', '127.0.0.1'].includes(url.hostname);
  const ca = process.env.DATABASE_CA_CERT ? process.env.DATABASE_CA_CERT.replace(/\\n/g, '\n') : undefined;
  const ssl = local || process.env.PG_SSL === 'off' ? false : { rejectUnauthorized: process.env.PG_SSL_NO_VERIFY !== '1', ca };
  const pool = new Pool({ connectionString: url.toString(), ssl, max: Number(process.env.PG_POOL_MAX || 3), idleTimeoutMillis: 10000, connectionTimeoutMillis: 8000 });
  pool.on('error', (e) => console.error('pg pool:', e.message));
  const rows = (r) => r.rows;
  return {
    kind: 'postgres',
    query: (sql, params) => pool.query(sql, params).then(rows),
    exec: (sql) => pool.query(sql),
    async tx(fn) {
      const c = await pool.connect();
      try {
        await c.query('BEGIN');
        const out = await fn((sql, params) => c.query(sql, params).then(rows));
        await c.query('COMMIT');
        return out;
      } catch (e) { await c.query('ROLLBACK').catch(() => {}); throw e; }
      finally { c.release(); }
    },
  };
}

async function connectEmbedded() {
  if (process.env.VERCEL || process.env.NODE_ENV === 'production') {
    throw new DbConfigError('Base de dados não configurada: defina DATABASE_URL nas variáveis de ambiente.');
  }
  // Carregado de forma dinâmica para não ser empacotado no deploy.
  const { PGlite } = await import(['@electric-sql', 'pglite'].join('/'));
  const dir = process.env.DATA_DIR === ':memory:' ? undefined : path.resolve(process.env.DATA_DIR || path.join(__dirname, '..', 'data'), 'pg');
  if (dir) require('node:fs').mkdirSync(path.dirname(dir), { recursive: true });
  const db = new PGlite(dir);
  const rows = (r) => r.rows;
  return {
    kind: 'embutida',
    query: (sql, params) => db.query(sql, params).then(rows),
    exec: (sql) => db.exec(sql),
    tx: (fn) => db.transaction((t) => fn((sql, params) => t.query(sql, params).then(rows))),
  };
}

// Uma ligação por processo, criada no primeiro pedido; o esquema é garantido nesse momento.
let ready;
function db() {
  if (!ready) {
    ready = (async () => {
      const impl = await (process.env.DATABASE_URL ? connectPg() : connectEmbedded());
      await impl.exec(SCHEMA);
      return impl;
    })();
    ready.catch(() => { ready = null; }); // uma falha de ligação não fica guardada para sempre
  }
  return ready;
}

/** Executa uma consulta e devolve as linhas. */
const q = async (sql, params) => (await db()).query(sql, params);
/** Uma linha (ou undefined). */
const one = async (sql, params) => (await q(sql, params))[0];
/** Transação: fn recebe uma função de consulta ligada à transação. */
const tx = async (fn) => (await db()).tx(fn);

module.exports = { db, q, one, tx, DbConfigError };
