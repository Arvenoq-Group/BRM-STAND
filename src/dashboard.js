'use strict';
// Módulo 5 — painel (números do stand e de cada vendedor) e rotina diária (limpeza dos documentos ao fim do prazo).

const crypto = require('node:crypto');
const { q, tx } = require('./db');
const { config, audit, history, HttpError, route, isOwner } = require('./core');
const { SITUATIONS, AVAILABILITY, carName, situationOf } = require('./cars');
const { STATUS, BANK, STALE_DAYS } = require('./processes');
const { REQUIRED } = require('./clients');
const { ruleOf, goalOf, amountOf, ruleText } = require('./commissions');
const { photoUrl } = require('./profile');

const PERIODS = { mes: 'Este mês', 30: 'Últimos 30 dias', 90: 'Últimos 90 dias', ano: 'Este ano', tudo: 'Desde o início' };
function since(period) {
  const now = new Date();
  if (period === 'mes') return new Date(now.getFullYear(), now.getMonth(), 1);
  if (period === 'ano') return new Date(now.getFullYear(), 0, 1);
  if (period === '30' || period === '90') return new Date(now.getTime() - Number(period) * 86400000);
  return new Date(0);
}

route('GET', /^\/api\/dashboard$/, async ({ user, query }) => {
  const period = Object.hasOwn(PERIODS, query.get('periodo') || '') ? query.get('periodo') : 'mes';
  const from = since(period);
  const owner = isOwner(user);
  // O vendedor só vê os processos das suas vendas; o proprietário vê o stand inteiro.
  const procs = await q(`SELECT p.id, p.status, p.kind, p.reason, p.seller_id, p.client_id, p.car_id, p.sold_at, p.closed_at, p.status_at, p.commission, p.commission_paid_at,
      to_char(p.delivery_date, 'YYYY-MM-DD') AS delivery_date, FLOOR(EXTRACT(EPOCH FROM (now() - p.status_at)) / 86400)::int AS days,
      c.brand, c.model, c.version, c.price, cl.name AS client_name, CASE WHEN u.role = 'superadmin' THEN NULL ELSE u.name END AS seller_name
    FROM processes p JOIN cars c ON c.id = p.car_id JOIN clients cl ON cl.id = p.client_id JOIN users u ON u.id = p.seller_id
    ${owner ? '' : 'WHERE p.seller_id = $1'} ORDER BY p.id DESC`, owner ? [] : [user.id]);
  const row = (p) => ({ id: p.id, carId: p.car_id, carName: carName(p), price: p.price, clientName: p.client_name, sellerId: p.seller_id, sellerName: p.seller_name,
    status: p.status, deliveryDate: p.delivery_date, soldAt: p.sold_at, days: p.days, reason: p.reason });

  const sold = procs.filter((p) => p.sold_at && new Date(p.sold_at) >= from && ['aprovado', 'entregue'].includes(p.status));
  const rejected = procs.filter((p) => p.status === 'reprovado' && new Date(p.closed_at) >= from);
  const decided = sold.length + rejected.length;
  const bySeller = new Map();
  for (const p of sold) {
    const s = bySeller.get(p.seller_id) || { sellerId: p.seller_id, name: p.seller_name, count: 0, value: 0 };
    s.count++; s.value += p.price; bySeller.set(p.seller_id, s);
  }
  const reasons = new Map();
  for (const p of rejected) reasons.set(p.reason, (reasons.get(p.reason) || 0) + 1);

  const cars = await q(`SELECT c.situation, c.availability, (c.ready_date IS NOT NULL AND c.ready_date <= CURRENT_DATE) AS ready_reached FROM cars c`);
  const tally = (keys, of) => Object.entries(keys).map(([key, label]) => ({ key, label, count: cars.filter((c) => of(c) === key).length }));

  // ---- equipa: ranking, metas e comissões
  const people = await q(`SELECT * FROM users WHERE ${owner ? "((role = 'seller' AND active) OR id IN (SELECT seller_id FROM processes)) AND role <> 'superadmin'" : 'id = $1'} ORDER BY lower(name)`, owner ? [] : [user.id]);
  const monthStart = since('mes');
  // Vendas antigas, aprovadas antes de haver regra, são calculadas pela regra de agora.
  const due = (p, u) => (p.commission !== null && p.commission !== undefined ? p.commission : amountOf(p.price, ruleOf(u)));
  const team = people.map((u) => {
    const mine = procs.filter((p) => p.seller_id === u.id);
    const soldP = sold.filter((p) => p.seller_id === u.id);
    const rej = rejected.filter((p) => p.seller_id === u.id).length;
    const month = mine.filter((p) => p.sold_at && new Date(p.sold_at) >= monthStart && ['aprovado', 'entregue'].includes(p.status));
    const goal = goalOf(u), rule = ruleOf(u);
    const sum = (list) => list.reduce((n, p) => n + due(p, u), 0);
    return {
      sellerId: u.id, name: u.name, photo: photoUrl(u), role: u.role, active: !!u.active,
      sold: soldP.length, value: soldP.reduce((n, p) => n + p.price, 0),
      approvalRate: soldP.length + rej ? Math.round((soldP.length / (soldP.length + rej)) * 100) : null,
      open: mine.filter((p) => BANK.includes(p.status)).length,
      monthSold: month.length, goal, goalPct: goal ? Math.round((month.length / goal) * 100) : null,
      rule: rule ? ruleText(rule) : null,
      // A pagar: vendas já entregues. Prevista: aprovadas, ainda por entregar. Paga: marcadas como pagas no período.
      commissionDue: sum(mine.filter((p) => p.status === 'entregue' && !p.commission_paid_at)),
      commissionPending: sum(mine.filter((p) => p.status === 'aprovado')),
      commissionPaid: sum(mine.filter((p) => p.commission_paid_at && new Date(p.commission_paid_at) >= from)),
    };
  }).sort((a, b) => b.value - a.value || b.sold - a.sold || a.name.localeCompare(b.name));
  const goals = team.filter((t) => t.goal);
  const inStock = cars.filter((c) => c.availability !== 'entregue');

  const out = {
    team,
    month: { sold: team.reduce((n, t) => n + t.monthSold, 0), goal: goals.reduce((n, t) => n + t.goal, 0) || null },
    commission: { due: team.reduce((n, t) => n + t.commissionDue, 0), pending: team.reduce((n, t) => n + t.commissionPending, 0), paid: team.reduce((n, t) => n + t.commissionPaid, 0) },
    stock: { total: inStock.length, available: inStock.filter((c) => c.availability === 'disponivel').length, locked: inStock.filter((c) => c.availability === 'financiamento').length,
      sold: inStock.filter((c) => c.availability === 'vendido').length },
    canManage: owner,
    period, periods: PERIODS, scope: owner ? 'stand' : 'seller', statusLabels: STATUS,
    kpis: { sold: sold.length, value: sold.reduce((n, p) => n + p.price, 0), approvalRate: decided ? Math.round((sold.length / decided) * 100) : null, rejected: rejected.length,
      open: procs.filter((p) => BANK.includes(p.status)).length },
    salesBySeller: [...bySeller.values()].sort((a, b) => b.value - a.value),
    sales: sold.map(row),
    funnel: [...BANK, 'aprovado'].map((st) => ({ key: st, label: st === 'aprovado' ? 'Aprovado, por entregar' : STATUS[st], count: procs.filter((p) => p.status === st).length })),
    stockBySituation: tally(SITUATIONS, (c) => (c.availability === 'entregue' ? 'entregue' : situationOf(c))),
    stockByAvailability: tally(AVAILABILITY, (c) => c.availability),
    deliveries: procs.filter((p) => p.status === 'aprovado').sort((a, b) => String(a.delivery_date).localeCompare(String(b.delivery_date))).map(row),
    stale: procs.filter((p) => BANK.includes(p.status) && p.days > STALE_DAYS).sort((a, b) => b.days - a.days).map(row),
    staleDays: STALE_DAYS,
    rejectReasons: [...reasons.entries()].map(([reason, count]) => ({ reason, count })).sort((a, b) => b.count - a.count),
  };
  if (!owner) {
    // "A fazer": o que está parado do lado do vendedor.
    const mine = await q(`SELECT c.id, c.name, c.stage, c.has_second FROM clients c WHERE c.seller_id = $1 AND c.second_of IS NULL AND c.archived_at IS NULL`, [user.id]);
    const have = await q(`SELECT d.client_id, d.kind FROM client_docs d JOIN clients c ON c.id = d.client_id WHERE d.complete AND c.seller_id = $1 GROUP BY 1, 2`, [user.id]);
    const seconds = await q('SELECT id, second_of FROM clients WHERE second_of IS NOT NULL AND seller_id = $1', [user.id]);
    const done = new Set(have.map((h) => `${h.client_id}|${h.kind}`));
    const missing = (cid) => REQUIRED.filter((d) => !done.has(`${cid}|${d.kind}`)).length;
    const last = new Map(); for (const p of [...procs].reverse()) last.set(p.client_id, p.status);
    out.todo = {
      leads: mine.filter((c) => c.stage === 'lead').map((c) => ({ id: c.id, name: c.name })),
      docs: mine.filter((c) => c.stage === 'cliente' && !['aguardar', 'tramite', 'analise', 'aprovacao', 'aprovado'].includes(last.get(c.id)))
        .map((c) => { const s = c.has_second && seconds.find((x) => x.second_of === c.id); return { id: c.id, name: c.name, missing: missing(c.id) + (s ? missing(s.id) : 0) }; })
        .filter((c) => c.missing > 0),
      rejected: mine.filter((c) => last.get(c.id) === 'reprovado').map((c) => ({ id: c.id, name: c.name })),
    };
  }
  return out;
}, { permission: 'dashboard.view' });

// ---------------------------------------------------------------- rotina diária
/**
 * Ao fim do prazo de retenção, apaga de forma definitiva os documentos e os dados financeiros do cliente (e do segundo titular).
 * O registo da venda fica: carro, vendedor, datas e estado.
 */
async function runDaily() {
  const due = await q(`SELECT id, name FROM clients c WHERE second_of IS NULL AND purged_at IS NULL AND retention_until IS NOT NULL AND retention_until <= now()
    AND NOT EXISTS (SELECT 1 FROM processes p WHERE p.client_id = c.id AND p.status IN ('aguardar','tramite','analise','aprovacao','aprovado'))`);
  let files = 0;
  for (const c of due) {
    await tx(async (run) => {
      const gone = await run(`DELETE FROM client_docs WHERE client_id IN (SELECT id FROM clients WHERE id = $1 OR second_of = $1) RETURNING id`, [c.id]);
      files += gone.length;
      await run(`UPDATE clients SET housing = NULL, years_pt = NULL, years_company = NULL, contract = NULL, income = NULL, rent = NULL, max_down = NULL, max_installment = NULL,
        archived_at = COALESCE(archived_at, now()), purged_at = now() WHERE id = $1 OR second_of = $1`, [c.id]);
      await history('client', c.id, null, `Limpeza automática: prazo de retenção terminado. ${gone.length} documento${gone.length === 1 ? '' : 's'} e os dados financeiros foram apagados.`, run);
    });
  }
  if (due.length) await audit(null, 'retention', `Limpeza automática: ${files} documento${files === 1 ? '' : 's'} de ${due.length} cliente${due.length === 1 ? '' : 's'} apagado${files === 1 ? '' : 's'} (prazo de retenção terminado).`);
  return { clients: due.length, files };
}

// Chamada pelo agendador da Vercel (que envia "Authorization: Bearer CRON_SECRET"). Sem o segredo certo, não corre.
route('GET', /^\/api\/cron\/daily$/, async ({ req }) => {
  const given = String(req.headers.authorization || '').replace(/^Bearer\s+/i, '');
  const h = (v) => crypto.createHash('sha256').update(String(v)).digest();
  if (!config.cronSecret || !crypto.timingSafeEqual(h(given), h(config.cronSecret))) throw new HttpError(403, 'Pedido não autorizado.');
  return runDaily();
}, { public: true });

module.exports = { runDaily };
