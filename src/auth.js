'use strict';
// Módulo 1 — autenticação, utilizadores e permissões.

const crypto = require('node:crypto');
const { q, one, tx } = require('./db');
const {
  config, audit, HttpError, bad, str, emailOf, passwordOf, roleOf, isOwner, isSuper,
  hashPassword, checkPassword, createSession, clearSession, revokeSessions,
  rateLimit, accountDelay, accountFailed, accountOk, housekeeping, route,
} = require('./core');
const { ROLES, SUPER_LABEL, PERMISSIONS, scopesFor } = require('./permissions');
const { photoUrl, phoneOf, standName, getSettings } = require('./profile');
const { ownTerms, ruleText } = require('./commissions');
const { hashCode, issueCode } = require('./owner-codes');

// O super admin chega ao ecrã como proprietário, com a marca superAdmin. Só ele recebe a própria linha:
// para o stand, a conta não existe.
const publicUser = (u) => u && {
  id: u.id, name: u.name, email: u.email, role: u.role === 'superadmin' ? 'owner' : u.role, active: !!u.active,
  ...(u.role === 'superadmin' ? { superAdmin: true } : {}),
  phone: u.phone || null, photo: photoUrl(u),
  goalCars: u.goal_cars ?? null, commissionType: u.commission_type || null, commissionValue: u.commission_value ?? null,
  mustChangePassword: !!u.must_change_password, lastLoginAt: u.last_login_at, createdAt: u.created_at,
};
const userCount = async (run = q) => (await run('SELECT COUNT(*)::int AS n FROM users'))[0].n;

// Alterações à lista de utilizadores correm uma de cada vez (bloqueio da transação),
// para que regras como "primeiro proprietário" e "último proprietário ativo" não tenham corridas.
const lockUsers = (run) => run('SELECT pg_advisory_xact_lock(7001)');

// A configuração inicial só é aceite com o código de instalação (SETUP_TOKEN) ou,
// sem código definido, a partir da própria máquina e sem proxy à frente. Na Vercel é sempre com código.
const setupMode = (req) => (config.setupToken ? 'token' : (req.loopback && !config.trustProxy && !config.onVercel ? 'open' : 'blocked'));
const sameText = (a, b) => {
  const h = (v) => crypto.createHash('sha256').update(String(v)).digest();
  return crypto.timingSafeEqual(h(a), h(b));
};

// Estado inicial do app: há configuração por fazer? quem está em sessão? o que pode fazer?
route('GET', /^\/api\/state$/, async ({ req, user }) => {
  const [count, name, stand] = await Promise.all([userCount(), standName(), user ? getSettings() : null]);
  const setupNeeded = count === 0;
  return {
    standName: name,
    standPhone: stand ? stand.phone : null, // só com sessão: entra na mensagem de partilha dos carros
    setupNeeded,
    setupMode: setupNeeded ? setupMode(req) : null,
    user: publicUser(user),
    permissions: user ? scopesFor(user) : null,
    roles: isSuper(user) ? { ...ROLES, superadmin: SUPER_LABEL } : ROLES,
  };
}, { public: true });

// Configuração inicial: cria o primeiro proprietário. Só funciona enquanto não existir nenhum utilizador.
route('POST', /^\/api\/setup$/, async (ctx) => {
  const { req, body: b } = ctx;
  await rateLimit(`setup|${req.ip}`, 10);
  if ((await userCount()) > 0) throw new HttpError(409, 'A configuração inicial já foi feita.'); // antes de qualquer cálculo
  const mode = setupMode(req);
  if (mode === 'blocked') throw new HttpError(403, 'Configuração inicial bloqueada. Defina SETUP_TOKEN no servidor.');
  if (mode === 'token' && !sameText(b.setupToken || '', config.setupToken)) throw new HttpError(403, 'Código de instalação incorreto.');
  const name = str(b.name, 80, { required: true, label: 'Nome' });
  const email = emailOf(b.email);
  const hash = await hashPassword(passwordOf(b.password));
  const id = await tx(async (run) => {
    await lockUsers(run);
    if ((await userCount(run)) > 0) throw new HttpError(409, 'A configuração inicial já foi feita.');
    return (await run(`INSERT INTO users (name, email, password_hash, role) VALUES ($1,$2,$3,'owner') RETURNING id`, [name, email, hash]))[0].id;
  });
  await audit(id, 'setup', `Configuração inicial: proprietário ${name} criado.`);
  await createSession(ctx, id);
  return { ok: true };
}, { public: true });

// A página /registo só abre enquanto houver um código por usar (não revela mais nada).
route('GET', /^\/api\/register-owner$/, async () =>
  ({ open: !!(await one(`SELECT 1 FROM owner_codes WHERE used_at IS NULL AND expires_at > now() LIMIT 1`)) }), { public: true });

// Registo de proprietário com código de uso único. Público: quem tem o código cria a sua conta.
route('POST', /^\/api\/register-owner$/, async (ctx) => {
  const { req, body: b } = ctx;
  await rateLimit(`register|${req.ip}`, 10);
  const name = str(b.name, 80, { required: true, label: 'Nome' });
  const email = emailOf(b.email);
  const hash = await hashPassword(passwordOf(b.password));
  const invalid = new HttpError(403, 'Código inválido, expirado ou já usado.');
  if (!b.code) throw invalid;
  const id = await tx(async (run) => {
    await lockUsers(run);
    // O código só é gasto se a conta for mesmo criada (tudo na mesma transação).
    const code = (await run(`UPDATE owner_codes SET used_at = now() WHERE code_hash = $1 AND used_at IS NULL AND expires_at > now() RETURNING id`, [hashCode(b.code)]))[0];
    if (!code) throw invalid;
    if ((await run('SELECT 1 FROM users WHERE email = $1', [email])).length) throw new HttpError(409, 'Já existe um utilizador com este e-mail.');
    const uid = (await run(`INSERT INTO users (name, email, password_hash, role) VALUES ($1,$2,$3,'owner') RETURNING id`, [name, email, hash]))[0].id;
    await run('UPDATE owner_codes SET used_by = $1 WHERE id = $2', [uid, code.id]);
    return uid;
  });
  await audit(id, 'owner_registered', `${name} (${email}) criou a conta de proprietário com um código de registo.`);
  await createSession(ctx, id);
  return { ok: true };
}, { public: true });

// Códigos de registo: só o super admin. Para os outros, a rota não existe.
const superOnly = (user) => { if (!isSuper(user)) throw new HttpError(404, 'Rota não encontrada.'); };
route('GET', /^\/api\/owner-codes$/, async ({ user }) => {
  superOnly(user);
  return q(`SELECT o.id, o.created_at AS "createdAt", o.expires_at AS "expiresAt", o.used_at AS "usedAt", u.name AS "usedBy",
              (o.used_at IS NULL AND o.expires_at > now()) AS valid
            FROM owner_codes o LEFT JOIN users u ON u.id = o.used_by ORDER BY o.id DESC LIMIT 20`);
});
route('POST', /^\/api\/owner-codes$/, async ({ user }) => {
  superOnly(user);
  const c = await issueCode(q, user.id);
  await audit(user.id, 'owner_code_created', 'Código de registo de proprietário gerado.');
  return c; // o código só é mostrado agora; na base de dados fica o hash
});
route('DELETE', /^\/api\/owner-codes\/(\d+)$/, async ({ user, params }) => {
  superOnly(user);
  await q('UPDATE owner_codes SET expires_at = now() WHERE id = $1 AND used_at IS NULL', [Number(params[0])]);
  return { ok: true };
});

route('POST', /^\/api\/login$/, async (ctx) => {
  const { req, body: b } = ctx;
  const email = String(b.email || '').trim().toLowerCase().slice(0, 200);
  // 1) Limite por IP, antes de qualquer cálculo: trava força bruta e sobrecarga a partir de um endereço.
  try { await rateLimit(`login|${req.ip}`, 60); }
  catch (e) { if (e.firstOver) await audit(null, 'login_flood', `Demasiadas tentativas de início de sessão a partir de ${req.ip}.`); throw e; }
  // 2) Atraso progressivo por conta: abranda quem tenta adivinhar sem bloquear o dono da conta.
  await accountDelay(email);

  const u = await one('SELECT * FROM users WHERE email = $1', [email]);
  // Mesmo custo de cálculo quando o e-mail não existe, para não revelar quais existem.
  const ok = u ? await checkPassword(b.password || '', u.password_hash) : (await hashPassword('inexistente'), false);
  if (!ok || !u.active) {
    const n = await accountFailed(email);
    // Só se regista para contas que existem (nunca o texto escrito no campo), e sem encher o registo.
    if (u && (n === 1 || n % 5 === 0)) await audit(u.id, 'login_failed', `Tentativa de início de sessão falhada${n > 1 ? ` (${n} seguidas)` : ''}.`);
    throw new HttpError(401, 'E-mail ou palavra-passe incorretos.');
  }
  await accountOk(email);
  await q('UPDATE users SET last_login_at = now() WHERE id = $1', [u.id]);
  await createSession(ctx, u.id);
  await audit(u.id, 'login', 'Sessão iniciada.');
  await housekeeping().catch((e) => console.error('limpeza:', e.message));
  return { ok: true };
}, { public: true });

route('POST', /^\/api\/logout$/, async (ctx) => {
  await clearSession(ctx);
  if (ctx.user) await audit(ctx.user.id, 'logout', 'Sessão terminada.');
  return { ok: true };
}, { public: true });

// Alterar a própria palavra-passe. Termina as outras sessões do utilizador.
route('POST', /^\/api\/me\/password$/, async (ctx) => {
  const { req, body: b } = ctx;
  await rateLimit(`pw|${ctx.user.id}`, 10);
  if (!(await checkPassword(b.current || '', ctx.user.password_hash))) throw bad('A palavra-passe atual está incorreta.');
  const pw = passwordOf(b.password);
  if (await checkPassword(pw, ctx.user.password_hash)) throw bad('A nova palavra-passe tem de ser diferente da atual.');
  const hash = await hashPassword(pw);
  const user = await ctx.recheck();
  await q('UPDATE users SET password_hash = $1, must_change_password = FALSE WHERE id = $2', [hash, user.id]);
  await revokeSessions(user.id, req);
  await audit(user.id, 'password_changed', 'Palavra-passe alterada pelo próprio.');
  return { ok: true };
}, { allowMustChange: true, permission: 'account.password' });

// ---------------------------------------------------------------- utilizadores (proprietário)
route('GET', /^\/api\/users$/, async ({ user }) =>
  (await q(`SELECT * FROM users ${isSuper(user) ? '' : "WHERE role <> 'superadmin'"} ORDER BY active DESC, (role <> 'seller') DESC, lower(name)`)).map(publicUser),
{ permission: 'users.manage' });

route('POST', /^\/api\/users$/, async (ctx) => {
  const b = ctx.body;
  const name = str(b.name, 80, { required: true, label: 'Nome' });
  const email = emailOf(b.email);
  const role = roleOf(b.role || 'seller');
  const hash = await hashPassword(passwordOf(b.password));
  const user = await ctx.recheck(); // a sessão pode ter sido terminada enquanto o hash era calculado
  const id = await tx(async (run) => {
    await lockUsers(run);
    if ((await run('SELECT 1 FROM users WHERE email = $1', [email])).length) throw new HttpError(409, 'Já existe um utilizador com este e-mail.');
    // A palavra-passe inicial é provisória: o utilizador tem de a trocar no primeiro acesso.
    return (await run('INSERT INTO users (name, email, password_hash, role, must_change_password) VALUES ($1,$2,$3,$4,TRUE) RETURNING id',
      [name, email, hash, role]))[0].id;
  });
  await audit(user.id, 'user_created', `${name} (${email}) criado como ${ROLES[role]}.`);
  return { id };
}, { permission: 'users.manage' });

route('PATCH', /^\/api\/users\/(\d+)$/, async ({ req, user, params, body: b }) => {
  const id = Number(params[0]);
  const log = await tx(async (run) => {
    await lockUsers(run);
    const u = (await run('SELECT * FROM users WHERE id = $1', [id]))[0];
    // Para quem não é super admin, a conta dele não existe: mesma resposta que um id inexistente.
    if (!u || (u.role === 'superadmin' && !isSuper(user))) throw new HttpError(404, 'Utilizador não encontrado.');
    const name = 'name' in b ? str(b.name, 80, { required: true, label: 'Nome' }) : u.name;
    const email = 'email' in b ? emailOf(b.email) : u.email;
    const phone = 'phone' in b ? phoneOf(b.phone) : u.phone;
    // O perfil de super admin não se muda pelo app (nem pelo próprio).
    const role = u.role === 'superadmin' ? 'superadmin' : ('role' in b ? roleOf(b.role) : u.role);
    const active = 'active' in b ? !!b.active : u.active;
    // Meta mensal e comissão deste vendedor (vazio = sem meta, sem comissão).
    const own = ownTerms(b, u);

    if (email !== u.email && (await run('SELECT 1 FROM users WHERE email = $1 AND id <> $2', [email, id])).length) {
      throw new HttpError(409, 'Já existe um utilizador com este e-mail.');
    }
    if (id === user.id && (!isOwner({ role }) || !active)) throw bad('Não pode retirar o seu próprio acesso de proprietário.');
    const losesOwner = u.role === 'owner' && u.active && (role !== 'owner' || !active);
    if (losesOwner) {
      const owners = (await run(`SELECT COUNT(*)::int AS n FROM users WHERE role = 'owner' AND active`))[0].n;
      if (owners <= 1) throw bad('Tem de existir pelo menos um proprietário ativo.');
    }
    await run('UPDATE users SET name = $1, email = $2, role = $3, active = $4, phone = $5, goal_cars = $7, commission_type = $8, commission_value = $9 WHERE id = $6',
      [name, email, role, active, phone, id, own.goal, own.type, own.value]);

    const changes = [];
    if (name !== u.name) changes.push(`nome → ${name}`);
    if (email !== u.email) changes.push(`e-mail → ${email}`);
    if (phone !== u.phone) changes.push(phone ? `telefone → ${phone}` : 'telefone removido');
    if (role !== u.role) changes.push(`perfil → ${ROLES[role]}`);
    if (own.goal !== (u.goal_cars ?? null)) changes.push(own.goal === null ? 'meta removida' : `meta → ${own.goal} carros por mês`);
    if (own.type !== (u.commission_type || null) || own.value !== (u.commission_value ?? null)) changes.push(own.type ? `comissão → ${ruleText(own)}` : 'comissão removida');
    if (active !== u.active) changes.push(active ? 'reativado' : 'desativado');
    // Perde o acesso, muda de perfil ou muda de e-mail: as sessões abertas deixam de valer.
    if (!active || role !== u.role || email !== u.email) await revokeSessions(id, id === user.id ? req : null, run);
    return changes.length ? [active !== u.active && !active ? 'user_deactivated' : 'user_updated', `${u.name}: ${changes.join(', ')}.`] : null;
  });
  if (log) await audit(user.id, log[0], log[1]);
  return { ok: true };
}, { permission: 'users.manage' });

// Repor a palavra-passe de outro utilizador. Fica provisória e termina as sessões dele.
route('POST', /^\/api\/users\/(\d+)\/reset-password$/, async (ctx) => {
  const id = Number(ctx.params[0]);
  if (id === ctx.user.id) throw bad('Para a sua palavra-passe, use "A minha conta".');
  const hash = await hashPassword(passwordOf(ctx.body.password));
  const user = await ctx.recheck();
  const guard = isSuper(user) ? '' : " AND role <> 'superadmin'";
  const u = (await q(`UPDATE users SET password_hash = $1, must_change_password = TRUE WHERE id = $2${guard} RETURNING name`, [hash, id]))[0];
  if (!u) throw new HttpError(404, 'Utilizador não encontrado.');
  await revokeSessions(id);
  await audit(user.id, 'password_reset', `Palavra-passe de ${u.name} reposta.`);
  return { ok: true };
}, { permission: 'users.reset_password' });

route('GET', /^\/api\/permissions$/, () => ({ roles: ROLES, permissions: PERMISSIONS }), { permission: 'users.manage' });

// Registo de atividade. ?tipo=acessos mostra só entradas e tentativas; por omissão esconde-as,
// para que uma vaga de tentativas falhadas não tape as alterações importantes.
route('GET', /^\/api\/audit$/, ({ query, user }) => {
  const access = `('login','logout','login_failed','login_flood')`;
  let where = query.get('tipo') === 'acessos' ? `a.action IN ${access}` : `a.action NOT IN ${access}`;
  // O que o super admin faz (entradas, alterações) não aparece no registo do stand.
  if (!isSuper(user)) where += ` AND NOT EXISTS (SELECT 1 FROM users s WHERE s.id = a.user_id AND s.role = 'superadmin')`;
  return q(`SELECT a.id, a.action, a.detail, a.created_at AS "createdAt", u.name AS "userName"
            FROM audit a LEFT JOIN users u ON u.id = a.user_id WHERE ${where} ORDER BY a.id DESC LIMIT 100`);
}, { permission: 'audit.view' });
