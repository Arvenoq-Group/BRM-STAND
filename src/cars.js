'use strict';
// Módulo 2 — estoque: carros, situação, datas e fotografias.

const { q, one, tx } = require('./db');
const { config, history, historyOf, HttpError, bad, str, rateLimit, Binary, route, isOwner } = require('./core');
const { can } = require('./permissions');
const crypto = require('node:crypto');

const SITUATIONS = { transporte: 'Em transporte', preparacao: 'Em preparação', pronto: 'Pronto para entrega', entregue: 'Entregue' };
const AVAILABILITY = { disponivel: 'Disponível', financiamento: 'Em financiamento', vendido: 'Vendido', entregue: 'Entregue' };
const FUEL = { gasolina: 'Gasolina', diesel: 'Diesel', hibrido: 'Híbrido', plugin: 'Híbrido plug-in', eletrico: 'Elétrico', gpl: 'GPL' };
const GEARBOX = { manual: 'Manual', automatica: 'Automática' };
// Fotografias padrão: as que cada carro deve ter. A da frente passa a ser a capa.
const PHOTO_SLOTS = [
  ['frente', 'Frente'], ['frente_esq', 'Frente, lado esquerdo'], ['lateral_esq', 'Lateral esquerda'], ['traseira', 'Traseira'], ['lateral_dir', 'Lateral direita'],
  ['interior_frente', 'Interior, à frente'], ['interior_tras', 'Interior, atrás'], ['painel', 'Painel e quilometragem'], ['bagageira', 'Bagageira'], ['motor', 'Motor'], ['jantes', 'Jantes'],
];
const SLOT = new Map(PHOTO_SLOTS);
// Documentos do carro, vistos só pelo proprietário.
const CAR_DOCS = [
  ['dua', 'Documento Único Automóvel (DUA)'], ['fatura', 'Fatura de compra'], ['dav', 'Importação: declaração aduaneira (DAV)'], ['isv', 'Importação: ISV pago'],
  ['coc', 'Certificado de conformidade (COC)'], ['origem', 'Documentos do país de origem'], ['transporte', 'Transporte (CMR ou guia)'], ['ipo', 'Inspeção (IPO)'],
  ['matricula', 'Pedido de matrícula (IMT)'], ['seguro', 'Seguro'], ['outro', 'Outro documento'],
];
const CAR_DOC = new Map(CAR_DOCS);
const MAX_PER_KIND = 6;
const MAX_PHOTOS = 20;
const PHOTO_MAX = 900 * 1024;  // a fotografia chega já reduzida pelo ecrã (cerca de 200 a 400 KB)
const THUMB_MAX = 120 * 1024;

// ---------------------------------------------------------------- validação
function intOf(v, { label, min = 0, max, required = false }) {
  if (v === undefined || v === null || v === '') { if (required) throw bad(`${label} é obrigatório.`); return null; }
  const n = Number(String(v).replace(/\s/g, ''));
  if (!Number.isInteger(n) || n < min || n > max) throw bad(`${label} inválido.`);
  return n;
}
function dateOf(v, label) {
  if (v === undefined || v === null || v === '') return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(v));
  const d = m && new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
  if (!d || d.getUTCDate() !== +m[3] || d.getUTCMonth() !== +m[2] - 1 || +m[1] < 2000 || +m[1] > 2100) throw bad(`${label} inválida.`);
  return m[0];
}
function plateOf(v) {
  const p = str(v, 12, { label: 'Matrícula' });
  if (!p) return null;
  const clean = p.toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (clean.length < 4 || clean.length > 8) throw bad('Matrícula inválida.');
  // Matrículas portuguesas (6 caracteres) ficam no formato AA-00-AA; as restantes ficam como foram escritas, em maiúsculas.
  return clean.length === 6 ? clean.replace(/(..)(..)(..)/, '$1-$2-$3') : p.toUpperCase();
}
function vinOf(v) {
  const s = str(v, 17, { label: 'Número de chassis' });
  if (!s) return null;
  const up = s.toUpperCase();
  if (!/^[A-HJ-NPR-Z0-9]{17}$/.test(up)) throw bad('O número de chassis tem 17 caracteres (letras e algarismos, sem I, O ou Q).');
  return up;
}
function optionOf(v, set, label) {
  if (v === undefined || v === null || v === '') return null;
  if (!Object.hasOwn(set, v)) throw bad(`${label} inválido.`);
  return v;
}
/** Lê e valida os campos de um carro. Com `base`, só altera os campos enviados. */
function carFields(b, base = null) {
  const pick = (key, read) => (key in b || !base ? read(b[key]) : base[key]);
  const f = {
    brand: pick('brand', (v) => str(v, 40, { required: true, label: 'Marca' })),
    model: pick('model', (v) => str(v, 60, { required: true, label: 'Modelo' })),
    version: pick('version', (v) => str(v, 80, { label: 'Versão' })),
    year: pick('year', (v) => intOf(v, { label: 'Ano', min: 1950, max: new Date().getFullYear() + 1 })),
    color: pick('color', (v) => str(v, 40, { label: 'Cor' })),
    plate: pick('plate', plateOf),
    vin: pick('vin', vinOf),
    km: pick('km', (v) => intOf(v, { label: 'Quilometragem', max: 2000000 })),
    price: pick('price', (v) => intOf(v, { label: 'Preço', min: 1, max: 10000000, required: true })),
    notes: pick('notes', (v) => str(v, 2000, { label: 'Observações' })),
    fuel: pick('fuel', (v) => optionOf(v, FUEL, 'Combustível')),
    gearbox: pick('gearbox', (v) => optionOf(v, GEARBOX, 'Caixa')),
    arrival_date: 'arrivalDate' in b || !base ? dateOf(b.arrivalDate, 'Previsão de chegada') : base.arrival_date,
    ready_date: 'readyDate' in b || !base ? dateOf(b.readyDate, 'Data de entrega') : base.ready_date,
    situation: base ? base.situation : 'transporte',
  };
  if ('situation' in b) {
    // "Entregue" resulta sempre da entrega de uma venda; não se marca à mão.
    if (!['transporte', 'preparacao', 'pronto'].includes(b.situation)) throw bad('Situação inválida.');
    f.situation = b.situation;
  }
  return f;
}

// ---------------------------------------------------------------- leitura
const CAR_SQL = `SELECT c.*, to_char(c.arrival_date, 'YYYY-MM-DD') AS arrival_date, to_char(c.ready_date, 'YYYY-MM-DD') AS ready_date,
  (c.ready_date IS NOT NULL AND c.ready_date <= CURRENT_DATE) AS ready_reached,
  (SELECT p.id FROM car_photos p WHERE p.car_id = c.id ORDER BY p.position, p.id LIMIT 1) AS cover_id,
  (SELECT COUNT(*)::int FROM car_photos p WHERE p.car_id = c.id) AS photo_count,
  pr.id AS process_id, pr.status AS process_status, pr.seller_id AS process_seller, pr.client_id AS process_client, CASE WHEN su.role = 'superadmin' THEN NULL ELSE su.name END AS process_seller_name
  FROM cars c
  LEFT JOIN processes pr ON pr.car_id = c.id AND pr.status IN ('aguardar','tramite','analise','aprovacao','aprovado')
  LEFT JOIN users su ON su.id = pr.seller_id`;
const photoUrl = (carId, id, thumb) => `/api/cars/${carId}/photos/${id}${thumb ? '?t=1' : ''}`;
// A situação passa a "Pronto para entrega" sozinha quando chega a data "disponível para entrega em".
const situationOf = (c) => (c.situation !== 'entregue' && c.situation !== 'pronto' && c.ready_reached ? 'pronto' : c.situation);
const publicCar = (c) => ({
  id: c.id, brand: c.brand, model: c.model, version: c.version, year: c.year, color: c.color, plate: c.plate, vin: c.vin, km: c.km,
  fuel: c.fuel, gearbox: c.gearbox,
  price: c.price, notes: c.notes, situation: situationOf(c), situationSet: c.situation, availability: c.availability,
  arrivalDate: c.arrival_date, readyDate: c.ready_date, photoCount: c.photo_count,
  cover: c.cover_id ? photoUrl(c.id, c.cover_id, true) : null, createdAt: c.created_at,
  share: c.share_token ? `/c/${c.share_token}` : null, // página pública do carro, para enviar a clientes
  // Carro travado: toda a equipa vê quem o tem; o cliente só aparece a quem tem acesso a ele (ver a ficha do carro).
  lock: c.process_id ? { sellerId: c.process_seller, sellerName: c.process_seller_name, status: c.process_status } : null,
});
const carName = (c) => [c.brand, c.model, c.version].filter(Boolean).join(' ');

/** Garante que todos os carros têm o código da ligação pública (os criados antes desta função ainda não o tinham). */
async function ensureShareTokens(rows) {
  for (const c of rows.filter((r) => !r.share_token)) {
    c.share_token = crypto.randomBytes(12).toString('hex');
    await q('UPDATE cars SET share_token = $2 WHERE id = $1 AND share_token IS NULL', [c.id, c.share_token]);
  }
  return rows;
}
async function getCar(id) {
  const c = await one(`${CAR_SQL} WHERE c.id = $1`, [id]);
  if (!c) throw new HttpError(404, 'Carro não encontrado.');
  await ensureShareTokens([c]);
  return c;
}

// Lista completa: disponíveis primeiro, depois por data de chegada. A procura e os filtros são feitos no ecrã.
/**
 * Preço e ligação de um vendedor para cada carro. A linha é criada na primeira vez (com o código da ligação);
 * o preço fica vazio enquanto o vendedor usar o sugerido.
 */
async function offersFor(sellerId, carIds) {
  if (!carIds.length) return new Map();
  let rows = await q('SELECT car_id, price, token FROM car_offers WHERE seller_id = $1 AND car_id = ANY($2::int[])', [sellerId, carIds]);
  const have = new Set(rows.map((r) => r.car_id));
  const missing = carIds.filter((id) => !have.has(id));
  if (missing.length) {
    for (const id of missing) await q('INSERT INTO car_offers (seller_id, car_id, token) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING', [sellerId, id, crypto.randomBytes(12).toString('hex')]);
    rows = await q('SELECT car_id, price, token FROM car_offers WHERE seller_id = $1 AND car_id = ANY($2::int[])', [sellerId, carIds]);
  }
  return new Map(rows.map((r) => [r.car_id, r]));
}
/** Para o vendedor: junta o preço dele e troca a ligação pública pela dele (página sem a marca do stand). */
function withOffer(car, offer) {
  if (!offer) return car;
  return { ...car, myPrice: offer.price, share: `/c/${offer.token}` };
}
async function catalogOf(user) {
  let token = (await one('SELECT share_token FROM users WHERE id = $1', [user.id])).share_token;
  if (!token) { token = crypto.randomBytes(12).toString('hex'); await q('UPDATE users SET share_token = $2 WHERE id = $1', [user.id, token]); }
  return `/v/${token}`;
}

route('GET', /^\/api\/cars$/, async ({ user }) => {
  const rows = await ensureShareTokens(await q(`${CAR_SQL} ORDER BY (c.availability = 'disponivel') DESC, (c.availability = 'entregue'), c.arrival_date NULLS LAST, c.id DESC`));
  const seller = user.role === 'seller';
  const offers = seller ? await offersFor(user.id, rows.map((c) => c.id)) : new Map();
  return {
    situations: SITUATIONS, availability: AVAILABILITY, fuel: FUEL, gearbox: GEARBOX,
    catalog: seller ? await catalogOf(user) : null, // a página pública do vendedor, com todos os carros disponíveis
    cars: rows.map((c) => withOffer(publicCar(c), offers.get(c.id))),
  };
}, { permission: 'cars.view' });

// O vendedor define o seu preço para um carro (vazio = volta a usar o sugerido). É o preço que aparece na página dele.
route('PUT', /^\/api\/cars\/(\d+)\/my-price$/, async ({ user, params, body: b }) => {
  const id = Number(params[0]);
  await getCar(id);
  const price = intOf(b.price, { label: 'Preço', min: 1, max: 10000000 });
  await offersFor(user.id, [id]);
  await q('UPDATE car_offers SET price = $3 WHERE seller_id = $1 AND car_id = $2', [user.id, id, price]);
  return { ok: true, myPrice: price };
}, { permission: 'cars.view' });

route('GET', /^\/api\/cars\/(\d+)$/, async ({ user, params }) => {
  const id = Number(params[0]);
  const c = await getCar(id);
  const photos = await q('SELECT id, slot FROM car_photos WHERE car_id = $1 ORDER BY position, id', [id]);
  let car = publicCar(c);
  if (user.role === 'seller') car = withOffer(car, (await offersFor(user.id, [id])).get(id));
  // Documentos do carro (compra, importação, matrícula…): só o proprietário os vê.
  if (can(user, 'cars.manage')) {
    const files = await q('SELECT id, kind, name, mime, size, chunks, created_at FROM car_docs WHERE complete AND car_id = $1 ORDER BY id', [id]);
    car.docs = CAR_DOCS.map(([kind, label]) => ({ kind, label, max: MAX_PER_KIND,
      files: files.filter((f) => f.kind === kind).map((f) => ({ id: f.id, name: f.name, mime: f.mime, size: f.size, chunks: f.chunks, createdAt: f.created_at })) }));
  }
  if (car.lock) {
    const mine = isOwner(user) || c.process_seller === user.id
      || (await q('SELECT 1 FROM client_grants WHERE client_id = $1 AND seller_id = $2', [c.process_client, user.id])).length > 0;
    if (mine) {
      const cl = await one('SELECT name FROM clients WHERE id = $1', [c.process_client]);
      Object.assign(car.lock, { processId: c.process_id, clientId: c.process_client, clientName: cl ? cl.name : '' });
    }
  }
  return {
    ...car,
    photos: photos.map((p) => ({ id: p.id, slot: p.slot, url: photoUrl(id, p.id, false), thumb: photoUrl(id, p.id, true) })),
    photoSlots: PHOTO_SLOTS.map(([key, label]) => ({ key, label })), fuelOptions: FUEL, gearboxOptions: GEARBOX,
    history: await historyOf('car', id),
  };
}, { permission: 'cars.view' });

// ---------------------------------------------------------------- cadastro e edição (proprietário)
const dupPlate = (e) => (/idx_cars_plate|unique/i.test(String(e && e.message)) ? new HttpError(409, 'Já existe um carro com esta matrícula.') : e);

route('POST', /^\/api\/cars$/, async ({ user, body: b }) => {
  const f = carFields(b);
  const id = await tx(async (run) => {
    const row = (await run(`INSERT INTO cars (brand, model, version, year, color, plate, vin, km, price, notes, situation, arrival_date, ready_date, created_by, fuel, gearbox, share_token)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17) RETURNING id`,
      [f.brand, f.model, f.version, f.year, f.color, f.plate, f.vin, f.km, f.price, f.notes, f.situation, f.arrival_date, f.ready_date, user.id, f.fuel, f.gearbox, crypto.randomBytes(12).toString('hex')]))[0];
    await history('car', row.id, user.id, `Carro adicionado ao estoque: ${carName(f)}.`, run);
    return row.id;
  }).catch((e) => { throw dupPlate(e); });
  return { id };
}, { permission: 'cars.manage' });

const LABELS = { brand: 'marca', model: 'modelo', version: 'versão', year: 'ano', color: 'cor', plate: 'matrícula', vin: 'chassis', km: 'quilometragem', fuel: 'combustível', gearbox: 'caixa',
  price: 'preço', notes: 'observações', arrival_date: 'previsão de chegada', ready_date: 'disponível para entrega em' };
const ptDate = (iso) => (iso ? iso.split('-').reverse().join('/') : 'sem data');

route('PATCH', /^\/api\/cars\/(\d+)$/, async ({ user, params, body: b }) => {
  const id = Number(params[0]);
  await tx(async (run) => {
    await run('SELECT id FROM cars WHERE id = $1 FOR UPDATE', [id]);
    const c = (await run(`${CAR_SQL} WHERE c.id = $1`, [id]))[0];
    if (!c) throw new HttpError(404, 'Carro não encontrado.');
    if (c.situation === 'entregue') throw bad('Este carro já foi entregue e não pode ser alterado.');
    const f = carFields(b, c);
    await run(`UPDATE cars SET brand=$1, model=$2, version=$3, year=$4, color=$5, plate=$6, vin=$7, km=$8, price=$9, notes=$10, situation=$11, arrival_date=$12, ready_date=$13, fuel=$15, gearbox=$16 WHERE id=$14`,
      [f.brand, f.model, f.version, f.year, f.color, f.plate, f.vin, f.km, f.price, f.notes, f.situation, f.arrival_date, f.ready_date, id, f.fuel, f.gearbox]);
    const changes = [];
    for (const k of Object.keys(LABELS)) {
      if (f[k] === c[k]) continue;
      if (k === 'price') changes.push(`preço ${c.price} € → ${f.price} €`);
      else if (k.endsWith('_date')) changes.push(`${LABELS[k]}: ${ptDate(f[k])}`);
      else changes.push(LABELS[k]);
    }
    if (f.situation !== c.situation) changes.push(`situação → ${SITUATIONS[f.situation]}`);
    if (changes.length) await history('car', id, user.id, `Carro alterado: ${changes.join(', ')}.`, run);
  }).catch((e) => { throw dupPlate(e); });
  return { ok: true };
}, { permission: 'cars.manage' });

// ---------------------------------------------------------------- fotografias
const isJpeg = (b) => b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff;

// Corpo: 4 bytes com o tamanho da miniatura, a miniatura (JPEG) e depois a fotografia (JPEG).
route('POST', /^\/api\/cars\/(\d+)\/photos$/, async ({ user, params, body, query }) => {
  const id = Number(params[0]);
  const slot = query.get('slot') || null; // fotografia padrão (frente, traseira…) ou, sem slot, uma fotografia extra
  if (slot && !SLOT.has(slot)) throw bad('Fotografia padrão inválida.');
  await rateLimit(`carphoto|${user.id}`, 200);
  if (body.length < 8) throw bad('Fotografia inválida.');
  const n = body.readUInt32BE(0);
  if (n < 4 || n > THUMB_MAX || 4 + n >= body.length) throw bad('Fotografia inválida.');
  const thumb = body.subarray(4, 4 + n), data = body.subarray(4 + n);
  if (!isJpeg(thumb) || !isJpeg(data)) throw bad('Formato de fotografia não aceite.');
  const pid = await tx(async (run) => {
    const c = (await run('SELECT id, situation FROM cars WHERE id = $1 FOR UPDATE', [id]))[0];
    if (!c) throw new HttpError(404, 'Carro não encontrado.');
    // Uma fotografia padrão substitui a que já estava nesse lugar.
    if (slot) await run('DELETE FROM car_photos WHERE car_id = $1 AND slot = $2', [id, slot]);
    const { n: count, last, first } = (await run('SELECT COUNT(*)::int AS n, COALESCE(MAX(position), 0) AS last, COALESCE(MIN(position), 0) AS first FROM car_photos WHERE car_id = $1', [id]))[0];
    if (count >= MAX_PHOTOS) throw bad(`Cada carro pode ter até ${MAX_PHOTOS} fotografias.`);
    // A fotografia da frente passa a ser a capa (pode mudar-se depois).
    const row = (await run('INSERT INTO car_photos (car_id, position, data, thumb, slot) VALUES ($1,$2,$3,$4,$5) RETURNING id', [id, slot === 'frente' ? first - 1 : last + 1, data, thumb, slot]))[0];
    if (count === 0) await history('car', id, user.id, 'Primeira fotografia adicionada.', run);
    return row.id;
  });
  return { id: pid };
}, { permission: 'cars.manage', raw: PHOTO_MAX + THUMB_MAX + 4 });

// As fotografias do estoque são vistas por toda a equipa. O endereço nunca muda de conteúdo, por isso pode ficar guardado no navegador.
route('GET', /^\/api\/cars\/(\d+)\/photos\/(\d+)$/, async ({ params, query }) => {
  const col = query.get('t') ? 'thumb' : 'data';
  const p = await one(`SELECT ${col} AS bytes FROM car_photos WHERE id = $1 AND car_id = $2`, [Number(params[1]), Number(params[0])]);
  if (!p) throw new HttpError(404, 'Fotografia não encontrada.');
  return new Binary(Buffer.from(p.bytes), 'image/jpeg', 'private, max-age=31536000, immutable');
}, { permission: 'cars.view' });

route('DELETE', /^\/api\/cars\/(\d+)\/photos\/(\d+)$/, async ({ user, params }) => {
  const id = Number(params[0]);
  const gone = await q('DELETE FROM car_photos WHERE id = $1 AND car_id = $2 RETURNING id', [Number(params[1]), id]);
  if (!gone.length) throw new HttpError(404, 'Fotografia não encontrada.');
  await history('car', id, user.id, 'Fotografia removida.');
  return { ok: true };
}, { permission: 'cars.manage' });

// Tornar capa: a fotografia passa para a primeira posição.
route('POST', /^\/api\/cars\/(\d+)\/photos\/(\d+)\/cover$/, async ({ params }) => {
  const id = Number(params[0]);
  const done = await q(`UPDATE car_photos SET position = (SELECT COALESCE(MIN(position), 0) - 1 FROM car_photos WHERE car_id = $2) WHERE id = $1 AND car_id = $2 RETURNING id`,
    [Number(params[1]), id]);
  if (!done.length) throw new HttpError(404, 'Fotografia não encontrada.');
  return { ok: true };
}, { permission: 'cars.manage' });

// ---------------------------------------------------------------- páginas públicas (partilha por WhatsApp)
// Quem tem a ligação vê o anúncio: fotografias, preço e dados de venda. Nada de matrícula, chassis ou cliente.
// Há duas versões. A do stand mostra o preço sugerido e a marca do stand. A do vendedor ("marca branca") mostra o
// preço do vendedor e só o nome, a fotografia e o telefone dele, sem a marca do stand.
// É destas páginas que o WhatsApp tira a fotografia e o título que mostra junto da mensagem.
const html = (v) => String(v ?? '').replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
const spaced = (n) => String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
const euro = (n) => `${spaced(n)} €`;
const TOKEN = /^[0-9a-f]{24}$/;
const originOf = (req) => `${config.cookieSecure ? 'https' : 'http'}://${req.headers.host}`;

/** A quem pertence uma ligação de carro: ao stand (preço sugerido) ou a um vendedor ativo (preço dele). */
async function resolveShare(token) {
  if (!TOKEN.test(token)) return null;
  const own = await one(`${CAR_SQL} WHERE c.share_token = $1`, [token]);
  if (own) return { c: own, price: own.price, seller: null };
  const offer = await one('SELECT o.car_id, o.price, u.id, u.name, u.phone, u.photo_tag FROM car_offers o JOIN users u ON u.id = o.seller_id WHERE o.token = $1 AND u.active', [token]);
  if (!offer) return null;
  const c = await one(`${CAR_SQL} WHERE c.id = $1`, [offer.car_id]);
  return c ? { c, price: offer.price ?? c.price, seller: offer } : null;
}
/** Quem assina a página: o vendedor ou, na página do stand, o stand. */
async function brandOf(seller, base) {
  if (seller) return { name: seller.name, phone: seller.phone, photo: seller.photo_tag ? `${base}/vendedor?v=${seller.photo_tag}` : null, stand: false };
  const stand = await require('./profile').getSettings();
  return { name: stand.standName, phone: stand.phone, address: stand.address, stand: true };
}
const specsOf = (c) => [c.year, c.km !== null && c.km !== undefined ? `${spaced(c.km)} km` : null, FUEL[c.fuel], GEARBOX[c.gearbox]].filter(Boolean).join(' · ');
const whenOf = (c) => (situationOf(c) === 'pronto' ? 'Pronto para entrega' : c.ready_date ? `Entrega a partir de ${ptDate(c.ready_date)}` : null);

function publicPage(brand, title, body, head = '') {
  const tel = brand.phone ? brand.phone.replace(/[^\d+]/g, '') : '';
  const wa = tel ? (tel.startsWith('+') ? tel.slice(1) : tel.length === 9 ? `351${tel}` : tel) : '';
  return new Binary(Buffer.from(`<!doctype html><html lang="pt-PT"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex"><title>${html(title)}</title>${head}
<style>@font-face{font-family:Inter;src:url(/assets/inter.woff2) format('woff2');font-weight:100 900;font-display:swap}
*{box-sizing:border-box;margin:0}body{background:#000;color:#fff;font:16px/1.5 Inter,system-ui,sans-serif;-webkit-font-smoothing:antialiased;min-height:100vh;
background-image:radial-gradient(60% 40% at 90% 100%,rgba(200,24,38,.28),transparent 70%),radial-gradient(50% 36% at 0 0,rgba(200,24,38,.18),transparent 70%);background-attachment:fixed}
a{color:inherit;text-decoration:none}main{max-width:760px;margin:0 auto;padding:26px 18px 56px}main.wide{max-width:1080px}
.logo{display:block;width:150px;aspect-ratio:253/76;background:#fff;-webkit-mask:url(/assets/logo-brm.png) center/contain no-repeat;mask:url(/assets/logo-brm.png) center/contain no-repeat;margin-bottom:26px}
.who{display:flex;align-items:center;gap:14px;margin-bottom:24px}.who img,.who i{width:56px;height:56px;border-radius:50%;object-fit:cover;border:1px solid rgba(255,255,255,.26);flex:none}
.who i{display:grid;place-items:center;font-style:normal;font-weight:650;background:rgba(255,255,255,.1)}.who b{display:block;font-size:19px;font-weight:600;letter-spacing:-.01em}.who small{color:rgba(255,255,255,.6);font-size:14px}
.card{display:block;border:1px solid rgba(255,255,255,.14);border-radius:24px;overflow:hidden;background:linear-gradient(165deg,rgba(255,255,255,.08),rgba(255,255,255,.02))}
.card img{display:block;width:100%;aspect-ratio:4/3;object-fit:cover}.noimg{aspect-ratio:4/3;background:rgba(255,255,255,.04)}.in{padding:24px}h1{font-size:30px;font-weight:600;letter-spacing:-.03em;line-height:1.1}
h2{font-size:18px;font-weight:600;letter-spacing:-.02em;line-height:1.2}.price{font-size:28px;font-weight:650;letter-spacing:-.03em;margin:8px 0 14px}.grid .price{font-size:21px;margin:6px 0 2px}
.tag{display:inline-block;padding:5px 12px;border-radius:999px;font-size:13px;font-weight:600;background:rgba(255,255,255,.1);border:1px solid rgba(255,255,255,.16);margin:0 6px 6px 0}
.ok{color:#3fd47e}.off{color:#ffb648}dl{display:grid;grid-template-columns:auto 1fr;gap:8px 18px;margin-top:18px;font-size:15px}dt{color:rgba(255,255,255,.5)}
.more{display:grid;gap:12px;margin-top:14px}.more img{border-radius:18px;border:1px solid rgba(255,255,255,.12);width:100%;display:block}
.grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(250px,1fr));gap:18px}.grid .in{padding:16px 18px 18px}.sub{color:rgba(255,255,255,.62);font-size:14px}
.cta{display:flex;flex-wrap:wrap;gap:10px;margin-top:22px}.btn{display:inline-flex;align-items:center;justify-content:center;min-height:48px;padding:0 22px;border-radius:999px;font-weight:600;border:1px solid rgba(255,255,255,.26);background:rgba(255,255,255,.08)}
.btn.wa{color:#06210f;background:#3fd47e;border-color:#3fd47e}.foot{margin-top:28px;text-align:center;color:rgba(255,255,255,.7)}.foot b{color:#fff;display:block;font-size:18px}p.note{color:rgba(255,255,255,.7);margin-top:8px}</style></head>
<body>${body(`${brand.stand ? `<span class="logo" role="img" aria-label="${html(brand.name)}"></span>`
    : `<div class="who">${brand.photo ? `<img src="${brand.photo}" alt="">` : `<i>${html(brand.name.trim().split(/\s+/).map((p) => p[0]).slice(0, 2).join('').toUpperCase())}</i>`}<div><b>${html(brand.name)}</b><small>${brand.phone ? html(brand.phone) : 'Automóveis'}</small></div></div>`}`,
  `${tel ? `<div class="cta"><a class="btn wa" href="https://wa.me/${wa}">Falar no WhatsApp</a><a class="btn" href="tel:${html(tel)}">Ligar ${html(brand.phone)}</a></div>` : ''}
   ${brand.stand ? `<p class="foot"><b>${html(brand.name)}</b>${brand.address ? html(brand.address) : ''}</p>` : ''}`)}</body></html>`),
  // Sem guardar em memória: quando o vendedor muda o preço, quem abrir a ligação tem de ver logo o preço novo.
  'text/html; charset=utf-8', 'no-store, max-age=0');
}
const gone = (brand) => publicPage(brand, brand.name, (top, foot) => `<main>${top}<div class="card"><div class="in"><h1>Este carro já não está disponível</h1><p class="note">Fale connosco para ver o que há em estoque.</p></div></div>${foot}</main>`);

route('GET', /^\/c\/([0-9a-f]{24})$/, async ({ req, params }) => {
  await rateLimit(`share|${req.ip}`, 600);
  const hit = await resolveShare(params[0]);
  const base = `/c/${params[0]}`;
  if (!hit || hit.c.availability === 'entregue') return gone(await brandOf(hit && hit.seller, base));
  const { c, price } = hit, brand = await brandOf(hit.seller, base), name = carName(c), origin = originOf(req);
  const photos = await q('SELECT id FROM car_photos WHERE car_id = $1 ORDER BY position, id', [c.id]);
  const free = c.availability === 'disponivel', when = whenOf(c);
  const desc = [specsOf(c), c.color ? `Cor: ${c.color}` : null, when].filter(Boolean).join(' · ');
  const row = (k, v) => (v ? `<dt>${k}</dt><dd>${html(v)}</dd>` : '');
  return publicPage(brand, `${name} · ${euro(price)}`, (top, foot) => `<main>${top}<div class="card">${photos[0] ? `<img src="${base}/f/${photos[0].id}" alt="${html(name)}">` : ''}<div class="in">
    <h1>${html(name)}</h1><p class="price">${euro(price)}</p>
    <span class="tag ${free ? 'ok' : 'off'}">${free ? 'Disponível' : 'Reservado'}</span>${when ? `<span class="tag">${html(when)}</span>` : ''}
    <dl>${row('Ano', c.year)}${row('Quilometragem', c.km !== null ? `${spaced(c.km)} km` : null)}${row('Combustível', FUEL[c.fuel])}${row('Caixa', GEARBOX[c.gearbox])}${row('Cor', c.color)}</dl></div></div>
    ${photos.length > 1 ? `<div class="more">${photos.slice(1).map((p) => `<img src="${base}/f/${p.id}" alt="${html(name)}" loading="lazy">`).join('')}</div>` : ''}${foot}</main>`,
  `<meta property="og:type" content="website"><meta property="og:site_name" content="${html(brand.name)}"><meta property="og:title" content="${html(`${name} · ${euro(price)}`)}">
<meta property="og:description" content="${html(desc)}"><meta name="description" content="${html(desc)}"><meta property="og:url" content="${origin}${base}">
${photos[0] ? `<meta property="og:image" content="${origin}${base}/f/${photos[0].id}?t=1"><meta property="og:image:type" content="image/jpeg"><meta property="og:image:width" content="560"><meta property="og:image:height" content="420"><meta name="twitter:card" content="summary_large_image">` : ''}`);
}, { public: true });

// Fotografias da página pública: só as do carro a que o código pertence.
route('GET', /^\/c\/([0-9a-f]{24})\/f\/(\d+)$/, async ({ params, query }) => {
  const hit = await resolveShare(params[0]);
  if (!hit || hit.c.availability === 'entregue') throw new HttpError(404, 'Fotografia não encontrada.');
  const p = await one(`SELECT ${query.get('t') ? 'thumb' : 'data'} AS bytes FROM car_photos WHERE id = $1 AND car_id = $2`, [Number(params[1]), hit.c.id]);
  if (!p) throw new HttpError(404, 'Fotografia não encontrada.');
  return new Binary(Buffer.from(p.bytes), 'image/jpeg', 'public, max-age=86400');
}, { public: true });

// Fotografia do vendedor, nas páginas dele (ligação de um carro ou página com todos os carros).
route('GET', /^\/(c|v)\/([0-9a-f]{24})\/vendedor$/, async ({ params }) => {
  const u = params[0] === 'v'
    ? await one('SELECT id FROM users WHERE share_token = $1 AND active', [params[1]])
    : await one('SELECT u.id FROM car_offers o JOIN users u ON u.id = o.seller_id WHERE o.token = $1 AND u.active', [params[1]]);
  const p = u && await one('SELECT mime, data FROM user_photos WHERE user_id = $1', [u.id]);
  if (!p) throw new HttpError(404, 'Fotografia não encontrada.');
  return new Binary(Buffer.from(p.data), p.mime, 'public, max-age=86400');
}, { public: true });

// Página do vendedor: todos os carros disponíveis, aos preços dele, sem a marca do stand.
route('GET', /^\/v\/([0-9a-f]{24})$/, async ({ req, params }) => {
  await rateLimit(`share|${req.ip}`, 600);
  const seller = await one('SELECT id, name, phone, photo_tag FROM users WHERE share_token = $1 AND active', [params[0]]);
  if (!seller) throw new HttpError(404, 'Página não encontrada.');
  const base = `/v/${params[0]}`, brand = await brandOf(seller, base), origin = originOf(req);
  const cars = await q(`${CAR_SQL} WHERE c.availability = 'disponivel' ORDER BY c.id DESC`);
  const offers = await offersFor(seller.id, cars.map((c) => c.id));
  const first = cars.find((c) => c.cover_id);
  return publicPage(brand, `${seller.name} · Carros disponíveis`, (top, foot) => `<main class="wide">${top}
    ${cars.length ? `<div class="grid">${cars.map((c, i) => { const o = offers.get(c.id), link = `/c/${o.token}`; return `<a class="card" href="${link}">
      ${c.cover_id ? `<img src="${link}/f/${c.cover_id}?t=1" alt="${html(carName(c))}"${i > 5 ? ' loading="lazy"' : ''}>` : '<div class="noimg"></div>'}
      <div class="in"><h2>${html(carName(c))}</h2><p class="price">${euro(o.price ?? c.price)}</p><p class="sub">${html(specsOf(c))}</p></div></a>`; }).join('')}</div>`
      : '<div class="card"><div class="in"><h1>Sem carros disponíveis de momento</h1><p class="note">Fale comigo para saber o que está a chegar.</p></div></div>'}${foot}</main>`,
  `<meta property="og:type" content="website"><meta property="og:title" content="${html(`${seller.name} · ${cars.length} carro${cars.length === 1 ? '' : 's'} disponíve${cars.length === 1 ? 'l' : 'is'}`)}">
<meta property="og:url" content="${origin}${base}">${first ? `<meta property="og:image" content="${origin}/c/${offers.get(first.id).token}/f/${first.cover_id}?t=1">` : ''}`);
}, { public: true });

// ---------------------------------------------------------------- documentos do carro (só o proprietário)
// Mesmo envio em pedaços dos documentos de clientes: declarar, mandar os pedaços, confirmar.
// Pedido só na altura de usar, para os dois módulos não dependerem um do outro ao arrancar.
const fileParts = () => require('./clients');

route('POST', /^\/api\/cars\/(\d+)\/docs$/, async ({ user, params, body: b }) => {
  const id = Number(params[0]);
  const { CHUNK, FILE_MAX } = fileParts();
  if (!CAR_DOC.has(b.kind)) throw bad('Tipo de documento inválido.');
  const name = str(b.name, 120, { required: true, label: 'Nome do ficheiro' });
  const size = Number(b.size);
  if (!Number.isInteger(size) || size <= 0) throw bad('Ficheiro vazio.');
  if (size > FILE_MAX) throw new HttpError(413, 'O ficheiro tem mais de 15 MB.');
  await rateLimit(`cardoc|${user.id}`, 200);
  return tx(async (run) => {
    if (!(await run('SELECT id FROM cars WHERE id = $1 FOR UPDATE', [id])).length) throw new HttpError(404, 'Carro não encontrado.');
    await run(`DELETE FROM car_docs WHERE car_id = $1 AND NOT complete AND created_at < now() - interval '1 hour'`, [id]);
    const n = (await run('SELECT COUNT(*)::int AS n FROM car_docs WHERE car_id = $1 AND kind = $2', [id, b.kind]))[0].n;
    if (n >= MAX_PER_KIND) throw bad(`"${CAR_DOC.get(b.kind)}" aceita no máximo ${MAX_PER_KIND} ficheiros.`);
    const chunks = Math.ceil(size / CHUNK);
    const row = (await run('INSERT INTO car_docs (car_id, kind, name, size, chunks, uploaded_by) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id', [id, b.kind, name, size, chunks, user.id]))[0];
    return { id: row.id, chunks, chunkSize: CHUNK };
  });
}, { permission: 'cars.manage' });

const carDoc = async (id) => {
  const d = await one('SELECT * FROM car_docs WHERE id = $1', [id]);
  if (!d) throw new HttpError(404, 'Documento não encontrado.');
  return d;
};

route('POST', /^\/api\/cardocs\/(\d+)\/chunks\/(\d+)$/, async ({ user, params, body }) => {
  const { CHUNK, sniff } = fileParts();
  const seq = Number(params[1]);
  await rateLimit(`chunk|${user.id}`, 600);
  const doc = await carDoc(Number(params[0]));
  if (doc.complete) throw bad('Este documento já foi entregue.');
  if (seq >= doc.chunks) throw bad('Pedaço fora do ficheiro.');
  if (body.length !== (seq === doc.chunks - 1 ? doc.size - CHUNK * (doc.chunks - 1) : CHUNK)) throw bad('Pedaço com tamanho errado.');
  if (seq === 0 && !sniff(body)) {
    await q('DELETE FROM car_docs WHERE id = $1', [doc.id]);
    throw bad('Formato não aceite. Envie PDF ou fotografia (JPG, PNG, HEIC).');
  }
  await q('INSERT INTO car_doc_chunks (doc_id, seq, data) VALUES ($1,$2,$3) ON CONFLICT (doc_id, seq) DO UPDATE SET data = EXCLUDED.data', [doc.id, seq, body]);
  return { ok: true };
}, { permission: 'cars.manage', raw: 1024 * 1024 });

route('POST', /^\/api\/cardocs\/(\d+)\/complete$/, async ({ user, params }) => {
  const { sniff } = fileParts();
  return tx(async (run) => {
    const doc = (await run('SELECT * FROM car_docs WHERE id = $1 FOR UPDATE', [Number(params[0])]))[0];
    if (!doc) throw new HttpError(404, 'Documento não encontrado.');
    if (doc.complete) return { ok: true };
    const sum = (await run('SELECT COUNT(*)::int AS n, COALESCE(SUM(octet_length(data)), 0)::int AS bytes FROM car_doc_chunks WHERE doc_id = $1', [doc.id]))[0];
    if (sum.n !== doc.chunks || sum.bytes !== doc.size) throw bad('O envio ficou incompleto. Tente de novo.');
    const mime = sniff(Buffer.from((await run('SELECT data FROM car_doc_chunks WHERE doc_id = $1 AND seq = 0', [doc.id]))[0].data));
    if (!mime) throw bad('Formato não aceite. Envie PDF ou fotografia (JPG, PNG, HEIC).');
    await run('UPDATE car_docs SET complete = TRUE, mime = $2 WHERE id = $1', [doc.id, mime]);
    await history('car', doc.car_id, user.id, `Documento do carro enviado: ${CAR_DOC.get(doc.kind)}.`, run);
    return { ok: true };
  });
}, { permission: 'cars.manage' });

route('GET', /^\/api\/cardocs\/(\d+)\/chunks\/(\d+)$/, async ({ params }) => {
  const doc = await carDoc(Number(params[0]));
  const ch = doc.complete && await one('SELECT data FROM car_doc_chunks WHERE doc_id = $1 AND seq = $2', [doc.id, Number(params[1])]);
  if (!ch) throw new HttpError(404, 'Documento não encontrado.');
  return new Binary(Buffer.from(ch.data), 'application/octet-stream', 'private, no-store');
}, { permission: 'cars.manage' });

route('DELETE', /^\/api\/cardocs\/(\d+)$/, async ({ user, params }) => {
  const doc = await carDoc(Number(params[0]));
  await q('DELETE FROM car_docs WHERE id = $1', [doc.id]);
  if (doc.complete) await history('car', doc.car_id, user.id, `Documento do carro removido: ${CAR_DOC.get(doc.kind)}.`);
  return { ok: true };
}, { permission: 'cars.manage' });

module.exports = { SITUATIONS, AVAILABILITY, carName, situationOf };
