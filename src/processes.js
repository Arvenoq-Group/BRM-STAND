'use strict';
// Módulo 4 — processo de venda: ligar um cliente a um carro, estados no banco, entrega e libertação.

const { q, one, tx } = require('./db');
const { history, historyOf, HttpError, bad, str, route, isOwner } = require('./core');
const { clientAccess, secondOf, REQUIRED, ACTIVE } = require('./clients');
const { carName } = require('./cars');
const { commissionFor } = require('./commissions');

const STATUS = {
  aguardar: 'A aguardar envio ao banco', tramite: 'Em trâmite para o banco', analise: 'Em análise', aprovacao: 'Em aprovação',
  aprovado: 'Aprovado', reprovado: 'Reprovado', entregue: 'Entregue', cancelado: 'Cancelado',
};
const BANK = ['aguardar', 'tramite', 'analise', 'aprovacao']; // por ordem: só se avança
const KIND = { financiamento: 'Financiamento', pronto: 'Pronto pagamento' };
const STALE_DAYS = 3;
// Prazo de retenção dos documentos depois de um processo fechar. RETENTION_MONTHS só existe para os testes.
const RETENTION = `${Math.max(0, Number(process.env.RETENTION_MONTHS ?? 6))} months`;
const ptDate = (iso) => iso.split('-').reverse().join('/');

function dateOf(v, label) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(v || ''));
  const d = m && new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
  if (!d || d.getUTCDate() !== +m[3] || d.getUTCMonth() !== +m[2] - 1) throw bad(`${label} inválida.`);
  return m[0];
}

const PROC_SQL = `SELECT p.*, to_char(p.delivery_date, 'YYYY-MM-DD') AS delivery_date,
  to_char(CURRENT_DATE, 'YYYY-MM-DD') AS today,
  FLOOR(EXTRACT(EPOCH FROM (now() - p.status_at)) / 86400)::int AS days,
  c.brand, c.model, c.version, c.price, c.year, to_char(c.ready_date, 'YYYY-MM-DD') AS ready_date,
  (SELECT ph.id FROM car_photos ph WHERE ph.car_id = c.id ORDER BY ph.position, ph.id LIMIT 1) AS cover_id,
  cl.name AS client_name, cl.seller_id AS client_seller, CASE WHEN u.role = 'superadmin' THEN NULL ELSE u.name END AS seller_name
  FROM processes p JOIN cars c ON c.id = p.car_id JOIN clients cl ON cl.id = p.client_id JOIN users u ON u.id = p.seller_id`;

const publicProcess = (p) => ({
  id: p.id, status: p.status, kind: p.kind, active: ACTIVE.includes(p.status),
  carId: p.car_id, carName: carName(p), carPrice: p.price, carYear: p.year, carReadyDate: p.ready_date,
  carCover: p.cover_id ? `/api/cars/${p.car_id}/photos/${p.cover_id}?t=1` : null,
  clientId: p.client_id, clientName: p.client_name, sellerId: p.seller_id, sellerName: p.seller_name,
  reason: p.reason, deliveryDate: p.delivery_date, days: p.days,
  // Parado: em curso no banco e sem movimento há mais de 3 dias.
  stale: BANK.includes(p.status) && p.days > STALE_DAYS,
  createdAt: p.created_at, statusAt: p.status_at, closedAt: p.closed_at,
});

/** O que este utilizador pode fazer neste processo, a partir do estado atual. */
function actions(p, level) {
  const owner = level === 'owner', bank = owner || level === 'granted';
  const next = [];
  if (BANK.includes(p.status)) {
    if (bank) for (const s of BANK.slice(BANK.indexOf(p.status) + 1)) next.push(s);
    if (owner) next.push('aprovado');
    if (bank && p.status !== 'aguardar') next.push('reprovado');
  }
  if (p.status === 'aprovado' && owner) next.push('entregue');
  return {
    next,
    undo: p.status === 'aguardar' && level === 'seller',  // o vendedor desfaz a ligação antes do envio ao banco
    release: owner && ACTIVE.includes(p.status),            // o proprietário liberta o carro em qualquer altura, com motivo
    reschedule: owner && p.status === 'aprovado',
  };
}

// ---------------------------------------------------------------- leitura
route('GET', /^\/api\/processes$/, async ({ user }) => {
  const rows = isOwner(user)
    ? await q(`${PROC_SQL} ORDER BY p.status_at DESC`)
    : await q(`${PROC_SQL} WHERE p.seller_id = $1 OR EXISTS (SELECT 1 FROM client_grants g WHERE g.client_id = p.client_id AND g.seller_id = $1) ORDER BY p.status_at DESC`, [user.id]);
  return { status: STATUS, kinds: KIND, staleDays: STALE_DAYS, processes: rows.map((p) => ({ ...publicProcess(p), granted: !isOwner(user) && p.seller_id !== user.id })) };
}, { permission: 'processes.link' });

async function loadProcess(user, id, run = q) {
  const p = (await run(`${PROC_SQL} WHERE p.id = $1`, [id]))[0];
  if (!p) throw new HttpError(isOwner(user) ? 404 : 403, isOwner(user) ? 'Processo não encontrado.' : 'Não tem acesso a este processo.');
  let level;
  try { ({ level } = await clientAccess(user, p.client_id, run)); }
  catch { throw new HttpError(403, 'Não tem acesso a este processo.'); }
  return { p, level };
}

route('GET', /^\/api\/processes\/(\d+)$/, async ({ user, params }) => {
  const { p, level } = await loadProcess(user, Number(params[0]));
  return { ...publicProcess(p), status_labels: STATUS, kinds: KIND, level, today: p.today, can: actions(p, level), history: await historyOf('process', p.id) };
}, { permission: 'processes.link' });

// ---------------------------------------------------------------- ligar cliente a carro
route('POST', /^\/api\/processes$/, async ({ user, body: b }) => {
  const clientId = Number(b.clientId), carId = Number(b.carId);
  if (!Number.isInteger(clientId) || !Number.isInteger(carId)) throw bad('Escolha o cliente e o carro.');
  const kind = b.kind === 'pronto' ? 'pronto' : 'financiamento';
  try {
    return await tx(async (run) => {
      const { client: c, level } = await clientAccess(user, clientId, run);
      if (level === 'granted') throw new HttpError(403, 'Só o vendedor responsável ou o proprietário ligam este cliente a um carro.');
      // A trava: a linha do carro fica bloqueada até ao fim; quem chegar um instante depois já o encontra reservado.
      const car = (await run('SELECT * FROM cars WHERE id = $1 FOR UPDATE', [carId]))[0];
      if (!car) throw new HttpError(404, 'Carro não encontrado.');
      if (car.availability !== 'disponivel') throw new HttpError(409, 'Este carro acabou de ser reservado por outro vendedor.', 'car_taken');
      if (c.stage !== 'cliente') throw bad('Abra o cliente antes de o ligar a um carro.');
      if ((await run(`SELECT 1 FROM processes WHERE client_id = $1 AND status = ANY($2::text[])`, [clientId, ACTIVE])).length) throw bad('Este cliente já está ligado a outro carro.');
      const second = c.has_second ? await secondOf(clientId, run) : null;
      const have = await run('SELECT client_id, kind FROM client_docs WHERE complete AND client_id = ANY($1::int[]) GROUP BY 1, 2', [[clientId, ...(second ? [second.id] : [])]]);
      const done = new Set(have.map((h) => `${h.client_id}|${h.kind}`));
      const missing = [clientId, ...(second ? [second.id] : [])].reduce((n, cid) => n + REQUIRED.filter((d) => !done.has(`${cid}|${d.kind}`)).length, 0);
      if (missing) throw bad(`Faltam ${missing} documento${missing > 1 ? 's' : ''} obrigatório${missing > 1 ? 's' : ''}.`);

      const id = (await run('INSERT INTO processes (car_id, client_id, seller_id, kind) VALUES ($1,$2,$3,$4) RETURNING id', [carId, clientId, c.seller_id, kind]))[0].id;
      await run(`UPDATE cars SET availability = 'financiamento' WHERE id = $1`, [carId]);
      // Volta a estar ativo: sai do arquivo e o prazo de retenção deixa de contar.
      await run('UPDATE clients SET archived_at = NULL, retention_until = NULL WHERE id = $1 OR second_of = $1', [clientId]);
      const seller = (await run('SELECT name FROM users WHERE id = $1', [c.seller_id]))[0];
      await history('process', id, user.id, `Cliente ligado ao carro (${KIND[kind].toLowerCase()}). ${STATUS.aguardar}.`, run);
      await history('car', carId, user.id, `Reservado por ${seller.name}. ${STATUS.aguardar}.`, run);
      await history('client', clientId, user.id, `Ligado ao carro ${carName(car)}.`, run);
      return { id };
    });
  } catch (e) {
    // Dois pedidos no mesmo instante: o índice único da base de dados deixa passar só um.
    if (/idx_process_car_active/.test(String(e && e.message))) throw new HttpError(409, 'Este carro acabou de ser reservado por outro vendedor.', 'car_taken');
    if (/idx_process_client_active/.test(String(e && e.message))) throw bad('Este cliente já está ligado a outro carro.');
    throw e;
  }
}, { permission: 'processes.link' });

// ---------------------------------------------------------------- mudar de estado
/** Fecha o processo sem venda: o carro volta a ficar disponível e o prazo de 6 meses dos documentos começa a contar. */
async function closeAndFree(run, p, userId, status, reason, carNote) {
  await run(`UPDATE processes SET status = $2, reason = $3, status_at = now(), closed_at = now() WHERE id = $1`, [p.id, status, reason]);
  await run(`UPDATE cars SET availability = 'disponivel' WHERE id = $1`, [p.car_id]);
  await run(`UPDATE clients SET retention_until = now() + $2::interval WHERE id = $1 OR second_of = $1`, [p.client_id, RETENTION]);
  await history('car', p.car_id, userId, carNote, run);
}

route('PATCH', /^\/api\/processes\/(\d+)$/, async ({ user, params, body: b }) => {
  const id = Number(params[0]);
  await tx(async (run) => {
    if (!(await run('SELECT id FROM processes WHERE id = $1 FOR UPDATE', [id])).length && isOwner(user)) throw new HttpError(404, 'Processo não encontrado.');
    const { p, level } = await loadProcess(user, id, run);
    const can = actions(p, level);
    const to = b.status;

    if (to === undefined && 'deliveryDate' in b) { // remarcar a entrega de uma venda aprovada
      if (!can.reschedule) throw new HttpError(403, 'Só o proprietário define a data de entrega.');
      const date = dateOf(b.deliveryDate, 'Data de entrega');
      if (p.ready_date && date < p.ready_date) throw bad(`A entrega só é possível a partir de ${ptDate(p.ready_date)}.`);
      await run('UPDATE processes SET delivery_date = $2 WHERE id = $1', [id, date]);
      await history('process', id, user.id, `Entrega remarcada para ${ptDate(date)}.`, run);
      return;
    }
    if (to === 'cancelado') {
      if (!can.undo && !can.release) throw new HttpError(403, p.status === 'aguardar' ? 'Não pode desfazer esta ligação.' : 'Depois do envio ao banco, só o proprietário liberta o carro.');
      const reason = str(b.reason, 300, { required: level === 'owner', label: 'Motivo' }) || 'Ligação desfeita pelo vendedor antes do envio ao banco.';
      await closeAndFree(run, p, user.id, 'cancelado', reason, level === 'owner' ? `Carro libertado pelo proprietário: ${reason}` : 'Ligação desfeita pelo vendedor. Carro disponível.');
      await history('process', id, user.id, `Cancelado. ${reason}`, run);
      await history('client', p.client_id, user.id, `Venda do ${carName(p)} cancelada.`, run);
      return;
    }
    if (!can.next.includes(to)) throw new HttpError(STATUS[to] ? 403 : 400, STATUS[to] ? 'Não pode colocar o processo neste estado.' : 'Estado inválido.');

    if (to === 'reprovado') {
      const reason = str(b.reason, 300, { required: true, label: 'Motivo da recusa' });
      await closeAndFree(run, p, user.id, 'reprovado', reason, 'Financiamento reprovado. Carro disponível.');
      await history('process', id, user.id, `Reprovado. Motivo: ${reason}`, run);
      await history('client', p.client_id, user.id, `Financiamento do ${carName(p)} reprovado: ${reason}`, run);
    } else if (to === 'aprovado') {
      const date = dateOf(b.deliveryDate, 'Data de entrega');
      if (p.ready_date && date < p.ready_date) throw bad(`A entrega só é possível a partir de ${ptDate(p.ready_date)}.`);
      const commission = await commissionFor(p.seller_id, p.price, run);
      await run(`UPDATE processes SET status = 'aprovado', delivery_date = $2, status_at = now(), sold_at = now(), commission = $3 WHERE id = $1`, [id, date, commission]);
      await run(`UPDATE cars SET availability = 'vendido' WHERE id = $1`, [p.car_id]);
      await history('process', id, user.id, `${p.kind === 'pronto' ? 'Venda a pronto fechada' : 'Aprovado'}. Entrega marcada para ${ptDate(date)}.`, run);
      await history('car', p.car_id, user.id, `Vendido. Entrega marcada para ${ptDate(date)}.`, run);
      await history('client', p.client_id, user.id, `Venda do ${carName(p)} aprovada.`, run);
    } else if (to === 'entregue') {
      if (p.ready_date && p.today < p.ready_date) throw bad(`A entrega só é possível a partir de ${ptDate(p.ready_date)}.`);
      await run(`UPDATE processes SET status = 'entregue', status_at = now(), closed_at = now() WHERE id = $1`, [id]);
      await run(`UPDATE cars SET availability = 'entregue', situation = 'entregue' WHERE id = $1`, [p.car_id]);
      // Carro entregue: o cliente e os documentos são arquivados e o prazo de 6 meses começa a contar.
      await run(`UPDATE clients SET archived_at = now(), retention_until = now() + $2::interval WHERE id = $1 OR second_of = $1`, [p.client_id, RETENTION]);
      await history('process', id, user.id, 'Carro entregue. Processo arquivado.', run);
      await history('car', p.car_id, user.id, 'Carro entregue ao comprador.', run);
      await history('client', p.client_id, user.id, `${carName(p)} entregue. Ficha arquivada.`, run);
    } else {
      await run('UPDATE processes SET status = $2, status_at = now() WHERE id = $1', [id, to]);
      await history('process', id, user.id, `${STATUS[to]}.`, run);
    }
  });
  return { ok: true };
}, { permission: 'processes.link' });

module.exports = { STATUS, BANK, STALE_DAYS };
