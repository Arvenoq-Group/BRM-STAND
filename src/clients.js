'use strict';
// Módulo 3 — leads, clientes, documentos, segundo titular e liberações de acesso.

const { q, one, tx } = require('./db');
const { history, historyOf, HttpError, bad, str, emailOf, rateLimit, Binary, route, isOwner } = require('./core');
const { phoneOf } = require('./profile');

const HOUSING = { propria: 'Própria', arrendada: 'Arrendada', familiares: 'De familiares', outra: 'Outra' };
const CONTRACT = { sem_termo: 'Sem termo (efetivo)', a_termo: 'A termo', temporario: 'Temporário', independente: 'Independente', reformado: 'Reformado', outro: 'Outro' };
// Documentos: obrigatórios primeiro. `max` é o número de ficheiros aceites em cada um.
const DOCS = [
  { kind: 'identidade', label: 'Identidade', required: true, max: 2, hint: 'Frente e verso' },
  { kind: 'recibos', label: '3 últimos recibos de vencimento', required: true, max: 4 },
  { kind: 'nib', label: 'NIB', required: true, max: 1 },
  { kind: 'morada', label: 'Comprovativo de morada (fatura)', required: true, max: 1 },
  { kind: 'contrato', label: 'Contrato de trabalho', required: false, max: 1 },
  { kind: 'efetividade', label: 'Declaração de efetividade', required: false, max: 1 },
  { kind: 'irs', label: 'IRS', required: false, max: 1 },
  { kind: 'crc', label: 'Mapa CRC do Banco de Portugal', required: false, max: 1 },
];
const DOC = new Map(DOCS.map((d) => [d.kind, d]));
const REQUIRED = DOCS.filter((d) => d.required);
const FILE_MAX = 15 * 1024 * 1024;
const CHUNK = 1024 * 1024; // cada ficheiro viaja em pedaços de 1 MB, para caber nos limites do alojamento

// ---------------------------------------------------------------- validação
const nat = (v, label, max) => {
  if (v === undefined || v === null || v === '') return null;
  const n = Number(String(v).replace(/\s/g, '').replace(',', '.'));
  if (!Number.isFinite(n) || n < 0 || n > max) throw bad(`${label} inválido.`);
  return Math.round(n);
};
const oneOf = (v, set, label) => {
  if (v === undefined || v === null || v === '') return null;
  if (!Object.hasOwn(set, v)) throw bad(`${label} inválido.`);
  return v;
};
const FIELDS = {
  name: (v) => str(v, 80, { required: true, label: 'Nome' }),
  phone: (v) => phoneOf(v),
  email: (v) => (v === undefined || v === null || String(v).trim() === '' ? null : emailOf(v)),
  housing: (v) => oneOf(v, HOUSING, 'Tipo de habitação'),
  yearsPt: (v) => nat(v, 'Anos em Portugal', 100),
  yearsCompany: (v) => nat(v, 'Anos na empresa', 80),
  contract: (v) => oneOf(v, CONTRACT, 'Tipo de contrato'),
  income: (v) => nat(v, 'Rendimento mensal líquido', 1000000),
  rent: (v) => nat(v, 'Renda ou prestação da casa', 1000000),
  maxDown: (v) => nat(v, 'Entrada máxima', 10000000),
  maxInstallment: (v) => nat(v, 'Prestação máxima', 1000000),
};
const COLUMN = { name: 'name', phone: 'phone', email: 'email', housing: 'housing', yearsPt: 'years_pt', yearsCompany: 'years_company', contract: 'contract',
  income: 'income', rent: 'rent', maxDown: 'max_down', maxInstallment: 'max_installment' };
const FIELD_LABEL = { name: 'nome', phone: 'telefone', email: 'e-mail', housing: 'habitação', yearsPt: 'anos em Portugal', yearsCompany: 'anos na empresa', contract: 'contrato de trabalho',
  income: 'rendimento', rent: 'renda', maxDown: 'entrada máxima', maxInstallment: 'prestação máxima' };
// "Entrada máxima" e "prestação máxima" são do negócio: ficam só no primeiro titular.
const SECOND_FIELDS = ['name', 'phone', 'email', 'housing', 'yearsPt', 'yearsCompany', 'contract', 'income', 'rent'];

// ---------------------------------------------------------------- acesso
/**
 * Confere se o utilizador pode ver este cliente e devolve a ficha (sempre a do primeiro titular).
 * Nível: 'owner' (proprietário) · 'seller' (vendedor responsável) · 'granted' (vendedor a quem foi liberado).
 */
async function clientAccess(user, id, run = q) {
  const c = (await run('SELECT * FROM clients WHERE id = $1 AND second_of IS NULL', [id]))[0];
  if (isOwner(user)) {
    if (!c) throw new HttpError(404, 'Cliente não encontrado.');
    return { client: c, level: 'owner' };
  }
  if (c && c.seller_id === user.id) return { client: c, level: 'seller' };
  if (c && (await run('SELECT 1 FROM client_grants WHERE client_id = $1 AND seller_id = $2', [id, user.id])).length) return { client: c, level: 'granted' };
  throw new HttpError(403, 'Não tem acesso a este cliente.'); // a mesma resposta quer exista quer não
}
const canEdit = (level) => level === 'owner' || level === 'seller';
const secondOf = (id, run = q) => run('SELECT * FROM clients WHERE second_of = $1 ORDER BY id LIMIT 1', [id]).then((r) => r[0]);

// ---------------------------------------------------------------- leitura
const person = (c) => ({
  id: c.id, name: c.name, phone: c.phone, email: c.email, housing: c.housing, yearsPt: c.years_pt, yearsCompany: c.years_company,
  contract: c.contract, income: c.income, rent: c.rent,
});
/** Lista de verificação de um titular: cada documento com os ficheiros entregues. */
function checklist(files) {
  return DOCS.map((d) => ({ ...d, files: files.filter((f) => f.kind === d.kind).map((f) => ({ id: f.id, name: f.name, mime: f.mime, size: f.size, chunks: f.chunks, createdAt: f.created_at })) }));
}
const missingIn = (list) => list.filter((d) => d.required && !d.files.length).length;
const ACTIVE = ['aguardar', 'tramite', 'analise', 'aprovacao', 'aprovado'];
/** Etiqueta da ficha. `proc` é o último processo de venda do cliente (ou nada). */
function labelOf(c, missing, proc) {
  if (c.archived_at) return { key: 'arquivado', text: 'Arquivado' };
  if (c.stage === 'lead') return { key: 'lead', text: 'Lead' };
  if (proc && proc.status === 'aprovado') return { key: 'vendido', text: 'Vendido, por entregar' };
  if (proc && ACTIVE.includes(proc.status)) return { key: 'financiamento', text: 'Em financiamento' };
  if (missing > 0) return { key: 'docs', text: `Documentos em falta (${missing})` };
  if (proc && proc.status === 'reprovado') return { key: 'reprovado', text: 'Reprovado' };
  return { key: 'pronto', text: 'Pronto para ligar' };
}
/** Último processo de cada cliente. */
const lastProcesses = async (ids = null) => new Map((await q(
  `SELECT DISTINCT ON (p.client_id) p.client_id, p.id, p.status, p.car_id, c.brand, c.model FROM processes p JOIN cars c ON c.id = p.car_id
   ${ids ? 'WHERE p.client_id = ANY($1::int[])' : ''} ORDER BY p.client_id, p.id DESC`, ids ? [ids] : [])).map((p) => [p.client_id, p]));

route('GET', /^\/api\/clients$/, async ({ user }) => {
  const rows = isOwner(user)
    ? await q(`SELECT c.*, CASE WHEN u.role = 'superadmin' THEN NULL ELSE u.name END AS seller_name, FALSE AS granted FROM clients c JOIN users u ON u.id = c.seller_id WHERE c.second_of IS NULL ORDER BY c.id DESC`)
    : await q(`SELECT c.*, CASE WHEN u.role = 'superadmin' THEN NULL ELSE u.name END AS seller_name, (c.seller_id <> $1) AS granted FROM clients c JOIN users u ON u.id = c.seller_id
               WHERE c.second_of IS NULL AND (c.seller_id = $1 OR EXISTS (SELECT 1 FROM client_grants g WHERE g.client_id = c.id AND g.seller_id = $1)) ORDER BY c.id DESC`, [user.id]);
  // Documentos obrigatórios já entregues, por titular (o segundo titular conta na ficha do primeiro).
  const have = await q(`SELECT COALESCE(c.second_of, c.id) AS pid, c.id AS cid, d.kind FROM client_docs d JOIN clients c ON c.id = d.client_id WHERE d.complete GROUP BY 1, 2, 3`);
  const seconds = await q('SELECT id, second_of FROM clients WHERE second_of IS NOT NULL');
  const done = new Set(have.map((h) => `${h.cid}|${h.kind}`));
  const missingFor = (cid) => REQUIRED.filter((d) => !done.has(`${cid}|${d.kind}`)).length;
  const procs = await lastProcesses();
  return {
    options: { housing: HOUSING, contract: CONTRACT },
    clients: rows.map((c) => {
      const second = c.has_second && seconds.find((s) => s.second_of === c.id);
      const missing = c.stage === 'lead' ? 0 : missingFor(c.id) + (second ? missingFor(second.id) : 0);
      return { id: c.id, name: c.name, phone: c.phone, email: c.email, stage: c.stage, sellerId: c.seller_id, sellerName: c.seller_name, granted: !!c.granted,
        hasSecond: !!c.has_second, missing, label: labelOf(c, missing, procs.get(c.id)), createdAt: c.created_at };
    }),
  };
}, { permission: 'clients.view' });

route('GET', /^\/api\/clients\/(\d+)$/, async ({ user, params }) => {
  const id = Number(params[0]);
  const { client: c, level } = await clientAccess(user, id);
  const second = c.has_second ? await secondOf(id) : null;
  const ids = [id, ...(second ? [second.id] : [])];
  const files = await q(`SELECT id, client_id, kind, name, mime, size, chunks, created_at FROM client_docs WHERE complete AND client_id = ANY($1::int[]) ORDER BY id`, [ids]);
  const docs = checklist(files.filter((f) => f.client_id === id));
  const docs2 = second ? checklist(files.filter((f) => f.client_id === second.id)) : null;
  const missing = c.stage === 'lead' ? 0 : missingIn(docs) + (docs2 ? missingIn(docs2) : 0);
  const seller = await one(`SELECT CASE WHEN role = 'superadmin' THEN NULL ELSE name END AS name FROM users WHERE id = $1`, [c.seller_id]);
  const proc = (await lastProcesses([id])).get(id);
  const active = proc && ACTIVE.includes(proc.status);
  return {
    ...person(c), stage: c.stage, sellerId: c.seller_id, sellerName: (seller && seller.name) || '', level,
    maxDown: c.max_down, maxInstallment: c.max_installment, hasSecond: !!c.has_second, consentAt: c.consent_at,
    missing, label: labelOf(c, missing, proc), docs, archived: !!c.archived_at, retentionUntil: c.retention_until,
    process: proc ? { id: proc.id, status: proc.status, active, carId: proc.car_id, carName: `${proc.brand} ${proc.model}` } : null,
    // Ligar a um carro: só quem responde pelo cliente, com a documentação completa e sem outro processo a decorrer.
    canLink: level !== 'granted' && c.stage === 'cliente' && missing === 0 && !active,
    second: second ? { ...person(second), docs: docs2 } : null,
    options: { housing: HOUSING, contract: CONTRACT },
    grants: await q(`SELECT g.seller_id AS "sellerId", u.name, g.created_at AS "createdAt" FROM client_grants g JOIN users u ON u.id = g.seller_id WHERE g.client_id = $1 ORDER BY u.name`, [id]),
    history: await historyOf('client', id),
  };
}, { permission: 'clients.view' });

// ---------------------------------------------------------------- leads e dados
route('POST', /^\/api\/clients$/, async ({ user, body: b }) => {
  const name = FIELDS.name(b.name), phone = FIELDS.phone(b.phone), email = FIELDS.email(b.email);
  if (!phone && !email) throw bad('Indique o telefone ou o e-mail do lead.');
  const stage = b.open ? 'cliente' : 'lead';
  const id = await tx(async (run) => {
    const row = (await run('INSERT INTO clients (seller_id, stage, name, phone, email) VALUES ($1,$2,$3,$4,$5) RETURNING id', [user.id, stage, name, phone, email]))[0];
    await history('client', row.id, user.id, `Lead criado: ${name}.${stage === 'cliente' ? ' Cliente aberto.' : ''}`, run);
    return row.id;
  });
  return { id };
}, { permission: 'clients.create' });

function readFields(b, allowed) {
  const set = {};
  for (const k of allowed) if (k in b) set[k] = FIELDS[k](b[k]);
  return set;
}
async function applyFields(run, rowId, before, set) {
  const keys = Object.keys(set).filter((k) => set[k] !== before[COLUMN[k]]);
  if (keys.length) {
    await run(`UPDATE clients SET ${keys.map((k, i) => `${COLUMN[k]} = $${i + 2}`).join(', ')} WHERE id = $1`, [rowId, ...keys.map((k) => set[k])]);
  }
  return keys;
}

// Guarda os campos enviados (o ecrã grava um a um, ao sair de cada campo). Também abre o cliente, liga o
// segundo titular e regista o consentimento.
route('PATCH', /^\/api\/clients\/(\d+)$/, async ({ user, params, body: b }) => {
  const id = Number(params[0]);
  await tx(async (run) => {
    const { client: c, level } = await clientAccess(user, id, run);
    if (!canEdit(level)) throw new HttpError(403, 'Só o vendedor responsável ou o proprietário alteram os dados deste cliente.');
    if (c.archived_at) throw bad('Este cliente está arquivado e não pode ser alterado.');
    const changed = await applyFields(run, id, c, readFields(b, Object.keys(FIELDS)));
    const notes = [];
    if (changed.length) notes.push(`Dados alterados: ${changed.map((k) => FIELD_LABEL[k]).join(', ')}.`);
    if (b.stage === 'cliente' && c.stage === 'lead') { await run(`UPDATE clients SET stage = 'cliente' WHERE id = $1`, [id]); notes.push('Cliente aberto a partir do lead.'); }
    if ('consent' in b && !!b.consent !== !!c.consent_at) {
      await run('UPDATE clients SET consent_at = $2, consent_by = $3 WHERE id = $1', [id, b.consent ? new Date() : null, b.consent ? user.id : null]);
      notes.push(b.consent ? 'Consentimento do cliente para o tratamento dos dados registado.' : 'Registo de consentimento retirado.');
    }
    if ('hasSecond' in b && !!b.hasSecond !== !!c.has_second) {
      // Ao desligar, a ficha do segundo titular fica guardada: se voltar a ligar, reaparece como estava.
      if (b.hasSecond && !(await secondOf(id, run))) await run(`INSERT INTO clients (seller_id, stage, second_of) VALUES ($1, 'cliente', $2)`, [c.seller_id, id]);
      await run('UPDATE clients SET has_second = $2 WHERE id = $1', [id, !!b.hasSecond]);
      notes.push(b.hasSecond ? 'Segundo titular adicionado.' : 'Segundo titular desligado.');
    }
    for (const n of notes) await history('client', id, user.id, n, run);
  });
  return { ok: true };
}, { permission: 'clients.view' });

route('PATCH', /^\/api\/clients\/(\d+)\/second$/, async ({ user, params, body: b }) => {
  const id = Number(params[0]);
  await tx(async (run) => {
    const { client: c, level } = await clientAccess(user, id, run);
    if (!canEdit(level)) throw new HttpError(403, 'Só o vendedor responsável ou o proprietário alteram os dados deste cliente.');
    const s = c.has_second && await secondOf(id, run);
    if (!s) throw bad('Este cliente não tem segundo titular.');
    const set = readFields(b, SECOND_FIELDS);
    const changed = await applyFields(run, s.id, s, set);
    if (changed.length) await history('client', id, user.id, `Dados do 2.º titular alterados: ${changed.map((k) => FIELD_LABEL[k]).join(', ')}.`, run);
  });
  return { ok: true };
}, { permission: 'clients.view' });

// ---------------------------------------------------------------- documentos
/** O documento existe e o utilizador tem acesso ao cliente dele. Devolve o documento, a ficha principal e o nível. */
async function docAccess(user, docId, run = q) {
  const d = (await run(`SELECT d.*, COALESCE(c.second_of, c.id) AS primary_id, (c.second_of IS NOT NULL) AS is_second FROM client_docs d JOIN clients c ON c.id = d.client_id WHERE d.id = $1`, [docId]))[0];
  if (!d) throw new HttpError(isOwner(user) ? 404 : 403, isOwner(user) ? 'Documento não encontrado.' : 'Não tem acesso a este cliente.');
  return { doc: d, ...(await clientAccess(user, d.primary_id, run)) };
}
function sniff(buf) {
  const hex = buf.subarray(0, 12).toString('hex');
  if (buf.subarray(0, 5).toString('latin1') === '%PDF-') return 'application/pdf';
  if (hex.startsWith('ffd8ff')) return 'image/jpeg';
  if (hex.startsWith('89504e470d0a1a0a')) return 'image/png';
  if (hex.slice(8, 16) === '66747970' && /^(heic|heix|hevc|heim|heis|hevm|hevs|mif1|msf1)$/.test(buf.subarray(8, 12).toString('latin1'))) return 'image/heic';
  return null;
}

// 1.º passo do envio: declara o ficheiro (de que titular, que documento, nome e tamanho) e recebe o número de pedaços.
route('POST', /^\/api\/clients\/(\d+)\/docs$/, async ({ user, params, body: b }) => {
  const id = Number(params[0]);
  const def = DOC.get(b.kind);
  if (!def) throw bad('Tipo de documento inválido.');
  const name = str(b.name, 120, { required: true, label: 'Nome do ficheiro' });
  const size = Number(b.size);
  if (!Number.isInteger(size) || size <= 0) throw bad('Ficheiro vazio.');
  if (size > FILE_MAX) throw new HttpError(413, 'O ficheiro tem mais de 15 MB.');
  await rateLimit(`doc|${user.id}`, 120);
  return tx(async (run) => {
    const { client: c } = await clientAccess(user, id, run);
    if (c.archived_at) throw bad('Este cliente está arquivado.');
    if (c.stage === 'lead') throw bad('Abra o cliente antes de enviar documentos.');
    if (!c.consent_at) throw bad('Registe primeiro que o cliente autorizou o tratamento dos dados.');
    let target = id;
    if (Number(b.titular) === 2) {
      const s = c.has_second && await secondOf(id, run);
      if (!s) throw bad('Este cliente não tem segundo titular.');
      target = s.id;
    }
    // Envios que ficaram a meio há mais de uma hora são limpos antes de contar.
    await run(`DELETE FROM client_docs WHERE client_id = $1 AND NOT complete AND created_at < now() - interval '1 hour'`, [target]);
    const n = (await run('SELECT COUNT(*)::int AS n FROM client_docs WHERE client_id = $1 AND kind = $2', [target, def.kind]))[0].n;
    if (n >= def.max) throw bad(def.max === 1 ? `"${def.label}" já tem o ficheiro entregue. Remova-o para enviar outro.` : `"${def.label}" aceita no máximo ${def.max} ficheiros.`);
    const chunks = Math.ceil(size / CHUNK);
    const row = (await run('INSERT INTO client_docs (client_id, kind, name, size, chunks, uploaded_by) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id', [target, def.kind, name, size, chunks, user.id]))[0];
    return { id: row.id, chunks, chunkSize: CHUNK };
  });
}, { permission: 'clients.documents' });

// 2.º passo: cada pedaço, por ordem.
route('POST', /^\/api\/docs\/(\d+)\/chunks\/(\d+)$/, async ({ user, params, body }) => {
  const docId = Number(params[0]), seq = Number(params[1]);
  await rateLimit(`chunk|${user.id}`, 600);
  const { doc } = await docAccess(user, docId);
  if (doc.complete) throw bad('Este documento já foi entregue.');
  if (seq >= doc.chunks) throw bad('Pedaço fora do ficheiro.');
  const expected = seq === doc.chunks - 1 ? doc.size - CHUNK * (doc.chunks - 1) : CHUNK;
  if (body.length !== expected) throw bad('Pedaço com tamanho errado.');
  if (seq === 0 && !sniff(body)) {
    await q('DELETE FROM client_docs WHERE id = $1', [docId]);
    throw bad('Formato não aceite. Envie PDF ou fotografia (JPG, PNG, HEIC).');
  }
  await q('INSERT INTO doc_chunks (doc_id, seq, data) VALUES ($1,$2,$3) ON CONFLICT (doc_id, seq) DO UPDATE SET data = EXCLUDED.data', [docId, seq, body]);
  return { ok: true };
}, { permission: 'clients.documents', raw: CHUNK });

// 3.º passo: confirma que chegou tudo. O tipo do ficheiro é decidido pelo conteúdo, não pelo nome.
route('POST', /^\/api\/docs\/(\d+)\/complete$/, async ({ user, params }) => {
  const docId = Number(params[0]);
  return tx(async (run) => {
    const { doc, client } = await docAccess(user, docId, run);
    if (doc.complete) return { ok: true };
    const sum = (await run('SELECT COUNT(*)::int AS n, COALESCE(SUM(octet_length(data)), 0)::int AS bytes FROM doc_chunks WHERE doc_id = $1', [docId]))[0];
    if (sum.n !== doc.chunks || sum.bytes !== doc.size) throw bad('O envio ficou incompleto. Tente de novo.');
    const first = (await run('SELECT data FROM doc_chunks WHERE doc_id = $1 AND seq = 0', [docId]))[0];
    const mime = sniff(Buffer.from(first.data));
    if (!mime) throw bad('Formato não aceite. Envie PDF ou fotografia (JPG, PNG, HEIC).');
    await run('UPDATE client_docs SET complete = TRUE, mime = $2 WHERE id = $1', [docId, mime]);
    await history('client', client.id, user.id, `Documento enviado: ${DOC.get(doc.kind).label}${doc.is_second ? ' (2.º titular)' : ''}.`, run);
    return { ok: true };
  });
}, { permission: 'clients.documents' });

// Leitura de um pedaço. O ecrã junta os pedaços e mostra o ficheiro com o tipo que o servidor confirmou.
route('GET', /^\/api\/docs\/(\d+)\/chunks\/(\d+)$/, async ({ user, params }) => {
  const { doc } = await docAccess(user, Number(params[0]));
  if (!doc.complete) throw new HttpError(404, 'Documento não encontrado.');
  const ch = await one('SELECT data FROM doc_chunks WHERE doc_id = $1 AND seq = $2', [doc.id, Number(params[1])]);
  if (!ch) throw new HttpError(404, 'Documento não encontrado.');
  return new Binary(Buffer.from(ch.data), 'application/octet-stream', 'private, no-store');
}, { permission: 'clients.view' });

route('DELETE', /^\/api\/docs\/(\d+)$/, async ({ user, params }) => {
  const docId = Number(params[0]);
  await tx(async (run) => {
    const { doc, client, level } = await docAccess(user, docId, run);
    if (!canEdit(level)) throw new HttpError(403, 'Só o vendedor responsável ou o proprietário removem documentos.');
    if (client.archived_at) throw bad('Este cliente está arquivado.');
    await run('DELETE FROM client_docs WHERE id = $1', [docId]);
    if (doc.complete) await history('client', client.id, user.id, `Documento removido: ${DOC.get(doc.kind).label}${doc.is_second ? ' (2.º titular)' : ''}.`, run);
  });
  return { ok: true };
}, { permission: 'clients.documents' });

// ---------------------------------------------------------------- liberações (proprietário)
route('GET', /^\/api\/sellers$/, () => q(`SELECT id, name FROM users WHERE role = 'seller' AND active ORDER BY lower(name)`), { permission: 'clients.grant' });

route('PUT', /^\/api\/clients\/(\d+)\/grants\/(\d+)$/, async ({ user, params }) => {
  const id = Number(params[0]), sellerId = Number(params[1]);
  await tx(async (run) => {
    const { client: c } = await clientAccess(user, id, run);
    const s = (await run(`SELECT id, name FROM users WHERE id = $1 AND role = 'seller' AND active`, [sellerId]))[0];
    if (!s) throw bad('Vendedor inválido.');
    if (s.id === c.seller_id) throw bad('Este vendedor já é o responsável pelo cliente.');
    const added = await run('INSERT INTO client_grants (client_id, seller_id, granted_by) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING RETURNING seller_id', [id, sellerId, user.id]);
    if (added.length) await history('client', id, user.id, `Cliente liberado a ${s.name}.`, run);
  });
  return { ok: true };
}, { permission: 'clients.grant' });

route('DELETE', /^\/api\/clients\/(\d+)\/grants\/(\d+)$/, async ({ user, params }) => {
  const id = Number(params[0]), sellerId = Number(params[1]);
  await tx(async (run) => {
    await clientAccess(user, id, run);
    const gone = await run('DELETE FROM client_grants WHERE client_id = $1 AND seller_id = $2 RETURNING seller_id', [id, sellerId]);
    if (gone.length) {
      const s = (await run('SELECT name FROM users WHERE id = $1', [sellerId]))[0];
      await history('client', id, user.id, `Liberação a ${s ? s.name : 'vendedor'} retirada.`, run);
    }
  });
  return { ok: true };
}, { permission: 'clients.grant' });

module.exports = { clientAccess, secondOf, DOCS, REQUIRED, ACTIVE, sniff, CHUNK, FILE_MAX };
