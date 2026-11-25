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
  role TEXT NOT NULL CHECK (role IN ('owner','seller','superadmin')),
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
-- Perfil: telefone e fotografia de identificação. A fotografia fica numa tabela à parte,
-- para não ser lida em cada pedido; photo_tag muda sempre que a fotografia muda (serve de versão no endereço).
ALTER TABLE users ADD COLUMN IF NOT EXISTS phone TEXT;
ALTER TABLE users ADD COLUMN IF NOT EXISTS photo_tag TEXT;
CREATE TABLE IF NOT EXISTS user_photos (
  user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  mime TEXT NOT NULL,
  data BYTEA NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
-- Histórico por ficha (carro, cliente, processo): quem fez o quê e quando.
CREATE TABLE IF NOT EXISTS history (
  id SERIAL PRIMARY KEY,
  entity TEXT NOT NULL,
  entity_id INTEGER NOT NULL,
  user_id INTEGER,
  detail TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_history_entity ON history(entity, entity_id, id);
-- Estoque. situation = onde o carro está; availability = se pode ser vendido (muda com os processos de venda).
CREATE TABLE IF NOT EXISTS cars (
  id SERIAL PRIMARY KEY,
  brand TEXT NOT NULL,
  model TEXT NOT NULL,
  version TEXT,
  year INTEGER,
  color TEXT,
  plate TEXT,
  vin TEXT,
  km INTEGER,
  price INTEGER NOT NULL,
  notes TEXT,
  situation TEXT NOT NULL DEFAULT 'transporte' CHECK (situation IN ('transporte','preparacao','pronto','entregue')),
  availability TEXT NOT NULL DEFAULT 'disponivel' CHECK (availability IN ('disponivel','financiamento','vendido','entregue')),
  arrival_date DATE,
  ready_date DATE,
  created_by INTEGER,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_cars_plate ON cars(plate) WHERE plate IS NOT NULL;
-- Fotografias de cada carro: a imagem e uma miniatura para as listas. A capa é a de menor posição.
CREATE TABLE IF NOT EXISTS car_photos (
  id SERIAL PRIMARY KEY,
  car_id INTEGER NOT NULL REFERENCES cars(id) ON DELETE CASCADE,
  position INTEGER NOT NULL DEFAULT 0,
  data BYTEA NOT NULL,
  thumb BYTEA NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_car_photos_car ON car_photos(car_id, position, id);
-- Leads e clientes (a mesma ficha em duas fases). O segundo titular é outra linha, ligada ao primeiro por second_of.
CREATE TABLE IF NOT EXISTS clients (
  id SERIAL PRIMARY KEY,
  seller_id INTEGER NOT NULL REFERENCES users(id),
  stage TEXT NOT NULL DEFAULT 'lead' CHECK (stage IN ('lead','cliente')),
  second_of INTEGER REFERENCES clients(id) ON DELETE CASCADE,
  name TEXT NOT NULL DEFAULT '',
  phone TEXT,
  email TEXT,
  housing TEXT,
  years_pt INTEGER,
  years_company INTEGER,
  contract TEXT,
  income INTEGER,
  rent INTEGER,
  max_down INTEGER,
  max_installment INTEGER,
  has_second BOOLEAN NOT NULL DEFAULT FALSE,
  consent_at TIMESTAMPTZ,
  consent_by INTEGER,
  archived_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_clients_seller ON clients(seller_id);
CREATE INDEX IF NOT EXISTS idx_clients_second ON clients(second_of);
-- Documentos de cada titular. O ficheiro fica guardado em pedaços (doc_chunks), enviados e lidos um a um.
CREATE TABLE IF NOT EXISTS client_docs (
  id SERIAL PRIMARY KEY,
  client_id INTEGER NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
  kind TEXT NOT NULL,
  name TEXT NOT NULL,
  mime TEXT,
  size INTEGER NOT NULL,
  chunks INTEGER NOT NULL,
  complete BOOLEAN NOT NULL DEFAULT FALSE,
  uploaded_by INTEGER,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_client_docs_client ON client_docs(client_id, kind);
CREATE TABLE IF NOT EXISTS doc_chunks (
  doc_id INTEGER NOT NULL REFERENCES client_docs(id) ON DELETE CASCADE,
  seq INTEGER NOT NULL,
  data BYTEA NOT NULL,
  PRIMARY KEY (doc_id, seq)
);
-- Liberações: um cliente de um vendedor fica também acessível a outro vendedor.
CREATE TABLE IF NOT EXISTS client_grants (
  client_id INTEGER NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
  seller_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  granted_by INTEGER,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (client_id, seller_id)
);
-- Retenção: os documentos de um cliente são apagados 6 meses depois de o último processo fechar.
ALTER TABLE clients ADD COLUMN IF NOT EXISTS retention_until TIMESTAMPTZ;
ALTER TABLE clients ADD COLUMN IF NOT EXISTS purged_at TIMESTAMPTZ;
-- Processos de venda: um cliente ligado a um carro. Enquanto está ativo, o carro fica travado.
CREATE TABLE IF NOT EXISTS processes (
  id SERIAL PRIMARY KEY,
  car_id INTEGER NOT NULL REFERENCES cars(id),
  client_id INTEGER NOT NULL REFERENCES clients(id),
  seller_id INTEGER NOT NULL REFERENCES users(id),
  kind TEXT NOT NULL DEFAULT 'financiamento' CHECK (kind IN ('financiamento','pronto')),
  status TEXT NOT NULL DEFAULT 'aguardar' CHECK (status IN ('aguardar','tramite','analise','aprovacao','aprovado','reprovado','entregue','cancelado')),
  reason TEXT,
  delivery_date DATE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  status_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  closed_at TIMESTAMPTZ
);
-- A trava: no máximo um processo ativo por carro e por cliente, garantido pela própria base de dados.
CREATE UNIQUE INDEX IF NOT EXISTS idx_process_car_active ON processes(car_id) WHERE status IN ('aguardar','tramite','analise','aprovacao','aprovado');
CREATE UNIQUE INDEX IF NOT EXISTS idx_process_client_active ON processes(client_id) WHERE status IN ('aguardar','tramite','analise','aprovacao','aprovado');
CREATE INDEX IF NOT EXISTS idx_process_seller ON processes(seller_id);
-- Mais dados do carro, fotografias padrão (slot) e documentos do carro (só para o proprietário).
-- O preço do carro é o sugerido pelo proprietário. Cada vendedor pode ter o seu preço por carro e a sua ligação pública
-- (página sem a marca do stand, com o nome e o contacto do vendedor).
CREATE TABLE IF NOT EXISTS car_offers (
  seller_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  car_id INTEGER NOT NULL REFERENCES cars(id) ON DELETE CASCADE,
  price INTEGER,
  token TEXT NOT NULL UNIQUE,
  PRIMARY KEY (seller_id, car_id)
);
ALTER TABLE users ADD COLUMN IF NOT EXISTS share_token TEXT; -- página pública do vendedor, com todos os carros disponíveis aos preços dele
-- Ligação pública de cada carro (para partilhar por WhatsApp): um código impossível de adivinhar.
ALTER TABLE cars ADD COLUMN IF NOT EXISTS share_token TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS idx_cars_share ON cars(share_token) WHERE share_token IS NOT NULL;
ALTER TABLE cars ADD COLUMN IF NOT EXISTS fuel TEXT;
ALTER TABLE cars ADD COLUMN IF NOT EXISTS gearbox TEXT;
ALTER TABLE car_photos ADD COLUMN IF NOT EXISTS slot TEXT;
CREATE TABLE IF NOT EXISTS car_docs (
  id SERIAL PRIMARY KEY,
  car_id INTEGER NOT NULL REFERENCES cars(id) ON DELETE CASCADE,
  kind TEXT NOT NULL,
  name TEXT NOT NULL,
  mime TEXT,
  size INTEGER NOT NULL,
  chunks INTEGER NOT NULL,
  complete BOOLEAN NOT NULL DEFAULT FALSE,
  uploaded_by INTEGER,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_car_docs_car ON car_docs(car_id, kind);
CREATE TABLE IF NOT EXISTS car_doc_chunks (
  doc_id INTEGER NOT NULL REFERENCES car_docs(id) ON DELETE CASCADE,
  seq INTEGER NOT NULL,
  data BYTEA NOT NULL,
  PRIMARY KEY (doc_id, seq)
);
-- Metas e comissões: cada vendedor tem a sua meta mensal e a sua regra de comissão (não há regra geral do stand).
ALTER TABLE users ADD COLUMN IF NOT EXISTS goal_cars INTEGER;
ALTER TABLE users ADD COLUMN IF NOT EXISTS commission_type TEXT;
ALTER TABLE users ADD COLUMN IF NOT EXISTS commission_value DOUBLE PRECISION;
-- A comissão de cada venda fica gravada no momento da aprovação, para não mudar se a regra mudar depois.
ALTER TABLE processes ADD COLUMN IF NOT EXISTS commission INTEGER;
ALTER TABLE processes ADD COLUMN IF NOT EXISTS commission_paid_at TIMESTAMPTZ;
ALTER TABLE processes ADD COLUMN IF NOT EXISTS commission_paid_by INTEGER;
ALTER TABLE processes ADD COLUMN IF NOT EXISTS sold_at TIMESTAMPTZ; -- quando a venda foi aprovada (para os números do painel)
-- Definições do stand (nome, contactos), em pares chave → valor.
CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
-- Códigos de registo de proprietário (gerados pelo super admin, valem uma vez). Só o hash é guardado.
CREATE TABLE IF NOT EXISTS owner_codes (
  id SERIAL PRIMARY KEY,
  code_hash TEXT NOT NULL UNIQUE,
  created_by INTEGER,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at TIMESTAMPTZ NOT NULL,
  used_at TIMESTAMPTZ,
  used_by INTEGER
);
-- Super admin: conta da Arvenoq acima do proprietário, invisível para o stand. Bases criadas antes
-- tinham o CHECK só com 'owner' e 'seller'; troca-se uma única vez.
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'users'::regclass AND contype = 'c'
                 AND pg_get_constraintdef(oid) LIKE '%superadmin%') THEN
    ALTER TABLE users DROP CONSTRAINT IF EXISTS users_role_check;
    ALTER TABLE users ADD CONSTRAINT users_role_check CHECK (role IN ('owner','seller','superadmin'));
  END IF;
END $$;
`;

const SCHEMA_VERSION = require('node:crypto').createHash('sha1').update(SCHEMA).digest('hex').slice(0, 12);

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
      // Aplicar o esquema demora (várias tabelas e alterações): só se faz quando a versão guardada é diferente da deste código.
      const current = await impl.query(`SELECT value FROM settings WHERE key = 'schema_version'`).then((r) => r[0] && r[0].value, () => null);
      if (current !== SCHEMA_VERSION) {
        await impl.exec(SCHEMA);
        await impl.query(`INSERT INTO settings (key, value) VALUES ('schema_version', $1) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`, [SCHEMA_VERSION]);
      }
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
