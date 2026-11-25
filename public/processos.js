'use strict';
// BRM Automóveis — módulo 4: processos de venda (fila de financiamentos, ficha do processo, ligar cliente a carro).
// Usa as peças comuns de app.js, carregado a seguir a este ficheiro.

window.VIEWS = window.VIEWS || {};

const PROC_DOT = { aguardar: 'mute', tramite: 'warn', analise: 'warn', aprovacao: 'warn', aprovado: 'ok', reprovado: 'red', entregue: 'info', cancelado: 'mute' };
const PROC_FLOW = ['aguardar', 'tramite', 'analise', 'aprovacao', 'aprovado'];
const REJECT_REASONS = ['Taxa de esforço', 'Incidentes no Banco de Portugal', 'Vínculo laboral', 'Documentação insuficiente'];
let procTab = 'curso';
const procPill = (st, L) => `<span class="pill ${PROC_DOT[st]}"><b>${esc(L[st])}</b></span>`;
const daysText = (n) => (n <= 0 ? 'hoje' : n === 1 ? 'há 1 dia' : `há ${n} dias`);
const isoToday = () => new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10);

// ---------------------------------------------------------------- fila
async function viewProcesses(key) {
  const owner = S.user.role === 'owner';
  const page = shell(key, `${pageHead(owner ? 'Financiamentos' : 'Processos', owner ? 'A fila de trabalho com o banco, por estado.' : 'As suas vendas e o estado de cada uma no banco.')}
    <div class="skel pillbar"></div><div id="procs">${skeleton(3)}</div>`);
  const L = await api('GET', '/api/processes');
  if (!$('#procs')) return;
  const open = L.processes.filter((p) => p.active), closed = L.processes.filter((p) => !p.active);
  const stale = open.filter((p) => p.stale).length;
  const card = (p) => `<a class="card pcard ${p.stale ? 'stale' : ''}" href="#/${key}/${p.id}">
    <div class="pcard-img">${p.carCover ? `<img src="${esc(p.carCover)}" alt="" loading="lazy">` : ic('estoque')}</div>
    <div class="pcard-main"><strong>${esc(p.carName)}</strong><span>${esc(p.clientName)}</span>
      <small>${owner || p.granted ? `${esc(p.sellerName)} · ` : ''}${p.status === 'aprovado' && p.deliveryDate ? `entrega ${fmtDay(p.deliveryDate)}` : daysText(p.days)}${p.kind === 'pronto' ? ' · pronto pagamento' : ''}</small>
      ${p.stale ? `<em>${ic('lock')}Parado há ${p.days} dias</em>` : ''}</div></a>`;
  const draw = () => {
    $('.tabs', page).innerHTML = [['curso', 'Em curso', open.length], ['fechados', 'Fechados', closed.length]].map(([k, l, n]) =>
      `<button role="tab" data-t="${k}" class="${k === procTab ? 'on' : ''}">${l}<b>${n}</b></button>`).join('');
    $$('.tabs button', page).forEach((b) => b.addEventListener('click', () => { procTab = b.dataset.t; draw(); }));
    const el = $('#procs');
    if (procTab === 'curso') {
      el.innerHTML = open.length ? `${stale ? `<p class="alert">${ic('lock')}${stale === 1 ? '1 processo está parado' : `${stale} processos estão parados`} há mais de ${L.staleDays} dias.</p>` : ''}
        <div class="board">${PROC_FLOW.map((st) => {
          const list = open.filter((p) => p.status === st);
          return `<section class="col"><h2><span class="dot ${PROC_DOT[st]}"></span>${esc(L.status[st])}<b>${list.length}</b></h2>
            ${list.length ? list.map(card).join('') : '<p class="col-empty">Nada aqui.</p>'}</section>`;
        }).join('')}</div>`
        : `<div class="card empty">${ic('financiamentos')}<h2>Sem processos em curso</h2><p>${owner ? 'Quando um vendedor ligar um cliente a um carro, o processo aparece aqui.' : 'Ligue um cliente com a documentação completa a um carro disponível.'}</p></div>`;
    } else {
      el.innerHTML = closed.length ? `<div class="users">${closed.map((p) => `<a class="card rowc" href="#/${key}/${p.id}">
          <div class="id"><span class="avatar">${ic('estoque')}</span><div style="min-width:0"><strong>${esc(p.carName)}</strong><small>${esc(p.clientName)}${owner ? ` · ${esc(p.sellerName)}` : ''}</small></div></div>
          <div class="tags">${procPill(p.status, L.status)}</div><div class="by">${fmtDateTime(p.closedAt || p.statusAt)}</div>${ic('right')}</a>`).join('')}</div>`
        : `<div class="card empty">${ic('financiamentos')}<h2>Ainda não há processos fechados</h2><p>Entregas, reprovações e cancelamentos ficam aqui para consulta.</p></div>`;
    }
  };
  $('.skel.pillbar', page).outerHTML = '<div class="tabs" role="tablist"></div>';
  draw();
}

// ---------------------------------------------------------------- ficha do processo
async function viewProcess(key, id) {
  const page = shell(key, `<a class="back" href="#/${key}">${ic('left')}${S.user.role === 'owner' ? 'Financiamentos' : 'Processos'}</a><div id="proc">${skeleton(1)}<div class="skel tall" style="margin-top:20px"></div></div>`);
  let p;
  try { p = await api('GET', `/api/processes/${id}`); }
  catch (e) { if ($('#proc')) $('#proc').innerHTML = `<div class="card empty">${ic('lock')}<h2>Sem acesso</h2><p>${esc(e.message)}</p></div>`; return; }
  const el = $('#proc');
  if (!el) return;
  const L = p.status_labels, at = PROC_FLOW.indexOf(p.status);
  const steps = p.status === 'reprovado' || p.status === 'cancelado' ? null : [...PROC_FLOW, 'entregue'];
  const now = steps ? steps.indexOf(p.status) : -1;
  el.innerHTML = `<div class="car-page">
    <div class="car-left">
      <div class="card box phead">
        <div class="pcard-img big">${p.carCover ? `<img src="${esc(p.carCover)}" alt="">` : ic('estoque')}</div>
        <div><h1>${esc(p.carName)}</h1><p class="car-price">${fmtEuro(p.carPrice)}</p>
          <div class="car-pills">${procPill(p.status, L)}<span class="pill plain">${esc(p.kinds[p.kind])}</span></div></div>
      </div>
      ${p.status === 'aprovado' ? `<div class="card box note ok"><h2>Entrega marcada para ${fmtDay(p.deliveryDate)}</h2><p>Venda fechada. Falta entregar o carro${p.carReadyDate && p.carReadyDate > p.today ? `, que fica disponível a ${fmtDay(p.carReadyDate)}` : ''}.</p></div>` : ''}
      ${p.status === 'entregue' ? '<div class="card box note info"><h2>Carro entregue</h2><p>Processo arquivado. Os documentos do cliente são apagados 6 meses depois da entrega.</p></div>' : ''}
      ${p.status === 'reprovado' ? `<div class="card box note bad"><h2>Financiamento reprovado</h2><p>${esc(p.reason)}</p><small>O carro voltou a ficar disponível e o cliente continua na carteira de ${esc(p.sellerName)}.</small></div>` : ''}
      ${p.status === 'cancelado' ? `<div class="card box note"><h2>Venda cancelada</h2><p>${esc(p.reason)}</p></div>` : ''}
      ${p.stale ? `<div class="card box note bad"><h2>Parado há ${p.days} dias</h2><p>Este processo não tem movimento há mais de 3 dias.</p></div>` : ''}
      <div class="card box"><h2>Estado</h2>
        ${steps ? `<ol class="steps">${steps.map((st, i) => `<li class="${i < now ? 'done' : i === now ? 'now' : ''}"><i>${i < now ? ic('check') : ''}</i><span>${esc(L[st])}</span>${i === now ? `<small>${daysText(p.days)}</small>` : ''}</li>`).join('')}</ol>`
          : `<p class="muted">Fechado em ${fmtDateTime(p.closedAt)}.</p>`}
        <div class="pacts">
          ${p.can.next.length ? `<button class="btn primary" id="p-next">Atualizar estado</button>` : ''}
          ${p.can.reschedule ? `<button class="btn" id="p-date">${ic('calendar')}Remarcar entrega</button>` : ''}
          ${p.can.undo ? '<button class="btn danger" id="p-undo">Desfazer ligação</button>' : ''}
          ${p.can.release ? '<button class="btn danger" id="p-release">Libertar carro</button>' : ''}
          ${p.status === 'reprovado' && p.level !== 'granted' ? `<button class="btn primary" id="p-relink">${ic('link')}Ligar cliente a outro carro</button>` : ''}
        </div>
        ${!p.can.next.length && !p.can.undo && !p.can.release && p.active ? '<p class="fine" style="margin:14px 0 0">O proprietário trata do banco. Aqui acompanha o estado.</p>' : ''}
      </div>
    </div>
    <div class="stack">
      <div class="card box"><h2>Quem</h2>
        <div class="card menu flat" style="margin-top:14px">
          <a href="#/clientes/${p.clientId}">${ic('clientes')}<span><b>${esc(p.clientName)}</b><small>Cliente · ver dados e documentação</small></span>${ic('right')}</a>
          <a href="#/estoque/${p.carId}">${ic('estoque')}<span><b>${esc(p.carName)}</b><small>Carro · ${p.carReadyDate ? `entrega a partir de ${fmtDay(p.carReadyDate)}` : 'sem data mínima de entrega'}</small></span>${ic('right')}</a>
        </div>
        <dl class="kv wide"><dt>Vendedor</dt><dd>${esc(p.sellerName)}</dd><dt>Aberto em</dt><dd>${fmtDateTime(p.createdAt)}</dd></dl></div>
      <div class="card box"><h2>Histórico</h2>
        <ul class="timeline">${p.history.map((h) => `<li><time>${fmtDateTime(h.createdAt)}</time><span>${esc(h.detail)}</span><small>${esc(h.userName || '')}</small></li>`).join('')}</ul></div>
    </div></div>`;
  const on = (sel, fn) => { const b = $(sel, el); if (b) b.addEventListener('click', fn); };
  const again = () => viewProcess(key, id);
  on('#p-next', () => dialogStatus(p, again));
  on('#p-date', () => dialogDelivery(p, again));
  on('#p-undo', () => dialogCancel(p, false, again));
  on('#p-release', () => dialogCancel(p, true, again));
  on('#p-relink', () => dialogLink({ client: { id: p.clientId, name: p.clientName } }));
}

// ---- atualizar estado
function dialogStatus(p, done) {
  const L = p.status_labels;
  const minDate = p.carReadyDate && p.carReadyDate > p.today ? p.carReadyDate : p.today;
  const d = openDialog(`<h2>Atualizar estado</h2><p class="lead">${esc(p.carName)} · ${esc(p.clientName)}. Agora: ${esc(L[p.status])}.</p>
    <div class="choices">${p.can.next.map((st, i) => `<label class="choice ${PROC_DOT[st]}"><input type="radio" name="status" value="${st}" ${i === 0 ? 'checked' : ''}><span class="dot ${PROC_DOT[st]}"></span>
      <b>${p.kind === 'pronto' && st === 'aprovado' ? 'Venda fechada (aprovado)' : esc(L[st])}</b></label>`).join('')}</div>
    <div data-for="aprovado" hidden><label class="field"><span>Data de entrega</span><input class="input" type="date" name="deliveryDate" min="${p.carReadyDate || ''}" value="${minDate}">
      <small>${p.carReadyDate ? `O carro fica disponível para entrega a ${fmtDay(p.carReadyDate)}.` : 'O carro não tem data mínima de entrega.'}</small></label></div>
    <div data-for="reprovado" hidden><label class="field"><span>Motivo da recusa</span>
      <div class="chips">${REJECT_REASONS.map((r) => `<button type="button" class="chip" data-r="${esc(r)}">${esc(r)}</button>`).join('')}</div>
      <textarea class="input area" name="reason" maxlength="300" rows="2" placeholder="Escolha um motivo ou escreva"></textarea>
      <small>O carro volta a ficar disponível e o cliente continua com o vendedor.</small></label></div>
    <div data-for="entregue" hidden><p class="lead">Confirma que o carro foi entregue ao comprador? O processo fica arquivado e deixa de poder ser alterado.</p></div>
    ${dialogButtons('Guardar estado')}`,
  async (v) => {
    await api('PATCH', `/api/processes/${p.id}`, { status: v.status, deliveryDate: v.deliveryDate, reason: v.reason });
    toast(v.status === 'reprovado' ? 'Financiamento reprovado. O carro voltou a ficar disponível.' : v.status === 'entregue' ? 'Carro entregue. Processo arquivado.' : 'Estado atualizado.');
    done();
  });
  const sync = () => { const st = $('[name=status]:checked', d).value; $$('[data-for]', d).forEach((b) => { b.hidden = b.dataset.for !== st; }); };
  $$('[name=status]', d).forEach((r) => r.addEventListener('change', sync));
  $$('.chip', d).forEach((c) => c.addEventListener('click', () => { $('[name=reason]', d).value = c.dataset.r; $$('.chip', d).forEach((x) => x.classList.toggle('on', x === c)); }));
  sync();
}

function dialogDelivery(p, done) {
  openDialog(`<h2>Remarcar entrega</h2><p class="lead">${esc(p.carName)} · ${esc(p.clientName)}.</p>
    <label class="field"><span>Nova data de entrega</span><input class="input" type="date" name="deliveryDate" required min="${p.carReadyDate || ''}" value="${p.deliveryDate || ''}">
      ${p.carReadyDate ? `<small>Nunca antes de ${fmtDay(p.carReadyDate)}.</small>` : ''}</label>${dialogButtons('Guardar data')}`,
  async (v) => { await api('PATCH', `/api/processes/${p.id}`, { deliveryDate: v.deliveryDate }); toast('Entrega remarcada.'); done(); });
}

// Desfazer (vendedor, antes do envio ao banco) ou libertar (proprietário, com motivo).
function dialogCancel(p, release, done) {
  openDialog(`<h2>${release ? 'Libertar este carro?' : 'Desfazer a ligação?'}</h2>
    <p class="lead">${release ? 'A venda é cancelada e o carro volta a ficar disponível para todos.' : 'O carro volta a ficar disponível para todos.'} O cliente e os documentos continuam na carteira de ${esc(p.sellerName)}.</p>
    ${release ? '<label class="field"><span>Motivo</span><textarea class="input area" name="reason" required maxlength="300" rows="2"></textarea></label>' : ''}
    ${dialogButtons(release ? 'Libertar carro' : 'Desfazer ligação', 'danger')}`,
  async (v) => { await api('PATCH', `/api/processes/${p.id}`, { status: 'cancelado', reason: v.reason }); toast(release ? 'Carro libertado.' : 'Ligação desfeita. O carro está disponível.'); done(); });
}

// ---------------------------------------------------------------- ligar cliente a carro
// Começa pelo cliente (escolhe-se o carro) ou pelo carro (escolhe-se o cliente); acaba sempre no ecrã de confirmação.
async function dialogLink({ client = null, car = null }) {
  let d;
  const close = () => { if (d && d.open) d.close(); };
  const pickCar = async () => {
    let L;
    try { L = await api('GET', '/api/cars'); } catch (e) { return toast(e.message, true); }
    const free = L.cars.filter((c) => c.availability === 'disponivel');
    close();
    d = openDialog(`<h2>Ligar ${esc(client.name)} a um carro</h2><p class="lead">Escolha um carro disponível.</p>
      <label class="search" style="max-width:none;margin-bottom:14px">${ic('search')}<input class="input" type="search" id="lk-q" placeholder="Procurar marca, modelo ou matrícula" autocomplete="off"></label>
      <div class="pick" id="lk-list"></div>
      <div class="row"><button type="button" class="btn" data-close>Cancelar</button><button type="submit" hidden></button></div>`, async () => {}, 'wide');
    const draw = (term) => {
      const words = term.toLowerCase().split(/\s+/).filter(Boolean);
      const shown = free.filter((c) => words.every((w) => `${c.brand} ${c.model} ${c.version || ''} ${c.plate || ''} ${c.year || ''}`.toLowerCase().includes(w)));
      $('#lk-list', d).innerHTML = shown.length ? shown.map((c) => `<button type="button" class="pick-row" data-id="${c.id}">
        <span class="pcard-img">${c.cover ? `<img src="${esc(c.cover)}" alt="" loading="lazy">` : ic('estoque')}</span>
        <span class="pick-main"><b>${esc(`${c.brand} ${c.model} ${c.version || ''}`.trim())}</b><small>${esc([c.year, c.km !== null ? `${fmtNum(c.km)} km` : null, L.situations[c.situation]].filter(Boolean).join(' · '))}</small></span>
        <strong>${fmtEuro(c.price)}</strong></button>`).join('') : `<p class="col-empty">${free.length ? 'Nenhum carro encontrado.' : 'Não há carros disponíveis neste momento.'}</p>`;
      $$('.pick-row', d).forEach((b) => b.addEventListener('click', () => { car = free.find((c) => c.id === Number(b.dataset.id)); confirm(); }));
    };
    $('#lk-q', d).addEventListener('input', (e) => draw(e.target.value));
    draw('');
  };
  const pickClient = async () => {
    let L;
    try { L = await api('GET', '/api/clients'); } catch (e) { return toast(e.message, true); }
    const ready = L.clients.filter((c) => !c.granted && ['pronto', 'reprovado'].includes(c.label.key));
    close();
    d = openDialog(`<h2>Ligar cliente a este carro</h2><p class="lead">${esc(`${car.brand} ${car.model}`)} · ${fmtEuro(car.price)}. Só aparecem clientes com a documentação completa e sem carro.</p>
      <div class="pick">${ready.length ? ready.map((c) => `<button type="button" class="pick-row" data-id="${c.id}"><span class="avatar">${esc(initials(c.name))}</span>
        <span class="pick-main"><b>${esc(c.name)}</b><small>${esc([c.phone, S.user.role === 'owner' ? c.sellerName : null].filter(Boolean).join(' · '))}</small></span>${clientPill(c.label)}</button>`).join('')
        : '<p class="col-empty">Não há clientes prontos para ligar. Complete a documentação de um cliente primeiro.</p>'}</div>
      <div class="row"><button type="button" class="btn" data-close>Cancelar</button><button type="submit" hidden></button></div>`, async () => {}, 'wide');
    $$('.pick-row', d).forEach((b) => b.addEventListener('click', () => { client = ready.find((c) => c.id === Number(b.dataset.id)); confirm(); }));
  };
  const confirm = () => {
    close();
    d = openDialog(`<h2>Confirmar e reservar</h2>
      <dl class="kv wide summary"><dt>Cliente</dt><dd>${esc(client.name)}</dd><dt>Carro</dt><dd>${esc(`${car.brand} ${car.model} ${car.version || ''}`.trim())}</dd>
        <dt>Preço</dt><dd>${fmtEuro(car.price)}</dd><dt>Entrega a partir de</dt><dd>${car.readyDate ? fmtDay(car.readyDate) : 'Sem data mínima'}</dd></dl>
      <div class="choices two"><label class="choice"><input type="radio" name="kind" value="financiamento" checked><b>Financiamento</b></label>
        <label class="choice"><input type="radio" name="kind" value="pronto"><b>Pronto pagamento</b></label></div>
      <p class="fine" style="margin:16px 0 4px">O carro fica reservado e a documentação segue para o proprietário.</p>
      ${dialogButtons('Confirmar e reservar')}`,
    async (v) => {
      try {
        const r = await api('POST', '/api/processes', { clientId: client.id, carId: car.id, kind: v.kind });
        toast('Carro reservado. A documentação seguiu para o proprietário.');
        location.hash = `#/${NAV[S.user.role].side.includes('financiamentos') ? 'financiamentos' : 'processos'}/${r.id}`;
      } catch (e) {
        if (e.code === 'car_taken') { toast(e.message, true); close(); car = null; if (client) pickCar(); else render(); return; }
        throw e;
      }
    });
  };
  if (client && car) confirm(); else if (client) pickCar(); else pickClient();
}
window.startLink = (client) => dialogLink({ client });
window.startLinkCar = (car) => dialogLink({ car });

VIEWS.processos = (rest) => (rest[0] ? viewProcess('processos', rest[0]) : viewProcesses('processos'));
VIEWS.financiamentos = (rest) => (rest[0] ? viewProcess('financiamentos', rest[0]) : viewProcesses('financiamentos'));
