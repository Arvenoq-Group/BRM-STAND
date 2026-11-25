// Testes de metas e comissões. Correr com: node --test test/*.test.mjs
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const PORT = 4900 + Math.floor(Math.random() * 90);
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

function client() {
  let cookie = '';
  const call = async (method, path, body, raw = false) => {
    const res = await fetch(BASE + path, {
      method,
      headers: { ...(method === 'GET' ? {} : { 'Content-Type': raw ? 'application/octet-stream' : 'application/json', 'X-Requested-With': 'stand-app' }), ...(cookie ? { Cookie: cookie } : {}) },
      body: body === undefined ? undefined : raw ? body : JSON.stringify(body),
    });
    const set = res.headers.get('set-cookie');
    if (set) cookie = set.split(';')[0];
    const type = res.headers.get('content-type') || '';
    return { status: res.status, type, body: type.includes('json') ? await res.json().catch(() => null) : Buffer.from(await res.arrayBuffer()) };
  };
  return { get: (p) => call('GET', p), post: (p, b) => call('POST', p, b), patch: (p, b) => call('PATCH', p, b), put: (p, b) => call('PUT', p, b),
    del: (p) => call('DELETE', p), raw: (p, buf) => call('POST', p, buf, true) };
}

const owner = client(), ana = client(), rui = client();
let anaId, ruiId;
const PDF = Buffer.concat([Buffer.from('%PDF-1.4\n'), Buffer.alloc(500, 0x20)]);
const day = (offset) => new Date(Date.now() + offset * 86400000).toISOString().slice(0, 10);

async function upload(who, clientId, kind) {
  const { id } = (await who.post(`/api/clients/${clientId}/docs`, { kind, name: `${kind}.pdf`, size: PDF.length })).body;
  await who.raw(`/api/docs/${id}/chunks/0`, PDF);
  return who.post(`/api/docs/${id}/complete`);
}
/** Cliente aberto, com consentimento e (se pedido) a documentação obrigatória completa. */
async function readyClient(who, name, complete = true) {
  const id = (await who.post('/api/clients', { name, phone: '912345678', open: true })).body.id;
  await who.patch(`/api/clients/${id}`, { consent: true });
  if (complete) for (const k of ['identidade', 'recibos', 'nib', 'morada']) assert.equal((await upload(who, id, k)).status, 200);
  return id;
}
const newCar = async (extra = {}) => (await owner.post('/api/cars', { brand: 'BMW', model: '320d', price: 28900, ...extra })).body.id;
const car = async (who, id) => (await who.get(`/api/cars/${id}`)).body;

const sell = async (who, name, price, deliver = false) => {
  const carId = await newCar({ price });
  const id = (await who.post('/api/processes', { clientId: await readyClient(who, name), carId })).body.id;
  assert.equal((await owner.patch(`/api/processes/${id}`, { status: 'aprovado', deliveryDate: day(1) })).status, 200);
  if (deliver) assert.equal((await owner.patch(`/api/processes/${id}`, { status: 'entregue' })).status, 200);
  return id;
};
const row = (d, id) => d.team.find((t) => t.sellerId === id);

test('preparação: proprietário e dois vendedores', async () => {
  await owner.post('/api/setup', { name: 'Dono', email: 'dono@teste.pt', password: 'segredo-dono-1' });
  anaId = (await owner.post('/api/users', { name: 'Ana', email: 'ana@teste.pt', role: 'seller', password: 'provisoria-1' })).body.id;
  ruiId = (await owner.post('/api/users', { name: 'Rui', email: 'rui@teste.pt', role: 'seller', password: 'provisoria-1' })).body.id;
  for (const [c, email] of [[ana, 'ana@teste.pt'], [rui, 'rui@teste.pt']]) {
    await c.post('/api/login', { email, password: 'provisoria-1' });
    await c.post('/api/me/password', { current: 'provisoria-1', password: 'definitiva-1' });
  }
});

test('sem nada definido, a equipa aparece no painel com comissão zero e sem meta', async () => {
  const d = (await owner.get('/api/dashboard')).body;
  assert.deepEqual(d.team.map((t) => t.name), ['Ana', 'Rui']);
  assert.equal(row(d, anaId).goal, null); assert.equal(row(d, anaId).rule, null); assert.equal(d.commission.due, 0); assert.equal(d.month.goal, null);
  assert.deepEqual(d.stock, { total: 0, available: 0, locked: 0, sold: 0 });
});

test('meta e comissão: definidas vendedor a vendedor, só pelo proprietário', async () => {
  assert.equal((await ana.patch(`/api/users/${anaId}`, { goalCars: 99 })).status, 403);
  assert.equal((await owner.patch(`/api/users/${ruiId}`, { goalCars: -1 })).status, 400);
  assert.equal((await owner.patch(`/api/users/${ruiId}`, { commissionType: 'fixed' })).status, 400, 'falta o valor');
  assert.equal((await owner.patch(`/api/users/${ruiId}`, { commissionType: 'percent', commissionValue: 101 })).status, 400);
  assert.equal((await owner.patch(`/api/users/${ruiId}`, { commissionType: 'aposta', commissionValue: 1 })).status, 400);
  assert.equal((await owner.patch(`/api/users/${anaId}`, { goalCars: 4, commissionType: 'percent', commissionValue: '1,5' })).status, 200);
  assert.equal((await owner.patch(`/api/users/${ruiId}`, { goalCars: 2, commissionType: 'fixed', commissionValue: 300 })).status, 200);
  const u = (await owner.get('/api/users')).body.find((x) => x.id === ruiId);
  assert.equal(u.goalCars, 2); assert.equal(u.commissionType, 'fixed'); assert.equal(u.commissionValue, 300);
  const d = (await owner.get('/api/dashboard')).body;
  assert.equal(row(d, anaId).goal, 4); assert.equal(row(d, anaId).rule, '1,5 % do preço'); assert.equal(row(d, ruiId).rule, '300 € por carro');
  assert.equal(d.month.goal, 6);
  // Não existe regra geral do stand: as definições não aceitam nem devolvem meta ou comissão.
  assert.equal((await owner.put('/api/settings', { goalCars: '9', commissionType: 'percent', commissionValue: '50' })).status, 200);
  assert.equal((await owner.get('/api/settings')).body.goalCars, undefined);
  assert.equal(row((await owner.get('/api/dashboard')).body, anaId).goal, 4);
});

test('a comissão fica gravada na aprovação; ranking, meta e valores por pagar', async () => {
  await sell(ana, 'Cliente 1', 20000, true);   // Ana: 1,5 % de 20 000 = 300 €, entregue → a pagar
  await sell(ana, 'Cliente 2', 30000);         // Ana: 450 €, por entregar → prevista
  const ruiSale = await sell(rui, 'Cliente 3', 10000, true); // Rui: 300 € fixos
  await newCar({ price: 5000 });
  // Mudar a regra depois não mexe nas vendas já aprovadas.
  await owner.patch(`/api/users/${anaId}`, { commissionType: 'percent', commissionValue: 10 });

  let d = (await owner.get('/api/dashboard')).body;
  assert.deepEqual(d.team.map((t) => t.name), ['Ana', 'Rui'], 'quem mais vendeu vem primeiro');
  const a = row(d, anaId), r = row(d, ruiId);
  assert.equal(a.sold, 2); assert.equal(a.value, 50000); assert.equal(a.monthSold, 2); assert.equal(a.goalPct, 50);
  assert.equal(a.commissionDue, 300); assert.equal(a.commissionPending, 450); assert.equal(a.commissionPaid, 0);
  assert.equal(r.sold, 1); assert.equal(r.goalPct, 50); assert.equal(r.commissionDue, 300);
  assert.deepEqual(d.commission, { due: 600, pending: 450, paid: 0 });
  assert.equal(a.rule, '10 % do preço', 'a regra nova só vale para as vendas seguintes');
  assert.deepEqual(d.month, { sold: 3, goal: 6 });
  assert.deepEqual(d.stock, { total: 2, available: 1, locked: 0, sold: 1 }, 'os entregues já não contam como estoque');

  // O vendedor vê só a sua linha.
  const mine = (await rui.get('/api/dashboard')).body;
  assert.deepEqual(mine.team.map((t) => t.name), ['Rui']); assert.equal(mine.commission.due, 300); assert.equal(mine.canManage, false);

  // Pagar: só o proprietário, e só o que já foi entregue.
  assert.equal((await rui.post('/api/commissions/pay', { sellerId: ruiId })).status, 403);
  assert.equal((await owner.post('/api/commissions/pay', { sellerId: 99999 })).status, 404);
  assert.deepEqual((await owner.post('/api/commissions/pay', { sellerId: anaId })).body, { count: 1, total: 300 });
  assert.equal((await owner.post('/api/commissions/pay', { sellerId: anaId })).status, 400, 'não há mais nada por pagar');
  d = (await owner.get('/api/dashboard')).body;
  assert.equal(row(d, anaId).commissionDue, 0); assert.equal(row(d, anaId).commissionPaid, 300); assert.equal(row(d, anaId).commissionPending, 450);
  assert.deepEqual(d.commission, { due: 300, pending: 450, paid: 300 });
  assert.ok((await owner.get('/api/audit')).body.some((e) => e.action === 'commission_paid'));
  assert.ok((await owner.get(`/api/processes/${ruiSale}`)).body.history.length > 0);
});
