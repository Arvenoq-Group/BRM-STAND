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
let superId, ownerId;

test('preparação: a conta da Arvenoq é o primeiro proprietário', async () => {
  assert.equal((await sup.post('/api/setup', SUPER)).status, 200);
  superId = (await sup.get('/api/state')).body.user.id;
});

test('o script recusa promover o único proprietário ativo', async () => {
  const r = await script(SUPER.email);
  assert.equal(r.code, 1);
  assert.match(r.out, /única conta de proprietário/);
  assert.equal((await sup.post('/api/login', SUPER)).status, 200);
  assert.equal((await sup.get('/api/state')).body.user.superAdmin, undefined);
});

test('com outro proprietário, o script promove a conta', async () => {
  const r = await sup.post('/api/users', { ...OWNER, role: 'owner', password: 'provisoria-1' });
  assert.equal(r.status, 200); ownerId = r.body.id;
  await owner.post('/api/login', { email: OWNER.email, password: 'provisoria-1' });
  assert.equal((await owner.post('/api/me/password', { current: 'provisoria-1', password: OWNER.password })).status, 200);

  const s = await script(SUPER.email);
  assert.equal(s.code, 0, s.out);
  assert.match(s.out, /super admin/);
  assert.match((await script(SUPER.email)).out, /já é super admin/);
  // As sessões sobrevivem ao reinício (ficam na base de dados).
  const st = (await sup.get('/api/state')).body;
  assert.equal(st.user.role, 'owner');
  assert.equal(st.user.superAdmin, true);
  assert.equal(st.roles.superadmin, 'Super admin');
  assert.ok(Object.values(st.permissions).every((v) => v === 'total'), 'super admin tem tudo');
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

test('desfazer devolve a conta a proprietário', async () => {
  const r = await script(SUPER.email, '--desfazer');
  assert.equal(r.code, 0, r.out);
  assert.ok((await owner.get('/api/users')).body.some((u) => u.id === superId));
});
