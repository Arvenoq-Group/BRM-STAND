'use strict';
// Base do servidor: validação, palavras-passe, sessões, limites de tentativas e encaminhamento de pedidos.
// Não depende de onde corre: recebe um pedido neutro e devolve uma resposta neutra.
// Os adaptadores (src/http.js) ligam isto ao servidor local e à função da Vercel.

const crypto = require('node:crypto');
const { q, one, DbConfigError } = require('./db');
const { can } = require('./permissions');

const ON_VERCEL = !!process.env.VERCEL;
const config = {
  port: Number(process.env.PORT || 7001),
  // Na Vercel o tráfego é sempre HTTPS. Fora dela, COOKIE_SECURE=1 é obrigatório em produção.
  cookieSecure: ON_VERCEL || process.env.COOKIE_SECURE === '1',
  // Número de proxies de confiança à frente do app quando corre num servidor próprio (0 = ligação direta).
  trustProxy: Math.max(0, Math.floor(Number(process.env.TRUST_PROXY) || 0)),
  onVercel: ON_VERCEL,
  setupToken: process.env.SETUP_TOKEN || '', // código exigido na configuração inicial
  cronSecret: process.env.CRON_SECRET || '',  // autoriza a rotina diária (na Vercel, enviado pelo agendador)
  standName: 'BRM Automóveis',
  sessionDays: 30,     // duração máxima de uma sessão
  sessionIdleDays: 7,  // termina antes se não for usada durante este tempo
  maxJson: 200 * 1024,
};
if (process.env.NODE_ENV === 'production' && !config.cookieSecure) {
  throw new Error('Em produção é obrigatório COOKIE_SECURE=1 (o app tem de estar atrás de HTTPS).');
}

const audit = (userId, action, detail = null) =>
  q('INSERT INTO audit (user_id, action, detail) VALUES ($1,$2,$3)', [userId ?? null, action, detail]);

/** Regista um acontecimento na ficha de um carro, cliente ou processo. `run` permite usar uma transação. */
const history = (entity, entityId, userId, detail, run = q) =>
  run('INSERT INTO history (entity, entity_id, user_id, detail) VALUES ($1,$2,$3,$4)', [entity, entityId, userId ?? null, detail]);
// O nome do super admin nunca sai no histórico: o acontecimento fica, sem autor (como os automáticos).
const historyOf = (entity, entityId) =>
  q(`SELECT h.id, h.detail, h.created_at AS "createdAt", CASE WHEN u.role = 'superadmin' THEN NULL ELSE u.name END AS "userName"
     FROM history h LEFT JOIN users u ON u.id = h.user_id WHERE h.entity = $1 AND h.entity_id = $2 ORDER BY h.id DESC LIMIT 100`, [entity, entityId]);

// ---------------------------------------------------------------- erros e validação
class HttpError extends Error {
  constructor(status, message, code) { super(message); this.status = status; this.code = code; }
}
const bad = (m) => new HttpError(400, m);

function str(v, max, { required = false, label = 'Campo' } = {}) {
  if (v === undefined || v === null) v = '';
  if (typeof v !== 'string' && typeof v !== 'number') throw bad(`${label} inválido.`);
  v = String(v).trim();
  if (required && !v) throw bad(`${label} é obrigatório.`);
  if (v.length > max) throw bad(`${label} é demasiado longo (máx. ${max}).`);
  return v || null;
}
function emailOf(v) {
  const e = str(v, 200, { required: true, label: 'E-mail' }).toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e)) throw bad('E-mail inválido.');
  return e;
}
function passwordOf(v) {
  if (typeof v !== 'string' || v.length < 8) throw bad('A palavra-passe precisa de pelo menos 8 caracteres.');
  if (v.length > 200) throw bad('A palavra-passe é demasiado longa.');
  return v;
}
/** Proprietário ou super admin: quem vê e faz tudo no stand. */
const isOwner = (u) => !!u && (u.role === 'owner' || u.role === 'superadmin');
const isSuper = (u) => !!u && u.role === 'superadmin';
const roleOf = (v) => {
  if (v !== 'owner' && v !== 'seller') throw bad('Perfil inválido.');
  return v;
};

// ---------------------------------------------------------------- palavras-passe
// scrypt assíncrono: o cálculo corre fora do ciclo principal e não trava os outros pedidos.
const scrypt = (pw, salt) => new Promise((resolve, reject) => {
  crypto.scrypt(String(pw), salt, 64, (err, key) => (err ? reject(err) : resolve(key)));
});
async function hashPassword(pw) {
  const salt = crypto.randomBytes(16);
  return `scrypt$${salt.toString('hex')}$${(await scrypt(pw, salt)).toString('hex')}`;
}
async function checkPassword(pw, stored) {
  const [, saltHex, hashHex] = String(stored).split('$');
  if (!saltHex || !hashHex) return false;
  const a = await scrypt(pw, Buffer.from(saltHex, 'hex'));
  const b = Buffer.from(hashHex, 'hex');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}
const sha256 = (s) => crypto.createHash('sha256').update(s).digest('hex');

// ---------------------------------------------------------------- sessões
// Com HTTPS usa o prefixo __Host-, que o navegador só aceita com Secure, Path=/ e sem Domain.
const COOKIE = config.cookieSecure ? '__Host-sid' : 'sid';
const cookieTail = `Path=/; HttpOnly; SameSite=Lax${config.cookieSecure ? '; Secure' : ''}`;

function sessionToken(req) {
  for (const part of String(req.headers.cookie || '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0 && part.slice(0, i).trim() === COOKIE) {
      const sid = part.slice(i + 1).trim();
      return /^[0-9a-f]{64}$/.test(sid) ? sid : null;
    }
  }
  return null;
}
async function createSession(ctx, userId) {
  // Um novo início de sessão neste navegador substitui a sessão que ele trazia.
  const old = sessionToken(ctx.req);
  if (old) await q('DELETE FROM sessions WHERE token_hash = $1', [sha256(old)]);
  const token = crypto.randomBytes(32).toString('hex');
  await q(`INSERT INTO sessions (token_hash, user_id, expires_at) VALUES ($1, $2, now() + $3::int * interval '1 day')`,
    [sha256(token), userId, config.sessionDays]);
  ctx.headers['Set-Cookie'] = `${COOKIE}=${token}; Max-Age=${config.sessionDays * 86400}; ${cookieTail}`;
}
async function clearSession(ctx) {
  const sid = sessionToken(ctx.req);
  if (sid) await q('DELETE FROM sessions WHERE token_hash = $1', [sha256(sid)]);
  ctx.headers['Set-Cookie'] = `${COOKIE}=; Max-Age=0; ${cookieTail}`;
}
async function currentUser(req) {
  const sid = sessionToken(req);
  if (!sid) return null;
  const hash = sha256(sid);
  const row = await one(
    `SELECT u.*, (s.last_seen_at < now() - interval '5 minutes') AS stale
     FROM sessions s JOIN users u ON u.id = s.user_id
     WHERE s.token_hash = $1 AND s.expires_at > now() AND s.last_seen_at > now() - $2::int * interval '1 day' AND u.active`,
    [hash, config.sessionIdleDays]);
  if (!row) return null;
  // Regista a utilização, no máximo de 5 em 5 minutos.
  if (row.stale) await q('UPDATE sessions SET last_seen_at = now() WHERE token_hash = $1', [hash]);
  return row;
}
/** Termina todas as sessões de um utilizador, exceto (opcionalmente) a do pedido atual. `run` permite usar uma transação. */
function revokeSessions(userId, exceptReq = null, run = q) {
  const keep = exceptReq && sessionToken(exceptReq);
  return keep
    ? run('DELETE FROM sessions WHERE user_id = $1 AND token_hash <> $2', [userId, sha256(keep)])
    : run('DELETE FROM sessions WHERE user_id = $1', [userId]);
}

// ---------------------------------------------------------------- limites de tentativas (na base de dados)
/** Limite fixo: no máximo `max` pedidos por janela de 15 minutos. Aplicado por IP, antes de qualquer cálculo pesado. */
async function rateLimit(key, max) {
  const { count } = await one(
    `INSERT INTO rate_limits (key, count, window_start) VALUES ($1, 1, now())
     ON CONFLICT (key) DO UPDATE SET
       count = CASE WHEN rate_limits.window_start < now() - interval '15 minutes' THEN 1 ELSE rate_limits.count + 1 END,
       window_start = CASE WHEN rate_limits.window_start < now() - interval '15 minutes' THEN now() ELSE rate_limits.window_start END
     RETURNING count`, [key]);
  if (count > max) {
    const e = new HttpError(429, 'Demasiados pedidos. Tente de novo dentro de alguns minutos.');
    e.firstOver = count === max + 1; // para registar a ocorrência uma só vez
    throw e;
  }
}
/**
 * Atraso progressivo por conta: depois de 5 falhas seguidas, cada nova tentativa espera 1, 2, 4… até 30 segundos.
 * Quem ataca fica limitado a uma tentativa de 30 em 30 segundos; o dono da conta nunca fica bloqueado mais do que isso.
 */
async function accountDelay(account) {
  const rec = await one(
    `SELECT count, EXTRACT(EPOCH FROM (now() - last_at)) AS age FROM login_failures
     WHERE account = $1 AND last_at > now() - interval '15 minutes'`, [account]);
  if (!rec || rec.count < 5) return;
  const wait = Math.min(2 ** (rec.count - 5), 30) - Number(rec.age);
  if (wait > 0) throw new HttpError(429, `Demasiadas tentativas. Aguarde ${Math.ceil(wait)} segundos e tente de novo.`);
}
async function accountFailed(account) {
  const { count } = await one(
    `INSERT INTO login_failures (account, count, last_at) VALUES ($1, 1, now())
     ON CONFLICT (account) DO UPDATE SET
       count = CASE WHEN login_failures.last_at < now() - interval '15 minutes' THEN 1 ELSE login_failures.count + 1 END,
       last_at = now()
     RETURNING count`, [account]);
  return count;
}
const accountOk = (account) => q('DELETE FROM login_failures WHERE account = $1', [account]);

/** Limpeza ocasional de registos antigos; chamada depois de um início de sessão bem-sucedido. */
async function housekeeping() {
  if (Math.random() > 0.05) return;
  await q(`DELETE FROM sessions WHERE expires_at < now()`);
  await q(`DELETE FROM rate_limits WHERE window_start < now() - interval '1 day'`);
  await q(`DELETE FROM login_failures WHERE last_at < now() - interval '1 day'`);
  await q(`DELETE FROM audit WHERE action IN ('login_failed','login_flood') AND created_at < now() - interval '90 days'`);
}

// ---------------------------------------------------------------- pedidos
const SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'no-referrer',
  ...(config.cookieSecure ? { 'Strict-Transport-Security': 'max-age=31536000; includeSubDomains' } : {}),
  'Content-Security-Policy': "default-src 'self'; img-src 'self' blob: data:; style-src 'self' 'unsafe-inline'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'",
};

/** Resposta que não é JSON (uma fotografia). `cache` é o valor de Cache-Control. */
class Binary {
  constructor(data, type, cache = 'no-store') { this.data = data; this.type = type; this.cache = cache; }
}

// Rotas. Opções: public (sem sessão) · permission (chave da matriz) · allowMustChange (acessível antes de trocar a palavra-passe inicial)
//               · raw (o corpo é um ficheiro em bytes, com este tamanho máximo, em vez de JSON)
const routes = [];
function route(method, pattern, handler, opts = {}) { routes.push({ method, pattern, handler, opts }); }

/** Sessão e permissão válidas neste instante. Devolve o utilizador ou lança o erro certo. */
async function authorize(req, opts) {
  const user = await currentUser(req);
  if (opts.public) return user;
  if (!user) throw new HttpError(401, 'Sessão terminada. Inicie sessão de novo.', 'no_session');
  if (user.must_change_password && !opts.allowMustChange) {
    throw new HttpError(403, 'Defina uma nova palavra-passe antes de continuar.', 'must_change_password');
  }
  if (opts.permission && !can(user, opts.permission)) throw new HttpError(403, 'Não tem permissão para fazer isto.', 'forbidden');
  return user;
}

/**
 * Trata um pedido à API.
 * req = { method, path, query (URLSearchParams), headers (minúsculas), ip, loopback, readBody: async () => objeto }
 * Devolve { status, headers, body }.
 */
async function handleApi(req) {
  const ctx = { req, headers: {}, query: req.query, ip: req.ip };
  const reply = (status, body) => ({
    status, body,
    headers: { ...SECURITY_HEADERS, 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...ctx.headers },
  });
  try {
    const r = routes.find((x) => x.method === req.method && x.pattern.test(req.path));
    if (!r) throw new HttpError(404, 'Rota não encontrada.');
    if (req.method !== 'GET') {
      // Defesa contra CSRF: cabeçalho que formulários de outros sites não conseguem enviar.
      if (req.headers['x-requested-with'] !== 'stand-app') throw new HttpError(403, 'Pedido não autorizado.');
      const type = String(req.headers['content-type'] || 'application/json');
      if (!(r.opts.raw ? /^application\/octet-stream/ : /^application\/json/).test(type)) throw bad('Content-Type inválido.');
    }
    ctx.user = await authorize(req, r.opts); // recusa cedo quem não tem sessão, antes de aceitar o corpo
    if (req.method === 'GET') ctx.body = {};
    else {
      ctx.body = r.opts.raw ? await req.readRaw(r.opts.raw) : await req.readBody();
      // Verifica de novo depois de ler o corpo: o pedido é executado com a sessão e a permissão
      // deste instante, e não com as de quando começou a chegar. (Nas leituras não há corpo: basta a primeira.)
      ctx.user = await authorize(req, r.opts);
    }
    // Para rotas que fazem cálculos demorados (palavras-passe): voltar a validar mesmo antes de gravar.
    ctx.recheck = async () => { ctx.user = await authorize(req, r.opts); return ctx.user; };
    ctx.params = req.path.match(r.pattern).slice(1);
    const out = await r.handler(ctx);
    if (out instanceof Binary) {
      return { status: 200, raw: true, body: out.data,
        headers: { ...SECURITY_HEADERS, 'Content-Type': out.type, 'Cache-Control': out.cache, 'Content-Length': out.data.length, ...ctx.headers } };
    }
    return reply(200, out);
  } catch (e) {
    if (e instanceof HttpError) return reply(e.status, { error: e.message, code: e.code });
    if (e instanceof DbConfigError) return reply(503, { error: e.message, code: 'no_database' });
    console.error(e);
    // Erros de ligação à base de dados: mensagem útil para quem está a configurar, sem expor detalhes.
    const dbDown = /ECONNREFUSED|ENOTFOUND|ETIMEDOUT|certificate|self.signed|password authentication|timeout/i.test(String(e && (e.code || '') + ' ' + e.message));
    return reply(dbDown ? 503 : 500, { error: dbDown ? 'Não foi possível ligar à base de dados. Verifique a configuração.' : 'Erro interno. Tente de novo.' });
  }
}

module.exports = {
  config, audit, history, historyOf, HttpError, bad, str, emailOf, passwordOf, roleOf, isOwner, isSuper,
  hashPassword, checkPassword, createSession, clearSession, currentUser, revokeSessions,
  rateLimit, accountDelay, accountFailed, accountOk, housekeeping,
  SECURITY_HEADERS, Binary, route, handleApi,
};
