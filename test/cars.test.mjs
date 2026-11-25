// Testes do módulo 2 (estoque). Correr com: node --test test/*.test.mjs
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const PORT = 4100 + Math.floor(Math.random() * 90);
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
    return { status: res.status, type, headers: res.headers, body: type.includes('json') ? await res.json().catch(() => null) : Buffer.from(await res.arrayBuffer()) };
  };
  return { get: (p) => call('GET', p), post: (p, b) => call('POST', p, b), patch: (p, b) => call('PATCH', p, b), put: (p, b) => call('PUT', p, b),
    del: (p) => call('DELETE', p), raw: (p, buf) => call('POST', p, buf, true) };
}

// Dois JPEG mínimos: um faz de miniatura, o outro de fotografia.
const JPEG = Buffer.from('/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAAMCAgICAgMCAgIDAwMDBAYEBAQEBAgGBgUGCQgKCgkICQkKDA8MCgsOCwkJDRENDg8QEBEQCgwSExIQEw8QEBD/yQALCAABAAEBAREA/8wABgAQEAX/2gAIAQEAAD8A0s8g/9k=', 'base64');
const BIG = Buffer.concat([JPEG, Buffer.alloc(300, 1)]);
const pack = (thumb, data) => { const head = Buffer.alloc(4); head.writeUInt32BE(thumb.length); return Buffer.concat([head, thumb, data]); };

const owner = client(), seller = client(), anon = client();
const day = (offset) => new Date(Date.now() + offset * 86400000).toISOString().slice(0, 10);
let carId;

test('preparação: proprietário e vendedor', async () => {
  assert.equal((await owner.post('/api/setup', { name: 'Dono', email: 'dono@teste.pt', password: 'segredo-dono-1' })).status, 200);
  assert.equal((await owner.post('/api/users', { name: 'Ana', email: 'ana@teste.pt', role: 'seller', password: 'provisoria-1' })).status, 200);
  await seller.post('/api/login', { email: 'ana@teste.pt', password: 'provisoria-1' });
  assert.equal((await seller.post('/api/me/password', { current: 'provisoria-1', password: 'definitiva-1' })).status, 200);
});

test('só o proprietário adiciona carros; os dados são validados', async () => {
  const car = { brand: 'BMW', model: '320d', version: 'Pack M', year: 2021, color: 'Preto', plate: 'aa 12 bc', km: '68 000', price: 28900, arrivalDate: day(5), readyDate: day(12) };
  assert.equal((await anon.post('/api/cars', car)).status, 401);
  assert.equal((await seller.post('/api/cars', car)).status, 403);
  assert.equal((await owner.post('/api/cars', { ...car, brand: '' })).status, 400);
  assert.equal((await owner.post('/api/cars', { ...car, price: 0 })).status, 400);
  assert.equal((await owner.post('/api/cars', { ...car, price: 'muito' })).status, 400);
  assert.equal((await owner.post('/api/cars', { ...car, year: 1800 })).status, 400);
  assert.equal((await owner.post('/api/cars', { ...car, readyDate: '2026-02-31' })).status, 400);
  assert.equal((await owner.post('/api/cars', { ...car, vin: 'CURTO' })).status, 400);
  assert.equal((await owner.post('/api/cars', { ...car, situation: 'entregue' })).status, 400, '"Entregue" não se marca à mão');
  const r = await owner.post('/api/cars', car);
  assert.equal(r.status, 200); carId = r.body.id;
  assert.equal((await owner.post('/api/cars', { ...car, plate: 'AA-12-BC' })).status, 409, 'matrícula repetida');

  const c = (await seller.get(`/api/cars/${carId}`)).body;
  assert.equal(c.plate, 'AA-12-BC'); assert.equal(c.km, 68000); assert.equal(c.price, 28900);
  assert.equal(c.availability, 'disponivel'); assert.equal(c.situation, 'transporte');
  assert.equal(c.arrivalDate, day(5)); assert.equal(c.readyDate, day(12));
  assert.equal(c.cover, null); assert.deepEqual(c.photos, []);
  assert.ok(c.history.some((h) => h.detail.includes('adicionado') && h.userName === 'Dono'));
  assert.equal((await owner.get('/api/cars/99999')).status, 404);
});

test('toda a equipa vê o estoque; disponíveis primeiro', async () => {
  assert.equal((await anon.get('/api/cars')).status, 401);
  await owner.post('/api/cars', { brand: 'Audi', model: 'A3', price: 21500, arrivalDate: day(1) });
  const list = (await seller.get('/api/cars')).body;
  assert.equal(list.cars.length, 2);
  assert.equal(list.cars[0].brand, 'Audi', 'chega primeiro');
  assert.equal(list.situations.pronto, 'Pronto para entrega'); assert.equal(list.availability.financiamento, 'Em financiamento');
});

test('edição: só o proprietário, só os campos enviados, com histórico', async () => {
  assert.equal((await seller.patch(`/api/cars/${carId}`, { price: 1 })).status, 403);
  assert.equal((await owner.patch(`/api/cars/${carId}`, { price: 27900, situation: 'preparacao' })).status, 200);
  let c = (await owner.get(`/api/cars/${carId}`)).body;
  assert.equal(c.price, 27900); assert.equal(c.brand, 'BMW'); assert.equal(c.situation, 'preparacao'); assert.equal(c.readyDate, day(12));
  assert.ok(c.history[0].detail.includes('28900 € → 27900 €') && c.history[0].detail.includes('Em preparação'));
  assert.equal((await owner.patch(`/api/cars/${carId}`, { situation: 'entregue' })).status, 400);
  assert.equal((await owner.patch(`/api/cars/${carId}`, { km: -5 })).status, 400);
  assert.equal((await owner.patch('/api/cars/99999', { price: 5 })).status, 404);
  // Quando chega a data "disponível para entrega em", o carro passa sozinho a "Pronto para entrega".
  assert.equal((await owner.patch(`/api/cars/${carId}`, { readyDate: day(-1) })).status, 200);
  c = (await owner.get(`/api/cars/${carId}`)).body;
  assert.equal(c.situation, 'pronto'); assert.equal(c.situationSet, 'preparacao');
  assert.equal((await owner.patch(`/api/cars/${carId}`, { readyDate: '' })).status, 200);
  assert.equal((await owner.get(`/api/cars/${carId}`)).body.situation, 'preparacao');
});

test('fotografias: enviar, ver, escolher a capa e remover', async () => {
  const url = `/api/cars/${carId}/photos`;
  assert.equal((await seller.raw(url, pack(JPEG, BIG))).status, 403);
  assert.equal((await owner.raw(url, Buffer.from('nada'))).status, 400);
  assert.equal((await owner.raw(url, pack(JPEG, Buffer.from('<script>alert(1)</script>')))).status, 400, 'o conteúdo tem de ser mesmo uma imagem');
  assert.equal((await owner.raw(url, pack(Buffer.from('xxxxxx'), BIG))).status, 400);
  assert.equal((await owner.raw(url, Buffer.alloc(1200 * 1024, 1))).status, 413);
  assert.equal((await owner.post(url, { image: 'x' })).status, 400, 'só aceita o ficheiro em bytes');
  assert.equal((await owner.raw('/api/cars/99999/photos', pack(JPEG, BIG))).status, 404);
  const a = await owner.raw(url, pack(JPEG, BIG)), b = await owner.raw(url, pack(JPEG, BIG));
  assert.equal(a.status, 200); assert.equal(b.status, 200);

  let c = (await seller.get(`/api/cars/${carId}`)).body;
  assert.deepEqual(c.photos.map((p) => p.id), [a.body.id, b.body.id]);
  assert.equal(c.cover, `/api/cars/${carId}/photos/${a.body.id}?t=1`);
  const full = await seller.get(c.photos[0].url), thumb = await seller.get(c.photos[0].thumb);
  assert.equal(full.status, 200); assert.equal(full.type, 'image/jpeg'); assert.deepEqual(full.body, BIG);
  assert.deepEqual(thumb.body, JPEG); assert.match(thumb.headers.get('cache-control'), /private/);
  assert.equal((await anon.get(c.photos[0].url)).status, 401);
  assert.equal((await owner.get(`/api/cars/99999/photos/${a.body.id}`)).status, 404, 'a fotografia pertence a um carro');

  assert.equal((await seller.post(`${url}/${b.body.id}/cover`)).status, 403);
  assert.equal((await owner.post(`${url}/${b.body.id}/cover`)).status, 200);
  c = (await owner.get(`/api/cars/${carId}`)).body;
  assert.deepEqual(c.photos.map((p) => p.id), [b.body.id, a.body.id]);
  assert.equal((await owner.get('/api/cars')).body.cars.find((x) => x.id === carId).cover, `/api/cars/${carId}/photos/${b.body.id}?t=1`);

  assert.equal((await seller.del(`${url}/${a.body.id}`)).status, 403);
  assert.equal((await owner.del(`${url}/${a.body.id}`)).status, 200);
  assert.equal((await owner.del(`${url}/${a.body.id}`)).status, 404);
  assert.equal((await owner.get(`/api/cars/${carId}`)).body.photos.length, 1);
});

test('cada carro tem no máximo 20 fotografias', async () => {
  const id = (await owner.post('/api/cars', { brand: 'Renault', model: 'Clio', price: 14500 })).body.id;
  for (let i = 0; i < 20; i++) assert.equal((await owner.raw(`/api/cars/${id}/photos`, pack(JPEG, BIG))).status, 200);
  assert.equal((await owner.raw(`/api/cars/${id}/photos`, pack(JPEG, BIG))).status, 400);
  assert.equal((await owner.get(`/api/cars/${id}`)).body.photoCount, 20);
});

const PDF = Buffer.concat([Buffer.from('%PDF-1.4\n'), Buffer.alloc(900, 0x20)]);

test('combustível e caixa: listas fechadas, visíveis na lista do estoque', async () => {
  assert.equal((await owner.patch(`/api/cars/${carId}`, { fuel: 'carvão' })).status, 400);
  assert.equal((await owner.patch(`/api/cars/${carId}`, { gearbox: 'voadora' })).status, 400);
  assert.equal((await owner.patch(`/api/cars/${carId}`, { fuel: 'diesel', gearbox: 'automatica' })).status, 200);
  const list = (await seller.get('/api/cars')).body;
  const c = list.cars.find((x) => x.id === carId);
  assert.equal(c.fuel, 'diesel'); assert.equal(c.gearbox, 'automatica'); assert.equal(list.fuel.diesel, 'Diesel'); assert.equal(list.gearbox.automatica, 'Automática');
});

test('fotografias padrão: cada lugar tem uma fotografia, a da frente passa a ser a capa', async () => {
  const id = (await owner.post('/api/cars', { brand: 'Seat', model: 'Ibiza', price: 9900 })).body.id;
  const url = `/api/cars/${id}/photos`;
  assert.equal((await owner.raw(`${url}?slot=teto-de-abrir`, pack(JPEG, BIG))).status, 400);
  assert.equal((await seller.raw(`${url}?slot=frente`, pack(JPEG, BIG))).status, 403);
  const extra = (await owner.raw(url, pack(JPEG, BIG))).body.id;
  const tras = (await owner.raw(`${url}?slot=traseira`, pack(JPEG, BIG))).body.id;
  const frente = (await owner.raw(`${url}?slot=frente`, pack(JPEG, BIG))).body.id;
  let c = (await seller.get(`/api/cars/${id}`)).body;
  assert.equal(c.photoSlots.length, 11); assert.equal(c.photoSlots[0].key, 'frente');
  assert.deepEqual(c.photos.map((p) => [p.id, p.slot]), [[frente, 'frente'], [extra, null], [tras, 'traseira']], 'a frente vem primeiro: é a capa');
  // Enviar de novo para o mesmo lugar substitui a fotografia.
  const frente2 = (await owner.raw(`${url}?slot=frente`, pack(JPEG, BIG))).body.id;
  c = (await owner.get(`/api/cars/${id}`)).body;
  assert.equal(c.photos.length, 3); assert.equal(c.photos[0].id, frente2); assert.equal((await owner.get(`${url}/${frente}`)).status, 404);
});

test('documentos do carro: só o proprietário envia, vê e remove', async () => {
  const start = (who, body) => who.post(`/api/cars/${carId}/docs`, body);
  assert.equal((await seller.post(`/api/cars/${carId}/docs`, { kind: 'dua', name: 'dua.pdf', size: PDF.length })).status, 403);
  assert.equal((await start(owner, { kind: 'receita-de-bolo', name: 'a.pdf', size: 10 })).status, 400);
  assert.equal((await start(owner, { kind: 'dua', name: 'a.pdf', size: 20 * 1024 * 1024 })).status, 413);
  assert.equal((await owner.post('/api/cars/99999/docs', { kind: 'dua', name: 'a.pdf', size: 10 })).status, 404);
  const bad = (await start(owner, { kind: 'dav', name: 'x.pdf', size: 30 })).body.id;
  assert.equal((await owner.raw(`/api/cardocs/${bad}/chunks/0`, Buffer.from('<script>alert(1)</script>!!!!!'))).status, 400, 'tem de ser PDF ou imagem');
  const { id, chunks } = (await start(owner, { kind: 'dav', name: 'declaracao-aduaneira.pdf', size: PDF.length })).body;
  assert.equal(chunks, 1);
  assert.equal((await seller.raw(`/api/cardocs/${id}/chunks/0`, PDF)).status, 403);
  assert.equal((await owner.post(`/api/cardocs/${id}/complete`)).status, 400, 'ainda não chegou nada');
  assert.equal((await owner.raw(`/api/cardocs/${id}/chunks/0`, PDF)).status, 200);
  assert.equal((await owner.post(`/api/cardocs/${id}/complete`)).status, 200);

  const mine = (await owner.get(`/api/cars/${carId}`)).body;
  const dav = mine.docs.find((d) => d.kind === 'dav');
  assert.equal(dav.label, 'Importação: declaração aduaneira (DAV)'); assert.equal(dav.files[0].name, 'declaracao-aduaneira.pdf'); assert.equal(dav.files[0].mime, 'application/pdf');
  assert.deepEqual((await owner.get(`/api/cardocs/${id}/chunks/0`)).body, PDF);
  // O vendedor nem sabe que existem.
  assert.equal((await seller.get(`/api/cars/${carId}`)).body.docs, undefined);
  assert.equal((await seller.get(`/api/cardocs/${id}/chunks/0`)).status, 403);
  assert.equal((await seller.del(`/api/cardocs/${id}`)).status, 403);
  assert.equal((await anon.get(`/api/cardocs/${id}/chunks/0`)).status, 401);
  assert.equal((await owner.del(`/api/cardocs/${id}`)).status, 200);
  assert.equal((await owner.get(`/api/cars/${carId}`)).body.docs.find((d) => d.kind === 'dav').files.length, 0);
  assert.ok((await owner.get(`/api/cars/${carId}`)).body.history.some((h) => h.detail.includes('Documento do carro enviado')));
});

test('página pública do carro: mostra o anúncio a quem tem a ligação, sem dados internos', async () => {
  const id = (await owner.post('/api/cars', { brand: 'Fiat', model: '500', version: '<b>Lounge</b>', price: 12500, year: 2020, km: 45000, fuel: 'gasolina', gearbox: 'manual', color: 'Branco', plate: 'ZZ-99-ZZ', vin: 'WVWZZZ1JZXW000001' })).body.id;
  const photo = (await owner.raw(`/api/cars/${id}/photos?slot=frente`, pack(JPEG, BIG))).body.id;
  const share = (await owner.get('/api/cars')).body.cars.find((c) => c.id === id).share;
  assert.match(share, /^\/c\/[0-9a-f]{24}$/);
  assert.equal((await owner.get(`/api/cars/${id}`)).body.share, share, 'a ligação é sempre a mesma');

  const res = await fetch(BASE + share); // sem sessão
  assert.equal(res.status, 200); assert.match(res.headers.get('content-type'), /text\/html/);
  const page = await res.text();
  assert.match(page, /<meta property="og:title" content="Fiat 500 &lt;b&gt;Lounge&lt;\/b&gt; · 12 500 €">/);
  assert.match(page, new RegExp(`<meta property="og:image" content="http://127.0.0.1:${PORT}${share}/f/${photo}\\?t=1">`));
  assert.match(page, /2020 · 45 000 km · Gasolina · Manual/);
  assert.ok(!page.includes('<b>Lounge</b>'), 'o texto do carro nunca entra como HTML');
  for (const secret of ['ZZ-99-ZZ', 'WVWZZZ1JZXW000001', 'ana@teste.pt']) assert.ok(!page.includes(secret), `a página pública não mostra ${secret}`);
  assert.match(page, /class="logo"/, 'a página do stand leva a marca do stand');

  const img = await fetch(`${BASE}${share}/f/${photo}`), thumb = await fetch(`${BASE}${share}/f/${photo}?t=1`);
  assert.equal(img.status, 200); assert.equal(img.headers.get('content-type'), 'image/jpeg');
  assert.deepEqual(Buffer.from(await img.arrayBuffer()), BIG); assert.deepEqual(Buffer.from(await thumb.arrayBuffer()), JPEG);
  // Só as fotografias desse carro, e só com o código certo.
  const other = (await owner.get(`/api/cars/${carId}`)).body.photos[0].id;
  assert.equal((await fetch(`${BASE}${share}/f/${other}`)).status, 404);
  assert.equal((await fetch(`${BASE}/c/${'0'.repeat(24)}/f/${photo}`)).status, 404);
  const none = await fetch(`${BASE}/c/${'0'.repeat(24)}`);
  assert.match(await none.text(), /já não está disponível/);
  assert.equal((await fetch(`${BASE}/c/curto`)).status, 404);
  // A API interna continua fechada.
  assert.equal((await fetch(`${BASE}/api/cars/${id}`)).status, 401);
});

test('preço do vendedor: o do carro é o sugerido; cada vendedor tem o seu preço e a sua página, sem a marca do stand', async () => {
  const id = (await owner.post('/api/cars', { brand: 'Opel', model: 'Corsa', price: 11000, year: 2019, plate: 'XX-11-XX' })).body.id;
  const photo = (await owner.raw(`/api/cars/${id}/photos?slot=frente`, pack(JPEG, BIG))).body.id;
  await owner.put('/api/settings', { standName: 'Stand Secreto Lda', phone: '253 111 222' });
  await seller.patch('/api/me', { phone: '912 000 333' });

  let mine = (await seller.get('/api/cars')).body;
  let c = mine.cars.find((x) => x.id === id);
  assert.equal(c.price, 11000); assert.equal(c.myPrice, null, 'sem preço próprio, vale o sugerido');
  assert.match(mine.catalog, /^\/v\/[0-9a-f]{24}$/);
  const standShare = (await owner.get(`/api/cars/${id}`)).body.share;
  assert.notEqual(c.share, standShare, 'a ligação do vendedor não é a do stand');
  assert.equal((await owner.get('/api/cars')).body.catalog, null);

  assert.equal((await anon.put(`/api/cars/${id}/my-price`, { price: 1 })).status, 401);
  assert.equal((await seller.put(`/api/cars/${id}/my-price`, { price: 'caro' })).status, 400);
  assert.equal((await seller.put(`/api/cars/${id}/my-price`, { price: 0 })).status, 400);
  assert.equal((await seller.put('/api/cars/99999/my-price', { price: 5 })).status, 404);
  // A página não pode ficar guardada no navegador: aberta antes e depois de mudar o preço, mostra sempre o atual.
  const before = await fetch(BASE + c.share);
  assert.match(before.headers.get('cache-control'), /no-store/); assert.match(await before.text(), /Opel Corsa · 11 000 €/);
  assert.equal((await seller.put(`/api/cars/${id}/my-price`, { price: '12 500' })).status, 200);
  c = (await seller.get(`/api/cars/${id}`)).body;
  assert.equal(c.myPrice, 12500); assert.equal(c.price, 11000, 'o sugerido não muda');
  assert.equal((await owner.get(`/api/cars/${id}`)).body.price, 11000);
  assert.equal((await owner.get(`/api/cars/${id}`)).body.myPrice, undefined);

  // Página do vendedor: o preço dele, o nome e o telefone dele, e nada do stand.
  const page = await (await fetch(BASE + c.share)).text();
  assert.match(page, /og:title" content="Opel Corsa · 12 500 €"/);
  assert.match(page, /og:site_name" content="Ana"/);
  assert.ok(page.includes('912 000 333') && page.includes('wa.me/351912000333'));
  for (const hidden of ['11 000', 'Stand Secreto', '253 111 222', 'class="logo"', 'XX-11-XX']) assert.ok(!page.includes(hidden), `a página do vendedor não mostra ${hidden}`);
  assert.equal((await fetch(`${BASE}${c.share}/f/${photo}?t=1`)).status, 200);
  // A página do stand continua com o preço sugerido e a marca do stand.
  const stand = await (await fetch(BASE + standShare)).text();
  assert.match(stand, /Opel Corsa · 11 000 €/); assert.ok(stand.includes('Stand Secreto Lda') && !stand.includes('12 500'));

  // Página com todos os carros do vendedor: só os disponíveis, aos preços dele.
  const cat = await (await fetch(BASE + mine.catalog)).text();
  assert.ok(cat.includes('Opel Corsa') && cat.includes('12 500 €') && cat.includes(c.share));
  assert.ok(!cat.includes('Stand Secreto') && !cat.includes('11 000 €'));
  assert.equal((await fetch(`${BASE}/v/${'0'.repeat(24)}`)).status, 404);
  assert.equal((await fetch(`${BASE}${c.share}/vendedor`)).status, 404, 'o vendedor ainda não tem fotografia');

  // Voltar ao sugerido; e vendedor desativado deixa de ter páginas.
  assert.equal((await seller.put(`/api/cars/${id}/my-price`, { price: '' })).status, 200);
  assert.match(await (await fetch(BASE + c.share)).text(), /Opel Corsa · 11 000 €/);
  const sellerId = (await owner.get('/api/users')).body.find((u) => u.email === 'ana@teste.pt').id;
  await owner.patch(`/api/users/${sellerId}`, { active: false });
  assert.match(await (await fetch(BASE + c.share)).text(), /já não está disponível/);
  assert.equal((await fetch(BASE + mine.catalog)).status, 404);
  await owner.patch(`/api/users/${sellerId}`, { active: true });
});
