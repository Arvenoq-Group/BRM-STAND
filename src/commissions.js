'use strict';
// Metas e comissões: meta e regra de comissão de cada vendedor, cálculo por venda e pagamento.

const { q, tx } = require('./db');
const { history, HttpError, bad, route } = require('./core');

/** Lê a meta e a comissão enviadas na edição de um utilizador. Campos em falta mantêm o que estava. */
function ownTerms(b, u) {
  let goal = u.goal_cars ?? null, type = u.commission_type || null, value = u.commission_value ?? null;
  if ('goalCars' in b) {
    if (b.goalCars === '' || b.goalCars === null) goal = null;
    else { goal = Number(b.goalCars); if (!Number.isInteger(goal) || goal < 0 || goal > 999) throw bad('Meta mensal inválida.'); }
  }
  if ('commissionType' in b) {
    if (!['', null, 'percent', 'fixed'].includes(b.commissionType)) throw bad('Tipo de comissão inválido.');
    type = b.commissionType || null;
  }
  if ('commissionValue' in b) {
    if (b.commissionValue === '' || b.commissionValue === null) value = null;
    else { value = Number(String(b.commissionValue).replace(',', '.')); if (!Number.isFinite(value) || value < 0 || value > 100000) throw bad('Valor de comissão inválido.'); }
  }
  if (!type) value = null;
  else if (value === null) throw bad('Indique o valor da comissão.');
  else if (type === 'percent' && value > 100) throw bad('A comissão em percentagem não pode passar de 100 %.');
  return { goal, type, value };
}
const ruleText = (r) => (r.type === 'percent' ? `${String(r.value).replace('.', ',')} % do preço` : `${r.value} € por carro`);

// A meta e a comissão são definidas vendedor a vendedor (em Vendedores → Editar). Não há regra geral do stand.
/** Regra de comissão de um vendedor, ou null se não tiver. */
const ruleOf = (user) => (user && user.commission_type ? { type: user.commission_type, value: user.commission_value } : null);
const goalOf = (user) => (user && user.goal_cars !== null && user.goal_cars !== undefined ? user.goal_cars : null);
/** Comissão de uma venda, em euros inteiros. */
const amountOf = (price, rule) => (!rule ? 0 : rule.type === 'percent' ? Math.round((price * rule.value) / 100) : Math.round(rule.value));

/** Comissão a gravar quando uma venda é aprovada. */
async function commissionFor(sellerId, price, run = q) {
  const u = (await run('SELECT commission_type, commission_value FROM users WHERE id = $1', [sellerId]))[0];
  return amountOf(price, ruleOf(u));
}

// Marcar como pagas as comissões de um vendedor: todas as das vendas já entregues e ainda por pagar.
route('POST', /^\/api\/commissions\/pay$/, async ({ user, body: b }) => {
  const sellerId = Number(b.sellerId);
  if (!Number.isInteger(sellerId)) throw bad('Escolha o vendedor.');
  return tx(async (run) => {
    const s = (await run('SELECT name FROM users WHERE id = $1', [sellerId]))[0];
    if (!s) throw new HttpError(404, 'Vendedor não encontrado.');
    const paid = await run(`UPDATE processes SET commission_paid_at = now(), commission_paid_by = $2
      WHERE seller_id = $1 AND status = 'entregue' AND commission_paid_at IS NULL AND COALESCE(commission, 0) > 0 RETURNING id, commission`, [sellerId, user.id]);
    if (!paid.length) throw bad('Este vendedor não tem comissões por pagar.');
    const total = paid.reduce((n, p) => n + p.commission, 0);
    for (const p of paid) await history('process', p.id, user.id, `Comissão de ${p.commission} € marcada como paga.`, run);
    await run('INSERT INTO audit (user_id, action, detail) VALUES ($1,$2,$3)', [user.id, 'commission_paid', `Comissões de ${s.name} marcadas como pagas: ${paid.length} venda${paid.length === 1 ? '' : 's'}, ${total} €.`]);
    return { count: paid.length, total };
  });
}, { permission: 'commissions.manage' });

module.exports = { ownTerms, ruleText, ruleOf, goalOf, amountOf, commissionFor };
