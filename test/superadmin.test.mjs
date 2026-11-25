// Testes do super admin: conta acima do proprietário, invisível para o stand.
// Correr com: node --test test/*.test.mjs
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const PORT = 5200 + Math.floor(Math.random() * 90);
const BASE = `http://127.0.0.1:${PORT}`;
let proc, dataDir;
const env = () => { const e = { ...process.env, PORT, DATA_DIR: dataDir, NODE_NO_WARNINGS: '1' }; delete e.DATABASE_URL; return e; };

async function start() {
  proc = spawn(process.execPath, ['server.js'], { cwd: root, env: env(), stdio: 'ignore' });
  for (let i = 0; i < 150; i++) {
    try { await fetch(`${BASE}/api/state`); return; } catch { await new Promise((r) => setTimeout(r, 100)); }
  }
  throw new Error('O servidor não arrancou.');
}
async function stop() {
  if (!proc) return;
  const done = new Promise((r) => proc.once('exit', r));
  proc.kill(); await done; proc = null;
}
// A base embutida não aceita dois processos ao mesmo tempo: o servidor para enquanto o script corre.
async function script(...args) {
  await stop();
  const r = spawnSync(process.execPath, ['scripts/super-admin.js', ...args], { cwd: root, env: env(), encoding: 'utf8' });
  await start();
  return { code: r.status, out: (r.stdout + r.stderr).trim() };
}

before(async () => { dataDir = mkdtempSync(join(tmpdir(), 'brm-test-')); await start(); });
after(async () => { await stop(); rmSync(dataDir, { recursive: true, force: true }); });

function client() {
  let cookie = '';
  const call = async (method, path, body) => {
    const res = await fetch(BASE + path, {
      method,
      headers: { ...(method === 'GET' ? {} : { 'Content-Type': 'application/json', 'X-Requested-With': 'stand-app' }), ...(cookie ? { Cookie: cookie } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const set = res.headers.get('set-cookie');
    if (set) cookie = set.split(';')[0];
    return { status: res.status, body: await res.json().catch(() => null) };
  };
  return { get: (p) => call('GET', p), post: (p, b) => call('POST', p, b), patch: (p, b) => call('PATCH', p, b) };
}

const SUPER = { name: 'Arvenoq', email: 'super@arvenoq.test', password: 'segredo-super-1' };
const OWNER = { name: 'Dono BRM', email: 'dono@brm.test', password: 'segredo-dono-1' };
const sup = client(), owner = client();
let superId, ownerId, scriptCode;

test('preparação: a conta da Arvenoq é o primeiro proprietário', async () => {
  assert.equal((await sup.post('/api/setup', SUPER)).status, 200);
  superId = (await sup.get('/api/state')).body.user.id;
});

test('sem código, a página de registo está fechada', async () => {
  assert.deepEqual((await client().get('/api/register-owner')).body, { open: false });
});

test('o script recusa promover o único proprietário ativo', async () => {
  const r = await script(SUPER.email);
  assert.equal(r.code, 1);
  assert.match(r.out, /única conta de proprietário/);
  assert.equal((await sup.post('/api/login', SUPER)).status, 200);
  assert.equal((await sup.get('/api/state')).body.user.superAdmin, undefined);
});

test('com --codigo, o script promove a conta e devolve um código de registo', async () => {
  const s = await script(SUPER.email, '--codigo');
  assert.equal(s.code, 0, s.out);
  assert.match(s.out, /super admin/);
  const m = s.out.match(/[A-Z2-9]{4}-[A-Z2-9]{4}-[A-Z2-9]{4}/);
  assert.ok(m, 'o código aparece na saída'); scriptCode = m[0];
  assert.match((await script(SUPER.email)).out, /já é super admin/);
  // As sessões sobrevivem ao reinício (ficam na base de dados).
  const st = (await sup.get('/api/state')).body;
  assert.equal(st.user.role, 'owner');
  assert.equal(st.user.superAdmin, true);
  assert.equal(st.roles.superadmin, 'Super admin');
  assert.ok(Object.values(st.permissions).every((v) => v === 'total'), 'super admin tem tudo');
});

test('o proprietário regista-se com o código, que só serve uma vez', async () => {
  const anon = client();
  assert.equal((await anon.get('/api/register-owner')).body.open, true, 'com código por usar, a página abre');
  assert.equal((await anon.post('/api/register-owner', { ...OWNER, code: 'AAAA-BBBB-CCCC' })).status, 403);
  assert.equal((await anon.post('/api/register-owner', { ...OWNER })).status, 403);
  // Escrito em minúsculas e sem traços também serve.
  const r = await owner.post('/api/register-owner', { ...OWNER, code: scriptCode.toLowerCase().replace(/-/g, ' ') });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const st = (await owner.get('/api/state')).body;
  assert.equal(st.user.role, 'owner'); ownerId = st.user.id;
  assert.equal((await client().post('/api/register-owner', { name: 'Outro', email: 'outro@brm.test', password: 'segredo-outro-1', code: scriptCode })).status, 403, 'código gasto');
  assert.equal((await anon.get('/api/register-owner')).body.open, false, 'código gasto: a página fecha');
});

test('o proprietário tem acesso total e não recebe nenhuma pista do super admin', async () => {
  const st = (await owner.get('/api/state')).body;
  assert.equal(st.user.superAdmin, undefined);
  assert.equal(st.roles.superadmin, undefined);
  assert.equal(st.permissions['users.manage'], 'total');
  const users = (await owner.get('/api/users')).body;
  assert.ok(!users.some((u) => u.id === superId || u.email === SUPER.email), 'super admin fora da lista');
  assert.ok(!JSON.stringify(await owner.get('/api/permissions')).includes('uper'), 'ecrã de permissões sem o perfil');
});

test('o proprietário não consegue mexer na conta do super admin', async () => {
  const p = await owner.patch(`/api/users/${superId}`, { name: 'Outro', active: false });
  const missing = await owner.patch('/api/users/99999', { name: 'Outro' });
  assert.equal(p.status, 404);
  assert.equal(p.body.error, missing.body.error, 'mesma resposta que uma conta que não existe');
  assert.equal((await owner.post(`/api/users/${superId}/reset-password`, { password: 'roubada-123' })).status, 404);
  assert.equal((await sup.get('/api/state')).body.user.name, SUPER.name);
  assert.equal((await client().post('/api/login', SUPER)).status, 200, 'a palavra-passe do super admin não mudou');
});

test('o super admin vê e gere os proprietários', async () => {
  const users = (await sup.get('/api/users')).body;
  assert.ok(users.some((u) => u.id === ownerId));
  assert.ok(users.find((u) => u.id === superId).superAdmin);
  assert.equal((await sup.patch(`/api/users/${ownerId}`, { phone: '912345678' })).status, 200);
  // Não pode tirar o último proprietário ao stand: o super admin não conta como proprietário.
  assert.equal((await sup.patch(`/api/users/${ownerId}`, { active: false })).status, 400);
  assert.equal((await owner.patch(`/api/users/${ownerId}`, { role: 'seller' })).status, 400);
  // Nem o próprio super admin muda o seu perfil pelo app.
  assert.equal((await sup.patch(`/api/users/${superId}`, { role: 'seller' })).status, 200);
  assert.equal((await sup.get('/api/state')).body.user.superAdmin, true);
});

test('o registo de atividade e o histórico não mostram o super admin ao proprietário', async () => {
  const car = { brand: 'Audi', model: 'A3', year: 2020, color: 'Cinza', plate: 'bb 34 cd', km: '50 000', price: 21900 };
  const c = await sup.post('/api/cars', car);
  assert.equal(c.status, 200);
  const carId = c.body.id;

  const seen = (await owner.get(`/api/cars/${carId}`)).body.history;
  assert.ok(seen.some((h) => h.detail.includes('adicionado') && h.userName === null), 'acontecimento fica, sem autor');

  for (const tipo of ['', '?tipo=acessos']) {
    const ownerLog = JSON.stringify((await owner.get(`/api/audit${tipo}`)).body);
    assert.ok(!ownerLog.includes(SUPER.name) && !ownerLog.includes('uper admin'), `registo do proprietário limpo (${tipo || 'alterações'})`);
  }
  const superLog = (await sup.get('/api/audit?tipo=acessos')).body;
  assert.ok(superLog.some((a) => a.userName === SUPER.name), 'o super admin vê as próprias entradas');
});

test('só o super admin gera códigos; um código gerado no app também serve uma vez', async () => {
  assert.equal((await owner.get('/api/owner-codes')).status, 404);
  assert.equal((await owner.post('/api/owner-codes')).status, 404);
  const c = await sup.post('/api/owner-codes');
  assert.equal(c.status, 200); assert.match(c.body.code, /^[A-Z2-9]{4}-[A-Z2-9]{4}-[A-Z2-9]{4}$/);
  const list = (await sup.get('/api/owner-codes')).body;
  assert.ok(list.some((x) => x.valid) && list.some((x) => x.usedBy === OWNER.name));
  assert.ok(!JSON.stringify(list).includes(c.body.code), 'a lista nunca mostra o código');
  // E-mail já usado: o código não se gasta.
  assert.equal((await client().post('/api/register-owner', { ...OWNER, code: c.body.code })).status, 409);
  const two = client();
  assert.equal((await two.post('/api/register-owner', { name: 'Sócio', email: 'socio@brm.test', password: 'segredo-socio-1', code: c.body.code })).status, 200);
  assert.equal((await client().post('/api/register-owner', { name: 'X', email: 'x@brm.test', password: 'segredo-x-123', code: c.body.code })).status, 403);
  // Anular um código por usar.
  const d = await sup.post('/api/owner-codes');
  const id = (await sup.get('/api/owner-codes')).body.find((x) => x.valid).id;
  await fetch(`${BASE}/api/owner-codes/${id}`, { method: 'DELETE' }); // sem sessão: não faz nada
  assert.equal((await client().post('/api/register-owner', { name: 'Y', email: 'y@brm.test', password: 'segredo-y-123', code: d.body.code })).status, 200, 'pedido sem sessão não anulou');
});

test('desfazer devolve a conta a proprietário', async () => {
  const r = await script(SUPER.email, '--desfazer');
  assert.equal(r.code, 0, r.out);
  assert.ok((await owner.get('/api/users')).body.some((u) => u.id === superId));
});
