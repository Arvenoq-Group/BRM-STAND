'use strict';
// BRM Automóveis — módulo 3: leads, clientes, documentos, segundo titular e liberações.
// Usa as peças comuns de app.js, carregado a seguir a este ficheiro.

window.VIEWS = window.VIEWS || {};

const CLIENT_DOT = { lead: 'plain', docs: 'warn', pronto: 'ok', financiamento: 'warn', vendido: 'info', reprovado: 'red', arquivado: 'mute' };
const clientPill = (l) => `<span class="pill ${CLIENT_DOT[l.key] || 'plain'}"><b>${esc(l.text)}</b></span>`;
let clientsTab = 'cliente', clientsSearch = '', clientsSeller = '';
let clientTab = 'dados', clientTitular = 1;

const fmtSize = (n) => (n >= 1048576 ? `${(n / 1048576).toFixed(1).replace('.', ',')} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);

// ---------------------------------------------------------------- lista
async function viewClients() {
  const owner = S.user.role === 'owner';
  const page = shell('clientes', `${pageHead('Clientes', owner ? 'Todos os leads e clientes do stand.' : 'Os leads e clientes da sua carteira.',
    can('clients.create') ? `<button class="btn primary" id="add-lead">${ic('plus')}Novo lead</button>` : '')}
    <div class="skel pillbar wide"></div><div id="clients">${skeleton(5)}</div>`);
  const add = $('#add-lead', page);
  if (add) add.addEventListener('click', dialogLead);
  const L = await api('GET', '/api/clients');
  if (!$('#clients')) return;
  const sellers = [...new Map(L.clients.map((c) => [c.sellerId, c.sellerName])).entries()].sort((a, b) => a[1].localeCompare(b[1]));
  if (!L.clients.some((c) => c.stage === clientsTab) && L.clients.length) clientsTab = L.clients.some((c) => c.stage === 'cliente') ? 'cliente' : 'lead';
  $('.skel.pillbar', page).outerHTML = `
    <div class="toolbar">
      <label class="search">${ic('search')}<input class="input" type="search" id="cl-q" placeholder="Procurar nome, telefone ou e-mail" value="${esc(clientsSearch)}" autocomplete="off"></label>
      <div class="tabs" role="tablist" id="cl-t"></div>
      ${owner && sellers.length > 1 ? `<select class="input sel" id="cl-s" aria-label="Filtrar por vendedor"><option value="">Todos os vendedores</option>
        ${sellers.map(([id, n]) => `<option value="${id}" ${String(id) === clientsSeller ? 'selected' : ''}>${esc(n)}</option>`).join('')}</select>` : ''}
    </div>`;
  const draw = () => {
    const pool = L.clients.filter((c) => !clientsSeller || String(c.sellerId) === clientsSeller);
    $('#cl-t').innerHTML = [['lead', 'Leads'], ['cliente', 'Clientes']].map(([k, l]) =>
      `<button role="tab" data-t="${k}" class="${k === clientsTab ? 'on' : ''}" aria-selected="${k === clientsTab}">${l}<b>${pool.filter((c) => c.stage === k).length}</b></button>`).join('');
    $$('#cl-t button').forEach((b) => b.addEventListener('click', () => { clientsTab = b.dataset.t; draw(); }));
    const words = clientsSearch.toLowerCase().split(/\s+/).filter(Boolean);
    const shown = pool.filter((c) => c.stage === clientsTab && words.every((w) => `${c.name} ${c.phone || ''} ${(c.phone || '').replace(/\s/g, '')} ${c.email || ''}`.toLowerCase().includes(w)));
    const el = $('#clients');
    if (!shown.length) {
      const none = !L.clients.length;
      el.innerHTML = `<div class="card empty">${ic('clientes')}<h2>${none ? 'Ainda não tem leads' : clientsTab === 'lead' ? 'Sem leads por abrir' : 'Nenhum cliente encontrado'}</h2>
        <p>${none ? 'Crie o primeiro lead com o nome e um contacto.' : 'Experimente outra procura ou o outro separador.'}</p></div>`;
      return;
    }
    el.innerHTML = `<div class="users">${shown.map((c) => `
      <a class="card rowc" href="#/clientes/${c.id}">
        <div class="id"><span class="avatar">${esc(initials(c.name))}</span>
          <div style="min-width:0"><strong>${esc(c.name)}${c.hasSecond ? '<span class="you">2 titulares</span>' : ''}</strong>
            <small>${esc([c.phone, c.email].filter(Boolean).join(' · '))}</small></div></div>
        <div class="tags">${clientPill(c.label)}${c.granted ? '<span class="pill plain">Liberado a si</span>' : ''}</div>
        ${owner || c.granted ? `<div class="by">${ic('vendedores')}${esc(c.sellerName)}</div>` : ''}
        ${ic('right')}</a>`).join('')}</div>`;
  };
  let t;
  $('#cl-q').addEventListener('input', (e) => { clientsSearch = e.target.value; clearTimeout(t); t = setTimeout(draw, 120); });
  const sel = $('#cl-s');
  if (sel) sel.addEventListener('change', () => { clientsSeller = sel.value; draw(); });
  draw();
}

function dialogLead() {
  openDialog(`
    <h2>Novo lead</h2><p class="lead">Basta o nome e um contacto. Os restantes dados preenchem-se ao abrir o cliente.</p>
    <label class="field"><span>Nome</span><input class="input" name="name" required maxlength="80" autocomplete="off" autofocus></label>
    <label class="field"><span>Telefone</span><input class="input" type="tel" name="phone" maxlength="30" autocomplete="off"></label>
    <label class="field"><span>E-mail</span><input class="input" type="email" name="email" maxlength="200" autocomplete="off"></label>
    <div class="err" role="alert"></div>
    <div class="row"><button type="button" class="btn" data-close>Cancelar</button>
      <button type="submit" class="btn" name="open" value="">Guardar lead</button>
      <button type="submit" class="btn primary" name="open" value="1">Guardar e abrir cliente</button></div>`,
  async (v) => {
    const r = await api('POST', '/api/clients', { name: v.name, phone: v.phone, email: v.email, open: v.open === '1' });
    toast(v.open === '1' ? 'Cliente aberto. Preencha os dados.' : 'Lead guardado.');
    if (v.open === '1') { clientTab = 'dados'; location.hash = `#/clientes/${r.id}`; } else { clientsTab = 'lead'; viewClients(); }
  });
}

// ---------------------------------------------------------------- ficha
async function viewClient(id) {
  const page = shell('clientes', `<a class="back" href="#/clientes">${ic('left')}Clientes</a><div id="client">${skeleton(1)}<div class="skel tall" style="margin-top:20px"></div></div>`);
  let c;
  try { c = await api('GET', `/api/clients/${id}`); }
  catch (e) {
    if ($('#client')) $('#client').innerHTML = `<div class="card empty">${ic('lock')}<h2>${e.status === 403 ? 'Sem acesso' : 'Cliente não encontrado'}</h2><p>${esc(e.message)}</p></div>`;
    return;
  }
  const el = $('#client');
  if (!el) return;
  const edit = c.level !== 'granted' && !c.archived;
  const procKey = S.user.role === 'owner' ? 'financiamentos' : 'processos';
  if (c.stage === 'lead') clientTab = 'dados';
  if (!c.second) clientTitular = 1;
  el.innerHTML = `
    <div class="card box chead">
      <span class="avatar xl">${esc(initials(c.name))}</span>
      <div class="chead-main"><h1 id="c-name">${esc(c.name)}</h1>
        <p id="c-contact">${esc([c.phone, c.email].filter(Boolean).join(' · ')) || 'Sem contacto'}</p>
        <div class="car-pills">${clientPill(c.label)}${S.user.role === 'owner' || c.level === 'granted' ? `<span class="pill plain">${ic('vendedores')}${esc(c.sellerName)}</span>` : ''}
          ${c.grants.map((g) => `<span class="pill plain">Liberado a ${esc(g.name)}</span>`).join('')}</div></div>
      <div class="chead-acts">
        ${c.stage === 'lead' && edit ? `<button class="btn primary" id="c-open">Abrir cliente</button>` : ''}
        ${c.canLink ? `<button class="btn primary" id="c-link-top">${ic('link')}${c.process ? 'Ligar a outro carro' : 'Ligar a um carro'}</button>` : ''}
        ${c.process && c.process.active ? `<a class="btn primary" href="#/${procKey}/${c.process.id}">Ver processo · ${esc(c.process.carName)}${ic('right')}</a>` : ''}
        ${can('clients.grant') ? `<button class="btn" id="c-grant">${ic('share')}Liberar a outro vendedor</button>` : ''}
      </div>
    </div>
    ${c.stage === 'lead' ? '' : `<div class="tabs" role="tablist" id="c-tabs">${[['dados', 'Dados'], ['docs', `Documentos${c.missing ? `<b>${c.missing}</b>` : ''}`], ['hist', 'Histórico']]
      .map(([k, l]) => `<button role="tab" data-t="${k}" class="${k === clientTab ? 'on' : ''}">${l}</button>`).join('')}</div>`}
    ${c.second && clientTab !== 'hist' ? `<div class="tabs sub" id="c-tit">${[[1, '1.º titular'], [2, '2.º titular']]
      .map(([k, l]) => `<button data-n="${k}" class="${k === clientTitular ? 'on' : ''}">${l}</button>`).join('')}</div>` : ''}
    <div id="c-body"></div>`;
  $$('#c-tabs button', el).forEach((b) => b.addEventListener('click', () => { clientTab = b.dataset.t; viewClient(id); }));
  $$('#c-tit button', el).forEach((b) => b.addEventListener('click', () => { clientTitular = Number(b.dataset.n); viewClient(id); }));
  const open = $('#c-open', el);
  if (open) open.addEventListener('click', async () => {
    try { await api('PATCH', `/api/clients/${id}`, { stage: 'cliente' }); toast('Cliente aberto. Preencha os dados.'); viewClient(id); } catch (e) { toast(e.message, true); }
  });
  const lt = $('#c-link-top', el);
  if (lt) lt.addEventListener('click', () => window.startLink(c));
  const grant = $('#c-grant', el);
  if (grant) grant.addEventListener('click', () => dialogGrant(c));
  const body = $('#c-body', el);
  if (clientTab === 'docs') drawDocs(body, c);
  else if (clientTab === 'hist') body.innerHTML = `<div class="card box"><h2>Histórico</h2><ul class="timeline">${c.history.map((h) =>
    `<li><time>${fmtDateTime(h.createdAt)}</time><span>${esc(h.detail)}</span><small>${esc(h.userName || '')}</small></li>`).join('')}</ul></div>`;
  else drawData(body, c, edit);
}

// ---- separador Dados: grava cada campo ao sair dele
function drawData(body, c, edit) {
  const second = clientTitular === 2 && c.second;
  const p = second ? c.second : c;
  const dis = edit ? '' : 'disabled';
  const inp = (k, label, attrs = '') => `<label class="field" data-w="${k}"><span>${label}<em class="saved">Guardado</em></span>
    <input class="input" data-f="${k}" value="${esc(p[k] ?? '')}" ${attrs} ${dis}><small class="ferr"></small></label>`;
  const sel = (k, label, opts) => `<label class="field" data-w="${k}"><span>${label}<em class="saved">Guardado</em></span>
    <select class="input" data-f="${k}" ${dis}><option value="">Escolher…</option>${Object.entries(opts).map(([v, t]) => `<option value="${v}" ${p[k] === v ? 'selected' : ''}>${esc(t)}</option>`).join('')}</select><small class="ferr"></small></label>`;
  const num = 'inputmode="numeric" autocomplete="off"';
  const lead = c.stage === 'lead';
  body.innerHTML = `<div class="cols data">
    <div class="card box"><h2>Contacto</h2><p>${second ? 'Os dados do segundo titular.' : 'Como falar com o cliente.'}</p>
      ${inp('name', 'Nome', 'maxlength="80" autocomplete="off"')}${inp('phone', 'Telefone', 'type="tel" maxlength="30" autocomplete="off"')}${inp('email', 'E-mail', 'type="email" maxlength="200" autocomplete="off"')}</div>
    ${lead ? `<div class="card box"><h2>Lead</h2><p>Este contacto ainda é só um lead. Abra o cliente para preencher os dados pessoais e juntar a documentação.</p>
      ${edit ? '<button class="btn primary" id="c-open2">Abrir cliente</button>' : ''}</div>` : `
    <div class="card box"><h2>Habitação</h2><p>Onde vive e quanto paga.</p>
      ${sel('housing', 'Tipo de habitação', c.options.housing)}${inp('yearsPt', 'Anos em Portugal', num)}${inp('rent', 'Renda ou prestação da casa (€ por mês)', num)}</div>
    <div class="card box"><h2>Trabalho</h2><p>Vínculo e rendimento.</p>
      ${sel('contract', 'Tipo de contrato de trabalho', c.options.contract)}${inp('yearsCompany', 'Anos na empresa', num)}${inp('income', 'Rendimento mensal líquido (€)', num)}</div>
    ${second ? '' : `<div class="card box"><h2>Negócio</h2><p>O que o cliente consegue pagar.</p>
      ${inp('maxDown', 'Valor de entrada máxima (€)', num)}${inp('maxInstallment', 'Valor de prestação máxima (€ por mês)', num)}
      <label class="switch"><input type="checkbox" id="c-second" ${c.hasSecond ? 'checked' : ''} ${dis}><i></i><span>Segundo titular<small>Abre uma segunda ficha, com os mesmos dados e documentos.</small></span></label></div>`}`}
  </div>`;
  const o2 = $('#c-open2', body);
  if (o2) o2.addEventListener('click', () => $('#c-open').click());
  const url = second ? `/api/clients/${c.id}/second` : `/api/clients/${c.id}`;
  $$('[data-f]', body).forEach((f) => f.addEventListener('change', async () => {
    const wrap = f.closest('.field'), err = $('.ferr', wrap);
    err.textContent = ''; wrap.classList.remove('saved-on');
    try {
      await api('PATCH', url, { [f.dataset.f]: f.value });
      p[f.dataset.f] = f.value;
      wrap.classList.add('saved-on'); setTimeout(() => wrap.classList.remove('saved-on'), 1800);
      if (!second && ['name', 'phone', 'email'].includes(f.dataset.f)) {
        $('#c-name').textContent = c.name; $('#c-contact').textContent = [c.phone, c.email].filter(Boolean).join(' · ') || 'Sem contacto';
      }
    } catch (e) { err.textContent = e.message; }
  }));
  const sw = $('#c-second', body);
  if (sw) sw.addEventListener('change', async () => {
    try { await api('PATCH', `/api/clients/${c.id}`, { hasSecond: sw.checked }); toast(sw.checked ? 'Segundo titular adicionado.' : 'Segundo titular desligado.'); clientTitular = sw.checked ? 2 : 1; viewClient(c.id); }
    catch (e) { sw.checked = !sw.checked; toast(e.message, true); }
  });
}

// ---- separador Documentos: lista de verificação
function drawDocs(body, c) {
  const titular = clientTitular === 2 && c.second ? 2 : 1;
  const list = titular === 2 ? c.second.docs : c.docs;
  const edit = c.level !== 'granted' && !c.archived;
  if (!c.consentAt) {
    body.innerHTML = `<div class="card box consent"><h2>Consentimento do cliente</h2>
      <p>Antes de guardar documentos, confirme que o cliente autorizou o stand a tratar os seus dados pessoais para o pedido de financiamento (RGPD). Fica registado com a data de hoje.</p>
      ${edit ? `<button class="btn primary" id="c-consent">${ic('check')}O cliente autorizou</button>` : '<p class="muted">Só o vendedor responsável ou o proprietário registam o consentimento.</p>'}</div>`;
    const b = $('#c-consent', body);
    if (b) b.addEventListener('click', async () => { try { await api('PATCH', `/api/clients/${c.id}`, { consent: true }); toast('Consentimento registado.'); viewClient(c.id); } catch (e) { toast(e.message, true); } });
    return;
  }
  const item = (d) => {
    const ok = d.files.length > 0, full = d.files.length >= d.max;
    return `<li class="doc ${ok ? 'ok' : d.required ? 'miss' : ''} ${c.archived ? 'ro' : ''}" data-kind="${d.kind}">
      <span class="doc-st">${ic(ok ? 'check' : d.required ? 'x' : 'file')}</span>
      <div class="doc-main"><strong>${esc(d.label)}</strong><small>${ok ? `${d.files.length}${d.max > 1 ? ` de ${d.max}` : ''} ficheiro${d.files.length > 1 ? 's' : ''}` : d.required ? 'Em falta' : 'Opcional'}${d.hint && !ok ? ` · ${esc(d.hint)}` : ''}</small>
        ${d.files.map((f) => `<div class="doc-file"><button type="button" class="linkbtn" data-open="${f.id}">${ic('file')}${esc(f.name)}</button><span>${fmtSize(f.size)}</span>
          ${edit ? `<button type="button" class="doc-del" data-del="${f.id}" aria-label="Remover ${esc(f.name)}">${ic('trash')}</button>` : ''}</div>`).join('')}
        <div class="progress" hidden><i></i></div></div>
      ${full || c.archived ? '' : `<label class="btn sm">${ic('upload')}Adicionar<input type="file" accept="application/pdf,image/*" data-up="${d.kind}" hidden></label>`}</li>`;
  };
  const req = list.filter((d) => d.required), opt = list.filter((d) => !d.required);
  const missing = req.filter((d) => !d.files.length).length;
  body.innerHTML = `<div class="cols docs-cols">
    <div class="card box"><h2>Obrigatórios</h2><p>${missing ? `Faltam ${missing} de ${req.length}.` : 'Tudo entregue.'} PDF ou fotografia, até 15 MB.</p><ul class="doclist">${req.map(item).join('')}</ul></div>
    <div class="stack">
      <div class="card box"><h2>Opcionais</h2><p>Ajudam na análise do banco.</p><ul class="doclist">${opt.map(item).join('')}</ul></div>
      <div class="card box"><h2>Ligar a um carro</h2><p>${c.process && c.process.active ? `Este cliente está ligado ao ${esc(c.process.carName)}.`
        : c.missing ? `Faltam ${c.missing} documento${c.missing > 1 ? 's' : ''} obrigatório${c.missing > 1 ? 's' : ''}${c.second ? ', contando os dois titulares' : ''}.`
        : c.level === 'granted' ? 'Só o vendedor responsável ou o proprietário ligam este cliente a um carro.' : 'Documentação completa. O cliente pode ser ligado a um carro disponível.'}</p>
        ${c.retentionUntil ? `<p class="fine" style="margin:-8px 0 16px">Documentos guardados até ${new Date(c.retentionUntil).toLocaleDateString('pt-PT')}.</p>` : ''}
        <button class="btn primary" id="c-link" ${c.canLink ? '' : 'disabled'}>${ic('link')}Ligar a um carro</button></div>
    </div></div>`;
  const files = new Map(list.flatMap((d) => d.files).map((f) => [String(f.id), f]));
  $$('[data-open]', body).forEach((b) => b.addEventListener('click', () => openDoc(files.get(b.dataset.open))));
  $$('[data-del]', body).forEach((b) => b.addEventListener('click', async () => {
    if (!b.dataset.sure) { b.dataset.sure = '1'; b.classList.add('sure'); b.innerHTML = 'Remover?'; return; } // segundo toque confirma
    try { await api('DELETE', `/api/docs/${b.dataset.del}`); toast('Documento removido.'); viewClient(c.id); } catch (e) { toast(e.message, true); }
  }));
  $$('[data-up]', body).forEach((inp) => inp.addEventListener('change', async () => {
    const file = inp.files[0]; inp.value = '';
    if (!file) return;
    const li = inp.closest('.doc'), bar = $('.progress', li), fill = $('i', bar);
    bar.hidden = false; li.classList.add('busy');
    try {
      await uploadDoc(c.id, titular, inp.dataset.up, file, (f) => { fill.style.width = `${Math.round(f * 100)}%`; });
      toast('Documento enviado.'); viewClient(c.id);
    } catch (e) { bar.hidden = true; li.classList.remove('busy'); toast(e.message, true); }
  }));
  const link = $('#c-link', body);
  if (link) link.addEventListener('click', () => (window.startLink ? window.startLink(c) : toast('A ligação a um carro chega com o módulo de vendas.')));
}

// Fotografias grandes são reduzidas no aparelho (lado maior até 2200 px, para continuarem legíveis); PDF e HEIC seguem como estão.
async function prepareDoc(file) {
  if (!/^image\/(jpeg|png|webp)$/.test(file.type) || file.size < 900 * 1024) return file;
  try {
    const img = await createImageBitmap(file, { imageOrientation: 'from-image' });
    const k = Math.min(1, 2200 / Math.max(img.width, img.height));
    const cv = document.createElement('canvas'); cv.width = Math.round(img.width * k); cv.height = Math.round(img.height * k);
    cv.getContext('2d').drawImage(img, 0, 0, cv.width, cv.height);
    const blob = await new Promise((ok) => cv.toBlob(ok, 'image/jpeg', 0.85));
    return blob && blob.size < file.size ? new File([blob], file.name.replace(/\.\w+$/, '') + '.jpg', { type: 'image/jpeg' }) : file;
  } catch { return file; }
}
// Envio em três passos: declarar o ficheiro, mandar os pedaços por ordem e confirmar.
// `startPath` declara o ficheiro (cliente ou carro); `base` é onde vivem os pedaços (/api/docs ou /api/cardocs).
async function sendFile(startPath, meta, base, original, onProgress) {
  if (original.size > 40 * 1024 * 1024) throw new Error('O ficheiro é demasiado grande.');
  const file = await prepareDoc(original);
  if (file.size > 15 * 1024 * 1024) throw new Error('O ficheiro tem mais de 15 MB.');
  const { id, chunks, chunkSize } = await api('POST', startPath, { ...meta, name: file.name.slice(0, 120), size: file.size });
  try {
    for (let i = 0; i < chunks; i++) {
      await apiRaw(`${base}/${id}/chunks/${i}`, file.slice(i * chunkSize, (i + 1) * chunkSize));
      onProgress((i + 1) / chunks);
    }
    await api('POST', `${base}/${id}/complete`);
  } catch (e) { api('DELETE', `${base}/${id}`).catch(() => {}); throw e; }
}
const uploadDoc = (clientId, titular, kind, file, onProgress) => sendFile(`/api/clients/${clientId}/docs`, { kind, titular }, '/api/docs', file, onProgress);

// Pré-visualização: junta os pedaços no aparelho e mostra o ficheiro com o tipo que o servidor confirmou.
async function openDoc(f, base = '/api/docs') {
  const d = openDialog(`<h2>${esc(f.name)}</h2><p class="lead" id="doc-msg">A carregar o documento…</p>
    <div class="progress"><i></i></div><div id="doc-view"></div>
    <div class="row"><button type="button" class="btn" data-close>Fechar</button><button type="submit" hidden></button></div>`, async () => {}, 'wide');
  try {
    const parts = [];
    for (let i = 0; i < f.chunks; i++) {
      const res = await fetch(`${base}/${f.id}/chunks/${i}`, { credentials: 'same-origin' });
      if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || 'Não foi possível abrir o documento.');
      parts.push(await res.arrayBuffer());
      if (!d.isConnected) return;
      $('.progress i', d).style.width = `${Math.round(((i + 1) / f.chunks) * 100)}%`;
    }
    const url = URL.createObjectURL(new Blob(parts, { type: f.mime }));
    d.addEventListener('close', () => setTimeout(() => URL.revokeObjectURL(url), 60000));
    $('.progress', d).hidden = true;
    const img = /^image\/(jpeg|png)$/.test(f.mime);
    $('#doc-msg', d).textContent = img ? `${fmtSize(f.size)} · enviado em ${fmtDateTime(f.createdAt)}` : 'Documento pronto.';
    $('#doc-view', d).innerHTML = `${img ? `<img class="doc-img" src="${url}" alt="">` : ''}
      <div class="doc-open">${f.mime === 'application/pdf' ? `<a class="btn primary" href="${url}" target="_blank" rel="noopener">${ic('file')}Abrir PDF</a>` : ''}
        <a class="btn" href="${url}" download="${esc(f.name)}">${ic('upload')}Guardar no aparelho</a></div>`;
  } catch (e) { $('#doc-msg', d).textContent = e.message; $('.progress', d).hidden = true; }
}

// ---------------------------------------------------------------- liberações (proprietário)
async function dialogGrant(c) {
  let sellers;
  try { sellers = await api('GET', '/api/sellers'); } catch (e) { return toast(e.message, true); }
  const others = sellers.filter((s) => s.id !== c.sellerId);
  const has = new Set(c.grants.map((g) => g.sellerId));
  const d = openDialog(`<h2>Liberar a outro vendedor</h2>
    <p class="lead">O vendedor liberado vê os dados e documentos de ${esc(c.name)}, pode juntar documentos e atualizar o estado no banco. A venda continua a contar para ${esc(c.sellerName)}.</p>
    ${others.length ? `<ul class="grant-list">${others.map((s) => `<li><span class="avatar sm">${esc(initials(s.name))}</span><strong>${esc(s.name)}</strong>
      <button type="button" class="btn sm ${has.has(s.id) ? 'danger' : ''}" data-s="${s.id}" data-on="${has.has(s.id) ? 1 : ''}">${has.has(s.id) ? 'Retirar acesso' : 'Liberar'}</button></li>`).join('')}</ul>`
      : '<p class="muted">Não há outros vendedores ativos.</p>'}
    <div class="row"><button type="button" class="btn" data-close>Fechar</button><button type="submit" hidden></button></div>`, async () => {});
  $$('[data-s]', d).forEach((b) => b.addEventListener('click', async () => {
    try {
      await api(b.dataset.on ? 'DELETE' : 'PUT', `/api/clients/${c.id}/grants/${b.dataset.s}`);
      toast(b.dataset.on ? 'Acesso retirado.' : 'Cliente liberado.'); d.close(); viewClient(c.id);
    } catch (e) { toast(e.message, true); }
  }));
}

VIEWS.clientes = (rest) => (rest[0] ? viewClient(rest[0]) : viewClients());
