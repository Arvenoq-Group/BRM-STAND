// Testes do módulo 5 (painel e rotina diária de limpeza). Correr com: node --test test/*.test.mjs
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const PORT = 4700 + Math.floor(Math.random() * 90);
const BASE = `http://127.0.0.1:${PORT}`;
let proc, dataDir;

before(async () => {
  dataDir = mkdtempSync(join(tmpdir(), 'brm-test-'));
  proc = spawn(process.execPath, ['server.js'], { cwd: root, env: { ...process.env, PORT, DATA_DIR: dataDir, NODE_NO_WARNINGS: '1', RETENTION_MONTHS: '0', CRON_SECRET: 'segredo-do-agendador' }, stdio: 'ignore' });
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

const cron = (secret) => fetch(`${BASE}/api/cron/daily`, { headers: secret ? { Authorization: `Bearer ${secret}` } : {} });
let joao, carSold, procSold;

test('preparação: equipa, carros e três vendas em estados diferentes', async () => {
  await owner.post('/api/setup', { name: 'Dono', email: 'dono@teste.pt', password: 'segredo-dono-1' });
  anaId = (await owner.post('/api/users', { name: 'Ana', email: 'ana@teste.pt', role: 'seller', password: 'provisoria-1' })).body.id;
  ruiId = (await owner.post('/api/users', { name: 'Rui', email: 'rui@teste.pt', role: 'seller', password: 'provisoria-1' })).body.id;
  for (const [c, email] of [[ana, 'ana@teste.pt'], [rui, 'rui@teste.pt']]) {
    await c.post('/api/login', { email, password: 'provisoria-1' });
    await c.post('/api/me/password', { current: 'provisoria-1', password: 'definitiva-1' });
  }
  // Ana: uma venda aprovada (28 900 €) e um financiamento reprovado. Rui: um processo ainda no banco.
  carSold = await newCar();
  joao = await readyClient(ana, 'João');
  procSold = (await ana.post('/api/processes', { clientId: joao, carId: carSold })).body.id;
  await owner.patch(`/api/processes/${procSold}`, { status: 'aprovado', deliveryDate: day(4) });
  const maria = await readyClient(ana, 'Maria');
  const p2 = (await ana.post('/api/processes', { clientId: maria, carId: await newCar({ price: 15000 }) })).body.id;
  await owner.patch(`/api/processes/${p2}`, { status: 'tramite' });
  await owner.patch(`/api/processes/${p2}`, { status: 'reprovado', reason: 'Taxa de esforço' });
  const p3 = (await rui.post('/api/processes', { clientId: await readyClient(rui, 'Nuno'), carId: await newCar({ price: 9900 }) })).body.id;
  await owner.patch(`/api/processes/${p3}`, { status: 'analise' });
  await ana.post('/api/clients', { name: 'Lead Solto', phone: '912345678' });
  await readyClient(ana, 'Sem Papéis', false);
  await newCar({ price: 5000 });
});

test('painel do proprietário: o stand inteiro', async () => {
  assert.equal((await client().get('/api/dashboard')).status, 401);
  const d = (await owner.get('/api/dashboard')).body;
  assert.equal(d.scope, 'stand'); assert.equal(d.period, 'mes');
  assert.deepEqual(d.kpis, { sold: 1, value: 28900, approvalRate: 50, rejected: 1, open: 1 });
  assert.deepEqual(d.salesBySeller, [{ sellerId: anaId, name: 'Ana', count: 1, value: 28900 }]);
  assert.equal(d.sales[0].carName, 'BMW 320d'); assert.equal(d.sales[0].clientName, 'João');
  assert.equal(d.funnel.find((f) => f.key === 'analise').count, 1); assert.equal(d.funnel.find((f) => f.key === 'aprovado').count, 1);
  assert.equal(d.stockByAvailability.find((s) => s.key === 'disponivel').count, 2, 'o reprovado e o que nunca foi vendido');
  assert.equal(d.stockByAvailability.find((s) => s.key === 'vendido').count, 1);
  assert.equal(d.stockBySituation.reduce((n, s) => n + s.count, 0), 4);
  assert.equal(d.deliveries.length, 1); assert.equal(d.deliveries[0].deliveryDate, day(4));
  assert.deepEqual(d.rejectReasons, [{ reason: 'Taxa de esforço', count: 1 }]);
  assert.deepEqual(d.stale, []); assert.equal(d.todo, undefined);
  assert.equal((await owner.get('/api/dashboard?periodo=tudo')).body.period, 'tudo');
  assert.equal((await owner.get('/api/dashboard?periodo=inventado')).body.period, 'mes');
});

test('painel do vendedor: só os seus números, mais a lista do que tem a fazer', async () => {
  const a = (await ana.get('/api/dashboard')).body, r = (await rui.get('/api/dashboard')).body;
  assert.equal(a.scope, 'seller'); assert.equal(a.kpis.sold, 1); assert.equal(a.kpis.value, 28900); assert.equal(a.kpis.open, 0);
  assert.equal(r.kpis.sold, 0); assert.equal(r.kpis.value, 0); assert.equal(r.kpis.open, 1); assert.equal(r.kpis.approvalRate, null);
  assert.deepEqual(r.salesBySeller, []); assert.equal(r.deliveries.length, 0, 'o Rui não vê as entregas da Ana');
  assert.deepEqual(a.todo.leads.map((c) => c.name), ['Lead Solto']);
  assert.deepEqual(a.todo.docs.map((c) => [c.name, c.missing]), [['Sem Papéis', 4]]);
  assert.deepEqual(a.todo.rejected.map((c) => c.name), ['Maria']);
});

test('rotina diária: só corre com o segredo do agendador', async () => {
  assert.equal((await cron()).status, 403);
  assert.equal((await cron('errado')).status, 403);
});

test('ao fim do prazo, os documentos e os dados financeiros são apagados; o registo da venda fica', async () => {
  // Neste ficheiro o prazo de retenção é zero, por isso vence no momento em que o processo fecha.
  await ana.patch(`/api/clients/${joao}`, { income: 1500, maxDown: 4000 });
  let c = (await ana.get(`/api/clients/${joao}`)).body;
  assert.equal(c.docs.reduce((n, d) => n + d.files.length, 0), 4);
  const fileId = c.docs[0].files[0].id;
  // Enquanto a venda está aprovada e por entregar, nada é apagado.
  assert.deepEqual(await (await cron('segredo-do-agendador')).json(), { clients: 1, files: 4 }, 'só a Maria, reprovada');
  assert.equal((await ana.get(`/api/clients/${joao}`)).body.docs.reduce((n, d) => n + d.files.length, 0), 4);

  await owner.patch(`/api/processes/${procSold}`, { status: 'entregue' });
  assert.deepEqual(await (await cron('segredo-do-agendador')).json(), { clients: 1, files: 4 });
  c = (await ana.get(`/api/clients/${joao}`)).body;
  assert.equal(c.docs.reduce((n, d) => n + d.files.length, 0), 0); assert.equal(c.income, null); assert.equal(c.maxDown, null);
  assert.equal(c.name, 'João', 'o nome e o contacto ficam'); assert.equal(c.archived, true);
  assert.equal((await ana.get(`/api/docs/${fileId}/chunks/0`)).status, 403, 'o ficheiro deixou de existir');
  assert.ok(c.history.some((h) => h.detail.includes('Limpeza automática')));
  const p = (await owner.get(`/api/processes/${procSold}`)).body;
  assert.equal(p.status, 'entregue'); assert.equal(p.carName, 'BMW 320d'); assert.equal(p.sellerName, 'Ana');
  assert.ok((await owner.get('/api/audit')).body.some((e) => e.action === 'retention'));
  assert.deepEqual(await (await cron('segredo-do-agendador')).json(), { clients: 0, files: 0 }, 'não repete');
});
