'use strict';
// BRM Automóveis — módulo 5: painel (números do stand para o proprietário, números próprios para o vendedor).
// Usa as peças comuns de app.js, carregado a seguir a este ficheiro.

window.VIEWS = window.VIEWS || {};
let dashPeriod = 'mes', dashSeller = null;

// Barras horizontais: cada linha com etiqueta, valor e uma barra que cresce ao entrar.
function bars(rows, { empty = 'Sem dados neste período.', tone = '' } = {}) {
  const max = Math.max(1, ...rows.map((r) => r.n));
  if (!rows.some((r) => r.n > 0)) return `<p class="muted">${empty}</p>`;
  return `<ul class="bars ${tone}">${rows.map((r, i) => {
    const inner = `<span>${esc(r.label)}</span><b>${esc(r.text ?? r.n)}</b><i style="--w:${Math.round((r.n / max) * 100)}%;--i:${i}"></i>`;
    return `<li class="${r.cls || ''}">${r.href ? `<a href="${r.href}">${inner}</a>` : r.act ? `<button type="button" data-act="${r.act}">${inner}</button>` : `<div>${inner}</div>`}</li>`;
  }).join('')}</ul>`;
}
// Números grandes que contam até ao valor.
function countUp(root) {
  $$('[data-n]', root).forEach((el) => {
    const to = Number(el.dataset.n), fmt = el.dataset.fmt === 'euro' ? fmtEuro : el.dataset.fmt === 'pct' ? (n) => `${Math.round(n)} %` : (n) => fmtNum(n);
    if (matchMedia('(prefers-reduced-motion: reduce)').matches || !to) { el.textContent = fmt(to); return; }
    const t0 = performance.now(), dur = 900;
    const tick = (t) => { const k = Math.min(1, (t - t0) / dur), e = 1 - (1 - k) ** 3; el.textContent = fmt(to * e); if (k < 1 && el.isConnected) requestAnimationFrame(tick); };
    requestAnimationFrame(tick);
  });
}

// Anel de progresso (meta): percentagem ao centro, arco que se desenha ao entrar.
function ring(pct, label, sub) {
  const shown = Math.max(0, Math.min(100, pct || 0)), len = 2 * Math.PI * 52;
  return `<div class="ring ${pct >= 100 ? 'hit' : ''}"><svg viewBox="0 0 120 120" aria-hidden="true"><circle cx="60" cy="60" r="52"/>
    <circle class="arc" cx="60" cy="60" r="52" style="--len:${len.toFixed(1)};--off:${(len * (1 - shown / 100)).toFixed(1)}"/></svg>
    <div><strong>${esc(label)}</strong><small>${esc(sub)}</small></div></div>`;
}
const goalBar = (t) => (t.goal ? `<span class="gbar ${t.goalPct >= 100 ? 'hit' : ''}"><i style="--w:${Math.min(100, t.goalPct)}%"></i></span><small>${t.monthSold} de ${t.goal} este mês${t.goalPct >= 100 ? ' · meta batida' : ''}</small>`
  : `<small>${t.monthSold} este mês · sem meta definida</small>`);

async function viewDashboard() {
  const owner = S.user.role === 'owner', procKey = owner ? 'financiamentos' : 'processos';
  const page = shell('painel', `${pageHead('Painel', owner ? 'Os números do stand, em tempo real.' : 'Os seus números, em tempo real.',
    '<select class="input sel" id="d-period" aria-label="Período"></select>')}
    <div id="dash"><div class="kpis">${'<div class="skel" style="height:118px"></div>'.repeat(6)}</div><div class="skel-list two" style="margin-top:20px"><div class="skel tall"></div><div class="skel tall"></div></div></div>`);
  const load = async () => {
    const d = await api('GET', `/api/dashboard?periodo=${dashPeriod}`);
    const el = $('#dash');
    if (!el) return;
    const sel = $('#d-period');
    sel.innerHTML = Object.entries(d.periods).map(([k, l]) => `<option value="${k}" ${k === d.period ? 'selected' : ''}>${esc(l)}</option>`).join('');
    if (dashSeller && !d.team.some((s) => s.sellerId === dashSeller)) dashSeller = null;
    const sales = dashSeller ? d.sales.filter((s) => s.sellerId === dashSeller) : d.sales;
    const k = d.kpis, todo = d.todo, me = d.team.find((t) => t.sellerId === S.user.id), per = esc(d.periods[d.period]).toLowerCase();
    const link = (list, href, none) => (list.length ? `<ul class="mini">${list.map((c) => `<li><a href="${href(c)}"><span>${esc(c.name)}</span>${c.missing ? `<small>faltam ${c.missing}</small>` : ''}${ic('right')}</a></li>`).join('')}</ul>` : `<p class="muted">${none}</p>`);
    const monthPct = d.month.goal ? Math.round((d.month.sold / d.month.goal) * 100) : null;
    const noRule = !d.team.some((t) => t.rule) && !d.commission.due && !d.commission.pending && !d.commission.paid;

    el.innerHTML = `
      <div class="kpis six">
        <div class="card kpi"><span>${ic('estoque')}Vendidos</span><strong data-n="${k.sold}">0</strong><small>${per}</small></div>
        <div class="card kpi red"><span>${ic('financiamentos')}Valor vendido</span><strong data-n="${k.value}" data-fmt="euro">0</strong><small>${k.sold ? `média de ${fmtEuro(k.value / k.sold)} por carro` : 'sem vendas no período'}</small></div>
        <a class="card kpi" href="#/estoque"><span>${ic('painel')}Em estoque</span><strong data-n="${d.stock.total}">0</strong><small>${d.stock.available} disponíve${d.stock.available === 1 ? 'l' : 'is'} · ${d.stock.locked} em financiamento · ${d.stock.sold} por entregar</small></a>
        <a class="card kpi" href="#/${procKey}"><span>${ic('processos')}Financiamentos no banco</span><strong data-n="${k.open}">0</strong><small>${d.stale.length ? `${d.stale.length} parado${d.stale.length === 1 ? '' : 's'} há mais de ${d.staleDays} dias` : 'nenhum parado'}</small></a>
        <div class="card kpi"><span>${ic('check')}Aprovação</span>${k.approvalRate === null ? '<strong>—</strong>' : `<strong data-n="${k.approvalRate}" data-fmt="pct">0</strong>`}<small>${k.rejected} reprovado${k.rejected === 1 ? '' : 's'} no período</small></div>
        <div class="card kpi ${d.commission.due ? 'gold' : ''}"><span>${ic('star')}${owner ? 'Comissões por pagar' : 'Comissão a receber'}</span><strong data-n="${d.commission.due}" data-fmt="euro">0</strong><small>${d.commission.pending ? `mais ${fmtEuro(d.commission.pending)} em vendas por entregar` : 'nada previsto por entregar'}</small></div>
      </div>
      <div class="dash-grid">
        ${todo ? `<div class="card box"><h2>A fazer</h2><p>O que está à espera de si.</p>
          <h3>Leads por abrir <b>${todo.leads.length}</b></h3>${link(todo.leads, (c) => `#/clientes/${c.id}`, 'Nenhum lead à espera.')}
          <h3>Documentos em falta <b>${todo.docs.length}</b></h3>${link(todo.docs, (c) => `#/clientes/${c.id}`, 'Nenhum cliente com documentos em falta.')}
          <h3>Reprovados por religar <b>${todo.rejected.length}</b></h3>${link(todo.rejected, (c) => `#/clientes/${c.id}`, 'Nenhum cliente reprovado à espera.')}</div>` : ''}

        <div class="card box"><h2>${owner ? 'Meta do mês' : 'A minha meta'}</h2><p>${owner ? 'Carros vendidos este mês, contra a meta de cada vendedor.' : 'Carros que vendeu este mês, contra a sua meta.'}</p>
          ${owner ? (d.month.goal ? ring(monthPct, `${monthPct} %`, `${d.month.sold} de ${d.month.goal} carros`) : `<p class="muted">Ainda não há metas definidas. ${d.canManage ? '<a class="linkbtn" href="#/vendedores">Definir a meta de cada vendedor</a>' : ''}</p>`)
            : me && me.goal ? ring(me.goalPct, `${me.goalPct} %`, `${me.monthSold} de ${me.goal} carros`) : `<p class="muted">Ainda não tem meta definida. Vendeu ${me ? me.monthSold : 0} este mês.</p>`}
          ${owner && d.team.length ? `<ul class="people">${d.team.map((t) => `<li>${avatar({ name: t.name, photo: t.photo }, 'sm')}<div><b>${esc(t.name)}</b>${goalBar(t)}</div></li>`).join('')}</ul>` : ''}
        </div>

        ${owner ? `<div class="card box"><h2>Ranking de vendedores</h2><p>Quem mais vendeu ${per}. Toque num vendedor para ver os carros.</p>
          ${d.team.length ? `<ol class="rank">${d.team.map((t, i) => `<li class="${t.sellerId === dashSeller ? 'on' : ''}"><button type="button" data-act="${t.sellerId}">
            <em class="pos p${i + 1}">${i + 1}</em>${avatar({ name: t.name, photo: t.photo })}
            <span><b>${esc(t.name)}</b><small>${t.sold} carro${t.sold === 1 ? '' : 's'}${t.approvalRate === null ? '' : ` · ${t.approvalRate} % de aprovação`}${t.open ? ` · ${t.open} no banco` : ''}</small></span>
            <strong>${fmtEuro(t.value)}</strong></button></li>`).join('')}</ol>` : '<p class="muted">Ainda não há vendedores.</p>'}</div>` : ''}

        <div class="card box"><h2>${owner ? 'Comissões' : 'A minha comissão'}</h2><p>${noRule ? (owner ? 'Ainda nenhum vendedor tem comissão definida.' : 'Ainda não tem comissão definida.') : owner ? 'Cada vendedor tem a sua regra. A comissão fica fixada quando a venda é aprovada.' : `A sua regra: ${esc(me && me.rule ? me.rule : 'sem comissão definida')}.`}</p>
          ${noRule ? (d.canManage ? `<a class="btn" href="#/vendedores">${ic('vendedores')}Definir a comissão de cada vendedor</a>` : '') : `<ul class="comm">${d.team.map((t) => `<li>
            ${owner ? `<div class="comm-who">${avatar({ name: t.name, photo: t.photo }, 'sm')}<span><b>${esc(t.name)}</b><small>${esc(t.rule || 'sem comissão definida')}</small></span></div>` : ''}
            <dl><div class="${t.commissionDue ? 'due' : ''}"><dt>${owner ? 'A pagar' : 'A receber'}</dt><dd>${fmtEuro(t.commissionDue)}</dd></div>
              <div><dt>Prevista</dt><dd>${fmtEuro(t.commissionPending)}</dd></div><div><dt>Paga</dt><dd>${fmtEuro(t.commissionPaid)}</dd></div></dl>
            ${owner && t.commissionDue ? `<button type="button" class="btn sm primary" data-pay="${t.sellerId}">Marcar como paga</button>` : ''}</li>`).join('')}</ul>
          <p class="fine" style="margin:14px 0 0">"A ${owner ? 'pagar' : 'receber'}": vendas já entregues. "Prevista": aprovadas, por entregar. "Paga": ${per}.</p>`}</div>

        <div class="card box"><h2>Funil de financiamento</h2><p>Quantos processos estão em cada estado, agora.</p>
          ${bars(d.funnel.map((f) => ({ label: f.label, n: f.count, href: `#/${procKey}` })), { empty: 'Não há processos em curso.' })}</div>
        <div class="card box"><h2>Carros vendidos${dashSeller ? ` · ${esc(d.team.find((s) => s.sellerId === dashSeller).name)}` : ''}</h2><p>${dashSeller ? '<button type="button" class="linkbtn" id="d-all">Ver todos os vendedores</button>' : `Vendas aprovadas ${per}.`}</p>
          ${sales.length ? `<ul class="mini">${sales.map((s) => `<li><a href="#/${procKey}/${s.id}"><span>${esc(s.carName)}<small>${esc(s.clientName)}${owner ? ` · ${esc(s.sellerName)}` : ''}</small></span><b>${fmtEuro(s.price)}</b>${ic('right')}</a></li>`).join('')}</ul>` : '<p class="muted">Ainda não há vendas neste período.</p>'}</div>
        <div class="card box"><h2>Estoque</h2><p>${d.stock.total} carro${d.stock.total === 1 ? '' : 's'} no stand. Onde estão e o que pode ser vendido.</p>
          <h3>Por disponibilidade</h3>${bars(d.stockByAvailability.map((s) => ({ label: s.label, n: s.count, href: '#/estoque' })), { empty: 'Ainda não há carros no estoque.' })}
          <h3>Por situação</h3>${bars(d.stockBySituation.map((s) => ({ label: s.label, n: s.count, href: '#/estoque' })), { empty: 'Ainda não há carros no estoque.' })}</div>
        <div class="card box"><h2>Próximas entregas</h2><p>Vendas aprovadas, por ordem de data.</p>
          ${d.deliveries.length ? `<ul class="mini">${d.deliveries.map((s) => `<li><a href="#/${procKey}/${s.id}"><time>${fmtDay(s.deliveryDate)}</time><span>${esc(s.carName)}<small>${esc(s.clientName)}</small></span>${ic('right')}</a></li>`).join('')}</ul>` : '<p class="muted">Não há entregas marcadas.</p>'}</div>
        <div class="card box"><h2>Processos parados</h2><p>Sem movimento há mais de ${d.staleDays} dias.</p>
          ${d.stale.length ? `<ul class="mini warn">${d.stale.map((s) => `<li><a href="#/${procKey}/${s.id}"><time>${s.days} dias</time><span>${esc(s.carName)}<small>${esc(s.clientName)} · ${esc(d.statusLabels[s.status])}</small></span>${ic('right')}</a></li>`).join('')}</ul>` : '<p class="muted">Nenhum processo parado.</p>'}</div>
        <div class="card box"><h2>Motivos de recusa</h2><p>Os mais frequentes no período.</p>
          ${bars(d.rejectReasons.map((r) => ({ label: r.reason, n: r.count })), { empty: 'Sem reprovações neste período.', tone: 'red' })}</div>
      </div>`;
    countUp(el);
    $$('[data-act]', el).forEach((b) => b.addEventListener('click', () => { dashSeller = dashSeller === Number(b.dataset.act) ? null : Number(b.dataset.act); load(); }));
    const all = $('#d-all', el);
    if (all) all.addEventListener('click', () => { dashSeller = null; load(); });
    $$('[data-pay]', el).forEach((b) => b.addEventListener('click', () => {
      const t = d.team.find((x) => x.sellerId === Number(b.dataset.pay));
      openDialog(`<h2>Marcar comissão como paga?</h2>
        <p class="lead">${fmtEuro(t.commissionDue)} a ${esc(t.name)}, pelas vendas já entregues. Fica registado com a data de hoje e deixa de aparecer em "A pagar".</p>
        ${dialogButtons('Marcar como paga')}`,
      async () => { const r = await api('POST', '/api/commissions/pay', { sellerId: t.sellerId }); toast(`Comissão de ${fmtEuro(r.total)} marcada como paga.`); load(); });
    }));
  };
  $('#d-period', page).addEventListener('change', (e) => { dashPeriod = e.target.value; load().catch((ex) => toast(ex.message, true)); });
  await load();
}

VIEWS.painel = viewDashboard;
