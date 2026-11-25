// Testes do módulo 3 (leads, clientes, documentos, segundo titular e liberações). Correr com: node --test test/*.test.mjs
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const PORT = 4300 + Math.floor(Math.random() * 90);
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

const owner = client(), ana = client(), rui = client(), anon = client();
let anaId, ruiId, leadId;
const PDF = Buffer.concat([Buffer.from('%PDF-1.4\n'), Buffer.alloc(2000, 0x20)]);
const BIGPDF = Buffer.concat([Buffer.from('%PDF-1.4\n'), Buffer.alloc(1024 * 1024 + 5000, 0x41)]); // obriga a dois pedaços

/** Envia um ficheiro completo (declarar, pedaços, confirmar) e devolve a resposta do último passo. */
async function upload(who, clientId, kind, bytes, titular = 1) {
  const start = await who.post(`/api/clients/${clientId}/docs`, { kind, titular, name: `${kind}.pdf`, size: bytes.length });
  if (start.status !== 200) return start;
  const { id, chunks, chunkSize } = start.body;
  for (let i = 0; i < chunks; i++) {
    const r = await who.raw(`/api/docs/${id}/chunks/${i}`, bytes.subarray(i * chunkSize, (i + 1) * chunkSize));
    if (r.status !== 200) return r;
  }
  const done = await who.post(`/api/docs/${id}/complete`);
  return { ...done, docId: id };
}

test('preparação: proprietário e dois vendedores', async () => {
  await owner.post('/api/setup', { name: 'Dono', email: 'dono@teste.pt', password: 'segredo-dono-1' });
  anaId = (await owner.post('/api/users', { name: 'Ana', email: 'ana@teste.pt', role: 'seller', password: 'provisoria-1' })).body.id;
  ruiId = (await owner.post('/api/users', { name: 'Rui', email: 'rui@teste.pt', role: 'seller', password: 'provisoria-1' })).body.id;
  for (const [c, email] of [[ana, 'ana@teste.pt'], [rui, 'rui@teste.pt']]) {
    await c.post('/api/login', { email, password: 'provisoria-1' });
    assert.equal((await c.post('/api/me/password', { current: 'provisoria-1', password: 'definitiva-1' })).status, 200);
  }
});

test('lead: criado pelo vendedor, fica na carteira dele', async () => {
  assert.equal((await anon.post('/api/clients', { name: 'X', phone: '912345678' })).status, 401);
  assert.equal((await ana.post('/api/clients', { name: '', phone: '912345678' })).status, 400);
  assert.equal((await ana.post('/api/clients', { name: 'João Pereira' })).status, 400, 'precisa de um contacto');
  assert.equal((await ana.post('/api/clients', { name: 'João Pereira', email: 'sem-arroba' })).status, 400);
  const r = await ana.post('/api/clients', { name: 'João Pereira', phone: '912 345 678', email: 'Joao@Email.pt' });
  assert.equal(r.status, 200); leadId = r.body.id;
  const mine = (await ana.get('/api/clients')).body.clients;
  assert.equal(mine.length, 1); assert.equal(mine[0].label.key, 'lead'); assert.equal(mine[0].email, 'joao@email.pt'); assert.equal(mine[0].sellerName, 'Ana');
  assert.equal((await rui.get('/api/clients')).body.clients.length, 0, 'outro vendedor não vê');
  assert.equal((await owner.get('/api/clients')).body.clients.length, 1, 'o proprietário vê todos');
  assert.equal((await rui.get(`/api/clients/${leadId}`)).status, 403);
  assert.equal((await rui.get('/api/clients/99999')).status, 403, 'a mesma resposta quer exista quer não');
  assert.equal((await owner.get('/api/clients/99999')).status, 404);
});

test('abrir o cliente e preencher os dados, campo a campo', async () => {
  assert.equal((await rui.patch(`/api/clients/${leadId}`, { name: 'Roubado' })).status, 403);
  assert.equal((await ana.patch(`/api/clients/${leadId}`, { stage: 'cliente' })).status, 200);
  assert.equal((await ana.patch(`/api/clients/${leadId}`, { housing: 'arrendada', yearsPt: 12, contract: 'sem_termo' })).status, 200);
  assert.equal((await ana.patch(`/api/clients/${leadId}`, { income: '1 450', rent: 600, maxDown: 3000, maxInstallment: 350 })).status, 200);
  assert.equal((await ana.patch(`/api/clients/${leadId}`, { housing: 'castelo' })).status, 400);
  assert.equal((await ana.patch(`/api/clients/${leadId}`, { yearsPt: -2 })).status, 400);
  assert.equal((await ana.patch(`/api/clients/${leadId}`, { name: '' })).status, 400);
  const c = (await ana.get(`/api/clients/${leadId}`)).body;
  assert.equal(c.stage, 'cliente'); assert.equal(c.housing, 'arrendada'); assert.equal(c.income, 1450); assert.equal(c.maxInstallment, 350); assert.equal(c.level, 'seller');
  assert.equal(c.missing, 4); assert.equal(c.label.text, 'Documentos em falta (4)');
  assert.equal(c.docs.filter((d) => d.required).length, 4); assert.equal(c.docs.length, 8);
  assert.ok(c.history.some((h) => h.detail.includes('Cliente aberto')));
});

test('documentos: só depois do consentimento; PDF e fotografias, com limites', async () => {
  assert.equal((await upload(ana, leadId, 'nib', PDF)).status, 400, 'sem consentimento registado');
  assert.equal((await ana.patch(`/api/clients/${leadId}`, { consent: true })).status, 200);
  assert.ok((await ana.get(`/api/clients/${leadId}`)).body.consentAt);
  assert.equal((await rui.post(`/api/clients/${leadId}/docs`, { kind: 'nib', name: 'a.pdf', size: 10 })).status, 403);
  assert.equal((await ana.post(`/api/clients/${leadId}/docs`, { kind: 'passaporte-falso', name: 'a.pdf', size: 10 })).status, 400);
  assert.equal((await ana.post(`/api/clients/${leadId}/docs`, { kind: 'nib', name: 'a.pdf', size: 16 * 1024 * 1024 })).status, 413);
  assert.equal((await upload(ana, leadId, 'nib', Buffer.from('<script>alert(1)</script> nada de PDF aqui'))).status, 400, 'o conteúdo tem de ser PDF ou imagem');

  const nib = await upload(ana, leadId, 'nib', PDF);
  assert.equal(nib.status, 200);
  assert.equal((await upload(ana, leadId, 'nib', PDF)).status, 400, 'o NIB só aceita um ficheiro');
  const big = await upload(ana, leadId, 'identidade', BIGPDF);
  assert.equal(big.status, 200);
  let c = (await ana.get(`/api/clients/${leadId}`)).body;
  assert.equal(c.missing, 2);
  const file = c.docs.find((d) => d.kind === 'identidade').files[0];
  assert.equal(file.mime, 'application/pdf'); assert.equal(file.chunks, 2); assert.equal(file.size, BIGPDF.length);
  const parts = [];
  for (let i = 0; i < file.chunks; i++) { const r = await ana.get(`/api/docs/${file.id}/chunks/${i}`); assert.equal(r.status, 200); parts.push(r.body); }
  assert.deepEqual(Buffer.concat(parts), BIGPDF, 'o ficheiro volta inteiro');

  // Envio a meio não conta como entregue, e pedaços errados são recusados.
  const half = await ana.post(`/api/clients/${leadId}/docs`, { kind: 'morada', name: 'fatura.pdf', size: BIGPDF.length });
  assert.equal((await ana.raw(`/api/docs/${half.body.id}/chunks/0`, BIGPDF.subarray(0, 500))).status, 400);
  assert.equal((await ana.raw(`/api/docs/${half.body.id}/chunks/7`, BIGPDF.subarray(0, 500))).status, 400);
  assert.equal((await ana.raw(`/api/docs/${half.body.id}/chunks/0`, BIGPDF.subarray(0, 1024 * 1024))).status, 200);
  assert.equal((await ana.post(`/api/docs/${half.body.id}/complete`)).status, 400);
  assert.equal((await ana.get(`/api/docs/${half.body.id}/chunks/0`)).status, 404);
  assert.equal((await ana.get(`/api/clients/${leadId}`)).body.missing, 2);
  assert.equal((await ana.del(`/api/docs/${half.body.id}`)).status, 200);

  assert.equal((await upload(ana, leadId, 'morada', PDF)).status, 200);
  assert.equal((await upload(ana, leadId, 'recibos', PDF)).status, 200);
  c = (await ana.get(`/api/clients/${leadId}`)).body;
  assert.equal(c.missing, 0); assert.equal(c.label.key, 'pronto');
  assert.equal((await ana.get('/api/clients')).body.clients[0].label.text, 'Pronto para ligar');

  // Ninguém de fora lê nem apaga.
  assert.equal((await rui.get(`/api/docs/${file.id}/chunks/0`)).status, 403);
  assert.equal((await anon.get(`/api/docs/${file.id}/chunks/0`)).status, 401);
  assert.equal((await rui.del(`/api/docs/${file.id}`)).status, 403);
  assert.equal((await ana.del(`/api/docs/${nib.docId}`)).status, 200);
  assert.equal((await ana.get(`/api/clients/${leadId}`)).body.missing, 1);
  assert.equal((await upload(ana, leadId, 'nib', PDF)).status, 200);
});

test('segundo titular: ficha e documentos próprios, que contam para o que falta', async () => {
  assert.equal((await ana.patch(`/api/clients/${leadId}/second`, { name: 'Maria' })).status, 400, 'ainda não tem segundo titular');
  assert.equal((await ana.patch(`/api/clients/${leadId}`, { hasSecond: true })).status, 200);
  let c = (await ana.get(`/api/clients/${leadId}`)).body;
  assert.ok(c.second); assert.equal(c.missing, 4, 'faltam os obrigatórios do segundo titular');
  assert.equal((await ana.patch(`/api/clients/${leadId}/second`, { name: 'Maria Pereira', contract: 'a_termo', income: 900 })).status, 200);
  assert.equal((await ana.patch(`/api/clients/${leadId}/second`, { maxDown: 99999 })).status, 200, 'campos do negócio são ignorados no 2.º titular');
  assert.equal((await upload(ana, leadId, 'nib', PDF, 2)).status, 200);
  c = (await ana.get(`/api/clients/${leadId}`)).body;
  assert.equal(c.second.name, 'Maria Pereira'); assert.equal(c.second.income, 900); assert.equal(c.second.maxDown, undefined);
  assert.equal(c.missing, 3); assert.equal(c.second.docs.find((d) => d.kind === 'nib').files.length, 1);
  assert.equal((await ana.get('/api/clients')).body.clients.length, 1, 'o segundo titular não aparece como cliente à parte');
  // Desligar não apaga: ao voltar a ligar, a ficha reaparece.
  assert.equal((await ana.patch(`/api/clients/${leadId}`, { hasSecond: false })).status, 200);
  c = (await ana.get(`/api/clients/${leadId}`)).body;
  assert.equal(c.second, null); assert.equal(c.missing, 0);
  await ana.patch(`/api/clients/${leadId}`, { hasSecond: true });
  assert.equal((await ana.get(`/api/clients/${leadId}`)).body.second.name, 'Maria Pereira');
  await ana.patch(`/api/clients/${leadId}`, { hasSecond: false });
});

test('liberação: o proprietário dá e retira o acesso de outro vendedor', async () => {
  assert.equal((await ana.put(`/api/clients/${leadId}/grants/${ruiId}`)).status, 403, 'o vendedor não libera');
  assert.equal((await ana.get('/api/sellers')).status, 403);
  assert.deepEqual((await owner.get('/api/sellers')).body.map((s) => s.name), ['Ana', 'Rui']);
  assert.equal((await owner.put(`/api/clients/${leadId}/grants/${anaId}`)).status, 400, 'já é a responsável');
  assert.equal((await owner.put(`/api/clients/${leadId}/grants/1`)).status, 400, 'só se libera a vendedores');
  assert.equal((await owner.put(`/api/clients/${leadId}/grants/${ruiId}`)).status, 200);

  const list = (await rui.get('/api/clients')).body.clients;
  assert.equal(list.length, 1); assert.equal(list[0].granted, true); assert.equal(list[0].sellerName, 'Ana', 'a venda continua a contar para a Ana');
  const c = (await rui.get(`/api/clients/${leadId}`)).body;
  assert.equal(c.level, 'granted'); assert.deepEqual(c.grants.map((g) => g.name), ['Rui']);
  const file = c.docs.find((d) => d.kind === 'nib').files[0];
  assert.equal((await rui.get(`/api/docs/${file.id}/chunks/0`)).status, 200, 'vê os documentos');
  assert.equal((await upload(rui, leadId, 'irs', PDF)).status, 200, 'sobe documentos');
  assert.equal((await rui.patch(`/api/clients/${leadId}`, { name: 'Outro nome' })).status, 403, 'não altera os dados');
  assert.equal((await rui.del(`/api/docs/${file.id}`)).status, 403, 'não remove documentos');

  assert.equal((await owner.del(`/api/clients/${leadId}/grants/${ruiId}`)).status, 200);
  assert.equal((await rui.get(`/api/clients/${leadId}`)).status, 403);
  assert.equal((await rui.get('/api/clients')).body.clients.length, 0);
  const hist = (await owner.get(`/api/clients/${leadId}`)).body.history.map((h) => h.detail).join('\n');
  assert.match(hist, /liberado a Rui/); assert.match(hist, /Liberação a Rui retirada/);
});

test('"guardar e abrir cliente" cria logo o cliente', async () => {
  const r = await rui.post('/api/clients', { name: 'Carla', phone: '933 111 222', open: true });
  assert.equal((await rui.get(`/api/clients/${r.body.id}`)).body.stage, 'cliente');
});
