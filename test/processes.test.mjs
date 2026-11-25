// Testes do módulo 4 (processo de venda). Correr com: node --test test/*.test.mjs
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const PORT = 4500 + Math.floor(Math.random() * 90);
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

test('preparação: proprietário e dois vendedores', async () => {
  await owner.post('/api/setup', { name: 'Dono', email: 'dono@teste.pt', password: 'segredo-dono-1' });
  anaId = (await owner.post('/api/users', { name: 'Ana', email: 'ana@teste.pt', role: 'seller', password: 'provisoria-1' })).body.id;
  ruiId = (await owner.post('/api/users', { name: 'Rui', email: 'rui@teste.pt', role: 'seller', password: 'provisoria-1' })).body.id;
  for (const [c, email] of [[ana, 'ana@teste.pt'], [rui, 'rui@teste.pt']]) {
    await c.post('/api/login', { email, password: 'provisoria-1' });
    await c.post('/api/me/password', { current: 'provisoria-1', password: 'definitiva-1' });
  }
});

test('ligar exige documentação completa, cliente próprio e carro disponível', async () => {
  const carId = await newCar();
  const incompleto = await readyClient(ana, 'Sem Papéis', false);
  const r = await ana.post('/api/processes', { clientId: incompleto, carId });
  assert.equal(r.status, 400); assert.match(r.body.error, /Faltam 4 documentos/);
  const lead = (await ana.post('/api/clients', { name: 'Só Lead', phone: '912345678' })).body.id;
  assert.equal((await ana.post('/api/processes', { clientId: lead, carId })).status, 400);
  const joao = await readyClient(ana, 'João');
  assert.equal((await rui.post('/api/processes', { clientId: joao, carId })).status, 403, 'cliente de outro vendedor');
  assert.equal((await ana.post('/api/processes', { clientId: joao, carId: 99999 })).status, 404);

  const ok = await ana.post('/api/processes', { clientId: joao, carId });
  assert.equal(ok.status, 200);
  const c = await car(rui, carId);
  assert.equal(c.availability, 'financiamento'); assert.equal(c.lock.sellerName, 'Ana');
  assert.equal(c.lock.clientName, undefined, 'outro vendedor vê quem reservou, mas não o cliente');
  assert.equal((await car(ana, carId)).lock.clientName, 'João');
  assert.equal((await car(owner, carId)).lock.processId, ok.body.id);
  assert.equal((await ana.get(`/api/clients/${joao}`)).body.label.key, 'financiamento');

  // O carro está travado e o cliente também.
  const maria = await readyClient(rui, 'Maria');
  const taken = await rui.post('/api/processes', { clientId: maria, carId });
  assert.equal(taken.status, 409); assert.equal(taken.body.code, 'car_taken');
  assert.equal((await ana.post('/api/processes', { clientId: joao, carId: await newCar() })).status, 400, 'o cliente já está ligado a um carro');
  // Outro vendedor não vê o processo.
  assert.equal((await rui.get(`/api/processes/${ok.body.id}`)).status, 403);
  assert.equal((await rui.get('/api/processes')).body.processes.length, 0);
  assert.equal((await ana.get('/api/processes')).body.processes.length, 1);
});

test('trava atómica: dois vendedores no mesmo instante, só um reserva', async () => {
  const carId = await newCar();
  const a = await readyClient(ana, 'Cliente A'), b = await readyClient(rui, 'Cliente B');
  const [ra, rb] = await Promise.all([ana.post('/api/processes', { clientId: a, carId }), rui.post('/api/processes', { clientId: b, carId })]);
  assert.deepEqual([ra.status, rb.status].sort(), [200, 409]);
  assert.equal((ra.status === 409 ? ra : rb).body.error, 'Este carro acabou de ser reservado por outro vendedor.');
  assert.equal((await owner.get('/api/processes')).body.processes.filter((p) => p.carId === carId).length, 1);
});

test('o vendedor desfaz a ligação só antes do envio ao banco', async () => {
  const carId = await newCar();
  const cl = await readyClient(ana, 'Indeciso');
  const id = (await ana.post('/api/processes', { clientId: cl, carId })).body.id;
  let p = (await ana.get(`/api/processes/${id}`)).body;
  assert.equal(p.status, 'aguardar'); assert.equal(p.can.undo, true); assert.deepEqual(p.can.next, []);
  assert.equal((await ana.patch(`/api/processes/${id}`, { status: 'tramite' })).status, 403, 'o vendedor não mexe nos estados do banco');
  assert.equal((await rui.patch(`/api/processes/${id}`, { status: 'cancelado' })).status, 403);
  assert.equal((await ana.patch(`/api/processes/${id}`, { status: 'cancelado' })).status, 200);
  assert.equal((await car(ana, carId)).availability, 'disponivel');
  assert.equal((await ana.get(`/api/clients/${cl}`)).body.label.key, 'pronto');

  const id2 = (await ana.post('/api/processes', { clientId: cl, carId })).body.id;
  assert.equal((await owner.patch(`/api/processes/${id2}`, { status: 'tramite' })).status, 200);
  assert.equal((await ana.patch(`/api/processes/${id2}`, { status: 'cancelado' })).status, 403, 'depois do envio, só o proprietário liberta');
  assert.equal((await owner.patch(`/api/processes/${id2}`, { status: 'cancelado' })).status, 400, 'libertar exige motivo');
  assert.equal((await owner.patch(`/api/processes/${id2}`, { status: 'cancelado', reason: 'Cliente desistiu.' })).status, 200);
  assert.equal((await car(ana, carId)).availability, 'disponivel');
  assert.ok((await car(owner, carId)).history.some((h) => h.detail.includes('Carro libertado pelo proprietário')));
});

test('financiamento: do envio ao banco até à entrega', async () => {
  const carId = await newCar({ readyDate: day(-2) });
  const cl = await readyClient(ana, 'Comprador');
  const id = (await ana.post('/api/processes', { clientId: cl, carId })).body.id;
  let p = (await owner.get(`/api/processes/${id}`)).body;
  assert.deepEqual(p.can.next, ['tramite', 'analise', 'aprovacao', 'aprovado']);
  assert.equal((await owner.patch(`/api/processes/${id}`, { status: 'reprovado', reason: 'x' })).status, 403, 'não se reprova antes de enviar ao banco');
  assert.equal((await owner.patch(`/api/processes/${id}`, { status: 'inventado' })).status, 400);
  assert.equal((await owner.patch(`/api/processes/${id}`, { status: 'analise' })).status, 200);
  assert.equal((await owner.patch(`/api/processes/${id}`, { status: 'tramite' })).status, 403, 'não se volta atrás');
  assert.equal((await owner.patch(`/api/processes/${id}`, { status: 'entregue' })).status, 403, 'não se entrega sem aprovar');
  assert.equal((await owner.patch(`/api/processes/${id}`, { status: 'aprovado' })).status, 400, 'aprovar exige data de entrega');
  assert.equal((await owner.patch(`/api/processes/${id}`, { status: 'aprovado', deliveryDate: day(-5) })).status, 400, 'nunca antes da data mínima do carro');
  assert.equal((await owner.patch(`/api/processes/${id}`, { status: 'aprovado', deliveryDate: day(3) })).status, 200);
  assert.equal((await car(ana, carId)).availability, 'vendido');
  assert.equal((await ana.get(`/api/clients/${cl}`)).body.label.key, 'vendido');
  p = (await ana.get(`/api/processes/${id}`)).body;
  assert.equal(p.deliveryDate, day(3)); assert.deepEqual(p.can.next, []); assert.equal(p.can.undo, false);
  assert.equal((await ana.patch(`/api/processes/${id}`, { deliveryDate: day(4) })).status, 403);
  assert.equal((await owner.patch(`/api/processes/${id}`, { deliveryDate: day(-9) })).status, 400);
  assert.equal((await owner.patch(`/api/processes/${id}`, { deliveryDate: day(4) })).status, 200);
  assert.equal((await ana.patch(`/api/processes/${id}`, { status: 'entregue' })).status, 403, 'só o proprietário marca como entregue');
  assert.equal((await owner.patch(`/api/processes/${id}`, { status: 'entregue' })).status, 200);

  const c = await car(owner, carId);
  assert.equal(c.availability, 'entregue'); assert.equal(c.situation, 'entregue'); assert.equal(c.lock, null);
  assert.equal((await owner.patch(`/api/cars/${carId}`, { price: 1 })).status, 400, 'carro entregue já não se altera');
  const client = (await ana.get(`/api/clients/${cl}`)).body;
  assert.equal(client.label.key, 'arquivado'); assert.equal(client.archived, true); assert.ok(client.retentionUntil, 'o prazo dos 6 meses começa a contar');
  assert.equal((await ana.patch(`/api/clients/${cl}`, { name: 'Outro' })).status, 400, 'arquivado: só consulta');
  p = (await owner.get(`/api/processes/${id}`)).body;
  assert.equal(p.status, 'entregue'); assert.equal(p.active, false);
  assert.ok(p.history.length >= 4);
});

test('a entrega não acontece antes da data "disponível para entrega em"', async () => {
  const carId = await newCar({ readyDate: day(10) });
  const cl = await readyClient(ana, 'Apressado');
  const id = (await ana.post('/api/processes', { clientId: cl, carId, kind: 'pronto' })).body.id;
  assert.equal((await owner.patch(`/api/processes/${id}`, { status: 'aprovado', deliveryDate: day(9) })).status, 400);
  assert.equal((await owner.patch(`/api/processes/${id}`, { status: 'aprovado', deliveryDate: day(10) })).status, 200, 'pronto pagamento: de "a aguardar" direto para aprovado');
  const r = await owner.patch(`/api/processes/${id}`, { status: 'entregue' });
  assert.equal(r.status, 400); assert.match(r.body.error, /só é possível a partir de/);
});

test('reprovado: o carro volta a ficar disponível e o cliente pode ser ligado a outro, sem novos documentos', async () => {
  const carA = await newCar(), carB = await newCar({ brand: 'Audi', model: 'A3' });
  const cl = await readyClient(ana, 'Segunda Tentativa');
  const id = (await ana.post('/api/processes', { clientId: cl, carId: carA })).body.id;
  await owner.patch(`/api/processes/${id}`, { status: 'tramite' });
  assert.equal((await owner.patch(`/api/processes/${id}`, { status: 'reprovado' })).status, 400, 'reprovar exige o motivo');
  assert.equal((await owner.patch(`/api/processes/${id}`, { status: 'reprovado', reason: 'Taxa de esforço' })).status, 200);
  assert.equal((await car(rui, carA)).availability, 'disponivel');
  let c = (await ana.get(`/api/clients/${cl}`)).body;
  assert.equal(c.label.key, 'reprovado'); assert.equal(c.canLink, true); assert.equal(c.archived, false); assert.ok(c.retentionUntil);
  assert.equal((await ana.get(`/api/processes/${id}`)).body.reason, 'Taxa de esforço');
  const id2 = (await ana.post('/api/processes', { clientId: cl, carId: carB })).body.id;
  assert.notEqual(id2, id);
  c = (await ana.get(`/api/clients/${cl}`)).body;
  assert.equal(c.label.key, 'financiamento'); assert.equal(c.retentionUntil, null, 'voltou a estar ativo: o prazo deixa de contar');
  assert.equal((await ana.get('/api/processes')).body.processes.filter((p) => p.clientId === cl).length, 2, 'o processo anterior fica no histórico');
});

test('vendedor liberado atualiza os estados do banco, mas não aprova nem entrega', async () => {
  const carId = await newCar();
  const cl = await readyClient(ana, 'Partilhado');
  const id = (await ana.post('/api/processes', { clientId: cl, carId })).body.id;
  assert.equal((await rui.patch(`/api/processes/${id}`, { status: 'tramite' })).status, 403);
  await owner.put(`/api/clients/${cl}/grants/${ruiId}`);
  const p = (await rui.get(`/api/processes/${id}`)).body;
  assert.equal(p.level, 'granted'); assert.deepEqual(p.can.next, ['tramite', 'analise', 'aprovacao']);
  assert.equal((await rui.get('/api/processes')).body.processes.find((x) => x.id === id).granted, true);
  assert.equal((await rui.patch(`/api/processes/${id}`, { status: 'tramite' })).status, 200);
  assert.equal((await rui.patch(`/api/processes/${id}`, { status: 'aprovado', deliveryDate: day(5) })).status, 403);
  assert.equal((await rui.patch(`/api/processes/${id}`, { status: 'cancelado', reason: 'x' })).status, 403);
  assert.equal((await rui.post('/api/processes', { clientId: cl, carId: await newCar() })).status, 403, 'liberado não liga o cliente a outro carro');
  assert.equal((await rui.patch(`/api/processes/${id}`, { status: 'reprovado', reason: 'Incidentes no Banco de Portugal' })).status, 200);
  assert.equal((await owner.get(`/api/processes/${id}`)).body.sellerName, 'Ana', 'a venda continua a contar para a Ana');
});
