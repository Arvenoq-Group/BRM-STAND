// Testes do módulo 1 (autenticação e permissões). Correr com: node --test test/*.test.mjs
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const PORT = 3900 + Math.floor(Math.random() * 90);
const BASE = `http://127.0.0.1:${PORT}`;
let proc, dataDir;

before(async () => {
  dataDir = mkdtempSync(join(tmpdir(), 'brm-test-'));
  proc = spawn(process.execPath, ['server.js'], { cwd: root, env: { ...process.env, PORT, DATA_DIR: dataDir, NODE_NO_WARNINGS: '1' }, stdio: 'ignore' });
  for (let i = 0; i < 150; i++) {
    try { await fetch(`${BASE}/api/state`); return; } catch { await new Promise((r) => setTimeout(r, 100)); }
  }
  throw new Error('O servidor não arrancou.');
});
after(() => { proc.kill(); rmSync(dataDir, { recursive: true, force: true }); });

// Cliente mínimo com cookies próprios, para simular utilizadores diferentes.
function client() {
  let cookie = '';
  const call = async (method, path, body, headers = {}) => {
    const res = await fetch(BASE + path, {
      method,
      headers: { ...(method === 'GET' ? {} : { 'Content-Type': 'application/json', 'X-Requested-With': 'stand-app' }), ...(cookie ? { Cookie: cookie } : {}), ...headers },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const set = res.headers.get('set-cookie');
    if (set) cookie = set.split(';')[0];
    return { status: res.status, body: await res.json().catch(() => null), setCookie: set };
  };
  return { get: (p) => call('GET', p), post: (p, b, h) => call('POST', p, b, h), patch: (p, b) => call('PATCH', p, b),
    put: (p, b) => call('PUT', p, b), del: (p) => call('DELETE', p), cookie: () => cookie };
}

const owner = client(), seller = client(), anon = client();
const OWNER = { name: 'Dono Teste', email: 'dono@teste.pt', password: 'segredo-dono-1' };
let sellerId;

test('configuração inicial cria o proprietário, uma única vez', async () => {
  assert.equal((await anon.get('/api/state')).body.setupNeeded, true);
  assert.equal((await owner.post('/api/setup', { ...OWNER, password: 'curta' })).status, 400);
  const r = await owner.post('/api/setup', OWNER);
  assert.equal(r.status, 200);
  assert.match(r.setCookie, /HttpOnly/); assert.match(r.setCookie, /SameSite=Lax/);
  const st = (await owner.get('/api/state')).body;
  assert.equal(st.setupNeeded, false);
  assert.equal(st.user.role, 'owner');
  assert.equal(st.permissions['users.manage'], 'total');
  assert.equal(st.user.password_hash, undefined, 'o hash nunca sai do servidor');
  assert.equal((await anon.post('/api/setup', { name: 'Intruso', email: 'x@x.pt', password: 'outra-palavra' })).status, 409);
});

test('sem sessão não há acesso', async () => {
  for (const p of ['/api/users', '/api/permissions', '/api/audit']) assert.equal((await anon.get(p)).status, 401);
  assert.equal((await anon.post('/api/users', { name: 'A', email: 'a@a.pt', password: '12345678' })).status, 401);
});

test('pedidos sem o cabeçalho anti-CSRF são recusados', async () => {
  const res = await fetch(`${BASE}/api/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(OWNER) });
  assert.equal(res.status, 403);
});

test('início de sessão: credenciais erradas dão sempre a mesma resposta', async () => {
  const a = await anon.post('/api/login', { email: OWNER.email, password: 'errada-errada' });
  const b = await anon.post('/api/login', { email: 'nao-existe@teste.pt', password: 'errada-errada' });
  assert.equal(a.status, 401); assert.equal(b.status, 401);
  assert.equal(a.body.error, b.body.error);
});

test('proprietário cria um vendedor com palavra-passe provisória', async () => {
  const r = await owner.post('/api/users', { name: 'Ana Vendedora', email: 'Ana@Teste.pt', role: 'seller', password: 'provisoria-1' });
  assert.equal(r.status, 200); sellerId = r.body.id;
  assert.equal((await owner.post('/api/users', { name: 'Outra', email: 'ana@teste.pt', role: 'seller', password: 'provisoria-1' })).status, 409);
  assert.equal((await owner.post('/api/users', { name: 'X', email: 'x@teste.pt', role: 'admin', password: 'provisoria-1' })).status, 400);
  const list = (await owner.get('/api/users')).body;
  assert.equal(list.find((u) => u.id === sellerId).mustChangePassword, true);
});

test('vendedor é obrigado a trocar a palavra-passe provisória', async () => {
  assert.equal((await seller.post('/api/login', { email: 'ana@teste.pt', password: 'provisoria-1' })).status, 200);
  assert.equal((await seller.get('/api/state')).body.user.mustChangePassword, true);
  const blocked = await seller.get('/api/users');
  assert.equal(blocked.status, 403); assert.equal(blocked.body.code, 'must_change_password');
  assert.equal((await seller.post('/api/me/password', { current: 'errada-errada', password: 'nova-palavra-1' })).status, 400);
  assert.equal((await seller.post('/api/me/password', { current: 'provisoria-1', password: 'provisoria-1' })).status, 400);
  assert.equal((await seller.post('/api/me/password', { current: 'provisoria-1', password: 'nova-palavra-1' })).status, 200);
  assert.equal((await seller.get('/api/state')).body.user.mustChangePassword, false);
});

test('vendedor não gere utilizadores nem vê permissões ou atividade', async () => {
  const st = (await seller.get('/api/state')).body;
  assert.equal(st.permissions['users.manage'], 'nao');
  assert.equal(st.permissions['clients.view'], 'proprios');
  for (const p of ['/api/users', '/api/permissions', '/api/audit']) {
    const r = await seller.get(p); assert.equal(r.status, 403); assert.equal(r.body.code, 'forbidden');
  }
  assert.equal((await seller.post('/api/users', { name: 'Z', email: 'z@teste.pt', password: 'provisoria-1' })).status, 403);
  assert.equal((await seller.patch(`/api/users/${sellerId}`, { role: 'owner' })).status, 403, 'não se promove a si próprio');
  assert.equal((await seller.post('/api/users/1/reset-password', { password: 'tomei-a-conta' })).status, 403);
});

test('proprietário não se desativa nem se despromove, e fica sempre um proprietário ativo', async () => {
  assert.equal((await owner.patch('/api/users/1', { active: false })).status, 400);
  assert.equal((await owner.patch('/api/users/1', { role: 'seller' })).status, 400);
  const second = (await owner.post('/api/users', { name: 'Segundo Dono', email: 'dono2@teste.pt', role: 'owner', password: 'provisoria-2' })).body.id;
  assert.equal((await owner.patch(`/api/users/${second}`, { active: false })).status, 200);
  assert.equal((await owner.patch('/api/users/1', { role: 'seller' })).status, 400);
});

test('repor palavra-passe termina as sessões e volta a exigir troca', async () => {
  assert.equal((await owner.post(`/api/users/${sellerId}/reset-password`, { password: 'provisoria-3' })).status, 200);
  assert.equal((await seller.get('/api/state')).body.user, null, 'sessão antiga deixou de valer');
  assert.equal((await seller.post('/api/login', { email: 'ana@teste.pt', password: 'nova-palavra-1' })).status, 401);
  assert.equal((await seller.post('/api/login', { email: 'ana@teste.pt', password: 'provisoria-3' })).status, 200);
  assert.equal((await seller.get('/api/state')).body.user.mustChangePassword, true);
  await seller.post('/api/me/password', { current: 'provisoria-3', password: 'nova-palavra-2' });
});

test('desativar um vendedor corta o acesso de imediato', async () => {
  assert.equal((await owner.patch(`/api/users/${sellerId}`, { active: false })).status, 200);
  assert.equal((await seller.get('/api/state')).body.user, null);
  assert.equal((await seller.post('/api/login', { email: 'ana@teste.pt', password: 'nova-palavra-2' })).status, 401);
  assert.equal((await owner.patch(`/api/users/${sellerId}`, { active: true })).status, 200);
  assert.equal((await seller.post('/api/login', { email: 'ana@teste.pt', password: 'nova-palavra-2' })).status, 200);
});

test('mudar o perfil termina as sessões desse utilizador', async () => {
  assert.equal((await owner.patch(`/api/users/${sellerId}`, { role: 'owner' })).status, 200);
  assert.equal((await seller.get('/api/state')).body.user, null);
  await owner.patch(`/api/users/${sellerId}`, { role: 'seller' });
});

test('terminar sessão invalida o cookie', async () => {
  const c = client();
  await c.post('/api/login', { email: OWNER.email, password: OWNER.password });
  assert.equal((await c.get('/api/users')).status, 200);
  await c.post('/api/logout');
  assert.equal((await c.get('/api/users')).status, 401);
});

test('atividade fica registada', async () => {
  const changes = (await owner.get('/api/audit')).body;
  const access = (await owner.get('/api/audit?tipo=acessos')).body;
  assert.ok(!changes.some((e) => e.action === 'login'), 'as entradas não tapam as alterações');
  assert.ok(!JSON.stringify(access).includes('nao-existe@teste.pt'), 'e-mails desconhecidos não ficam no registo');
  const actions = new Set([...changes, ...access].map((e) => e.action));
  for (const a of ['login', 'login_failed', 'user_created', 'password_reset', 'user_deactivated', 'password_changed']) assert.ok(actions.has(a), `falta ${a}`);
});

test('atraso progressivo por conta depois de 5 falhas, sem bloquear para sempre', async () => {
  const c = client(); const seen = [];
  for (let i = 0; i < 7; i++) seen.push((await c.post('/api/login', { email: 'forca@teste.pt', password: 'tentativa-errada' })).status);
  assert.deepEqual(seen.slice(0, 5), [401, 401, 401, 401, 401]);
  assert.equal(seen[5], 429);
  await new Promise((r) => setTimeout(r, 1100)); // o primeiro atraso é de 1 segundo
  assert.equal((await c.post('/api/login', { email: 'forca@teste.pt', password: 'tentativa-errada' })).status, 401, 'depois do atraso volta a poder tentar');
});

test('X-Forwarded-For forjado não contorna o atraso nem bloqueia terceiros', async () => {
  const c = client(); let last;
  for (let i = 0; i < 6; i++) last = await c.post('/api/login', { email: 'xff@teste.pt', password: 'tentativa-errada' }, { 'X-Forwarded-For': `10.0.0.${i}` });
  assert.equal(last.status, 429, 'mudar o cabeçalho não repõe o limite');
  const other = await client().post('/api/login', { email: OWNER.email, password: OWNER.password }, { 'X-Forwarded-For': '10.0.0.1' });
  assert.equal(other.status, 200, 'outra conta continua a entrar');
});

test('configuração inicial deixa de responder depois de feita, e novo início de sessão substitui a sessão anterior', async () => {
  const c = client();
  assert.equal((await c.post('/api/setup', { name: 'X', email: 'x@x.pt', password: 'qualquer-coisa' })).status, 409);
  await c.post('/api/login', { email: OWNER.email, password: OWNER.password });
  const first = await c.get('/api/users'); assert.equal(first.status, 200);
  await c.post('/api/login', { email: OWNER.email, password: OWNER.password });
  assert.equal((await c.get('/api/users')).status, 200);
});

test('pedido iniciado antes de o utilizador ser desativado não é executado depois', async () => {
  const http = await import('node:http');
  const id = (await owner.post('/api/users', { name: 'Dono Três', email: 'dono3@teste.pt', role: 'owner', password: 'provisoria-9' })).body.id;
  const third = client();
  await third.post('/api/login', { email: 'dono3@teste.pt', password: 'provisoria-9' });
  await third.post('/api/me/password', { current: 'provisoria-9', password: 'definitiva-9' });
  const cookie = (await third.post('/api/login', { email: 'dono3@teste.pt', password: 'definitiva-9' })).setCookie.split(';')[0];

  // O terceiro proprietário abre o pedido e retém o corpo…
  const payload = JSON.stringify({ name: 'Porta Traseira', email: 'porta@teste.pt', role: 'owner', password: 'conhecida-123' });
  const status = new Promise((resolve, reject) => {
    const req = http.request(`${BASE}/api/users`, { method: 'POST', headers: {
      'Content-Type': 'application/json', 'X-Requested-With': 'stand-app', Cookie: cookie, 'Content-Length': Buffer.byteLength(payload) } },
    (res) => { res.resume(); resolve(res.statusCode); });
    req.on('error', reject);
    req.write(payload.slice(0, 10));
    // …entretanto é desativado, e só depois envia o resto.
    setTimeout(async () => { await owner.patch(`/api/users/${id}`, { active: false }); req.end(payload.slice(10)); }, 200);
  });
  assert.equal(await status, 401);
  assert.ok(!(await owner.get('/api/users')).body.some((u) => u.email === 'porta@teste.pt'), 'a conta não foi criada');
});

test('rotas com nomes herdados de objetos não existem', async () => {
  assert.equal((await owner.get('/api/constructor')).status, 404);
});

test('ficheiros fora da pasta pública não são servidos', async () => {
  for (const p of ['/..%2fserver.js', '/%2e%2e/src/core.js', '/../data/stand.db']) {
    const res = await fetch(BASE + p);
    const text = await res.text();
    assert.ok(!text.includes("require('node:"), `${p} expôs código do servidor`);
  }
});

// ---------------------------------------------------------------- perfil, fotografia e definições
// Um JPEG mínimo válido (1×1) e um ficheiro que só diz ser imagem.
const JPEG = 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAAMCAgICAgMCAgIDAwMDBAYEBAQEBAgGBgUGCQgKCgkICQkKDA8MCgsOCwkJDRENDg8QEBEQCgwSExIQEw8QEBD/yQALCAABAAEBAREA/8wABgAQEAX/2gAIAQEAAD8A0s8g/9k=';
const FAKE = `data:image/jpeg;base64,${Buffer.from('<script>alert(1)</script>').toString('base64')}`;

test('perfil: cada um altera o próprio nome e telefone, e nada mais', async () => {
  const o = client(), s = client();
  assert.equal((await o.post('/api/login', { email: OWNER.email, password: OWNER.password })).status, 200);
  const made = await o.post('/api/users', { name: 'Rita Perfil', email: 'rita@teste.pt', role: 'seller', password: 'provisoria-7' });
  assert.equal(made.status, 200);
  await s.post('/api/login', { email: 'rita@teste.pt', password: 'provisoria-7' });
  assert.equal((await s.patch('/api/me', { name: 'Rita' })).status, 403, 'antes de trocar a palavra-passe provisória não altera o perfil');
  await s.post('/api/me/password', { current: 'provisoria-7', password: 'definitiva-rita-1' });

  assert.equal((await s.patch('/api/me', { name: 'Rita Sousa', phone: '+351 912 345 678' })).status, 200);
  let me = (await s.get('/api/state')).body.user;
  assert.equal(me.name, 'Rita Sousa'); assert.equal(me.phone, '+351 912 345 678'); assert.equal(me.photo, null);
  assert.equal((await s.patch('/api/me', { name: '' })).status, 400);
  assert.equal((await s.patch('/api/me', { phone: 'liga-me' })).status, 400);
  // Campos que não são do perfil são ignorados: não muda de perfil nem de e-mail por aqui.
  assert.equal((await s.patch('/api/me', { role: 'owner', email: 'outro@teste.pt', active: false })).status, 200);
  me = (await s.get('/api/state')).body.user;
  assert.equal(me.role, 'seller'); assert.equal(me.email, 'rita@teste.pt');
  assert.equal((await s.patch('/api/me', { phone: '' })).status, 200);
  assert.equal((await s.get('/api/state')).body.user.phone, null);
  assert.equal((await anon.patch('/api/me', { name: 'X' })).status, 401);

  // Fotografia própria
  assert.equal((await s.put('/api/me/photo', { image: FAKE })).status, 400, 'o conteúdo tem de ser mesmo uma imagem');
  assert.equal((await s.put('/api/me/photo', { image: 'https://exemplo.pt/foto.jpg' })).status, 400);
  assert.equal((await s.put('/api/me/photo', { image: `data:image/jpeg;base64,${'A'.repeat(190000)}` })).status, 413);
  assert.equal((await s.put('/api/me/photo', { image: JPEG })).status, 200);
  me = (await s.get('/api/state')).body.user;
  assert.match(me.photo, new RegExp(`^/api/users/${made.body.id}/photo\\?v=[0-9a-f]+$`));
  const img = await fetch(BASE + me.photo, { headers: { Cookie: s.cookie() } });
  assert.equal(img.status, 200); assert.equal(img.headers.get('content-type'), 'image/jpeg');
  assert.match(img.headers.get('cache-control'), /private/); assert.equal(img.headers.get('x-content-type-options'), 'nosniff');
  assert.deepEqual(Buffer.from(await img.arrayBuffer()), Buffer.from(JPEG.split(',')[1], 'base64'));
  assert.equal((await fetch(BASE + me.photo)).status, 401, 'sem sessão não se vê a fotografia');
  assert.equal((await fetch(BASE + me.photo, { headers: { Cookie: o.cookie() } })).status, 200, 'a equipa vê a fotografia');
  assert.ok((await o.get('/api/users')).body.find((u) => u.id === made.body.id).photo, 'aparece na lista de utilizadores');

  // Trocar muda o endereço (para o navegador não mostrar a antiga); remover apaga.
  await s.put('/api/me/photo', { image: JPEG });
  assert.notEqual((await s.get('/api/state')).body.user.photo, me.photo);
  assert.equal((await s.del('/api/me/photo')).status, 200);
  assert.equal((await s.get('/api/state')).body.user.photo, null);
  assert.equal((await fetch(BASE + me.photo, { headers: { Cookie: s.cookie() } })).status, 404);

  // O vendedor não mexe na fotografia de outra pessoa; o proprietário sim.
  assert.equal((await s.put('/api/users/1/photo', { image: JPEG })).status, 403);
  assert.equal((await s.del('/api/users/1/photo')).status, 403);
  assert.equal((await o.put(`/api/users/${made.body.id}/photo`, { image: JPEG })).status, 200);
  assert.ok((await s.get('/api/state')).body.user.photo);
  assert.equal((await o.del(`/api/users/${made.body.id}/photo`)).status, 200);
  assert.equal((await o.put('/api/users/99999/photo', { image: JPEG })).status, 404);
  assert.equal((await o.patch(`/api/users/${made.body.id}`, { phone: '252 000 111' })).status, 200);
  assert.equal((await s.get('/api/state')).body.user.phone, '252 000 111');
  const actions = new Set((await o.get('/api/audit')).body.map((e) => e.action));
  for (const a of ['profile_updated', 'photo_updated', 'photo_removed']) assert.ok(actions.has(a), `falta ${a}`);
});

test('definições do stand: só o proprietário lê e altera', async () => {
  const o = client(), s = client();
  assert.equal((await o.post('/api/login', { email: OWNER.email, password: OWNER.password })).status, 200);
  await s.post('/api/login', { email: 'rita@teste.pt', password: 'definitiva-rita-1' });
  assert.equal((await anon.get('/api/settings')).status, 401);
  assert.equal((await s.get('/api/settings')).status, 403);
  assert.equal((await s.put('/api/settings', { standName: 'Meu' })).status, 403);
  assert.equal((await s.get('/api/state')).body.permissions['settings.manage'], 'nao');

  assert.equal((await o.get('/api/settings')).body.standName, 'BRM Automóveis');
  assert.equal((await o.put('/api/settings', { standName: '' })).status, 400);
  assert.equal((await o.put('/api/settings', { nif: '123' })).status, 400);
  assert.equal((await o.put('/api/settings', { email: 'sem-arroba' })).status, 400);
  const r = await o.put('/api/settings', { standName: 'BRM Automóveis Lda', nif: '509123456', address: 'Rua do Stand, 10, Braga', phone: '253 000 000', email: 'geral@brm.pt', intruso: 'x' });
  assert.equal(r.status, 200);
  assert.deepEqual((await o.get('/api/settings')).body, { standName: 'BRM Automóveis Lda', nif: '509123456', address: 'Rua do Stand, 10, Braga', phone: '253 000 000', email: 'geral@brm.pt' });
  assert.equal((await anon.get('/api/state')).body.standName, 'BRM Automóveis Lda');
  assert.equal((await o.put('/api/settings', { nif: '' })).status, 200, 'campos opcionais podem ficar vazios');
  assert.equal((await o.get('/api/settings')).body.nif, '');
  assert.ok((await o.get('/api/audit')).body.some((e) => e.action === 'settings_updated'));
});
