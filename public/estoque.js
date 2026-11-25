'use strict';
// BRM Automóveis — módulo 2: estoque (lista, ficha do carro, cadastro e fotografias).
// Usa as peças comuns de app.js ($, esc, ic, api, shell, openDialog, …), que são carregadas a seguir a este ficheiro.

window.VIEWS = window.VIEWS || {};

const CAR_DOT = { disponivel: 'ok', financiamento: 'warn', vendido: 'info', entregue: 'mute' };
const FUEL = { gasolina: 'Gasolina', diesel: 'Diesel', hibrido: 'Híbrido', plugin: 'Híbrido plug-in', eletrico: 'Elétrico', gpl: 'GPL' };
const GEARBOX = { manual: 'Manual', automatica: 'Automática' };
let carsFilter = 'todos', carsSearch = '';

const carTitle = (c) => `${esc(c.brand)} ${esc(c.model)}${c.version ? ` <span>${esc(c.version)}</span>` : ''}`;
const carSub = (c) => [c.year, c.km !== null ? `${fmtNum(c.km)} km` : null, FUEL[c.fuel], GEARBOX[c.gearbox]].filter(Boolean).join(' · ');
// Faixa por cima da fotografia quando o carro já não está livre.
function carRibbon(c) {
  if (c.availability === 'disponivel') return '';
  const text = c.availability === 'financiamento' ? 'Reservado' : c.availability === 'vendido' ? 'Vendido' : 'Entregue';
  return `<div class="ribbon ${c.availability}"><b>${text}</b>${c.lock ? `<small>por ${esc(c.lock.sellerName)}</small>` : ''}</div>`;
}

// ---------------------------------------------------------------- partilha por WhatsApp
// Mensagem com os dados do carro, pronta a enviar a qualquer contacto.
// O preço que este utilizador mostra: o vendedor mostra o dele (quando o definiu); o proprietário, o sugerido.
const shownPrice = (c) => (c.myPrice ?? c.price);
function carMessage(c, L, withLink) {
  const seller = S.user.role === 'seller';
  const lines = [`*${[c.brand, c.model, c.version].filter(Boolean).join(' ')}*`, carSub(c)].filter(Boolean);
  if (c.color) lines.push(`Cor: ${c.color}`);
  lines.push(`Preço: ${fmtEuro(shownPrice(c))}`);
  if (c.situation === 'pronto') lines.push('Pronto para entrega');
  else if (c.readyDate) lines.push(`Entrega a partir de ${fmtDay(c.readyDate)}`);
  else if (c.situation === 'transporte' && c.arrivalDate) lines.push(`Chega a ${fmtDay(c.arrivalDate)}`);
  // O vendedor assina com o nome e o telefone dele; o proprietário, com os do stand.
  lines.push('', (seller ? [S.user.name, S.user.phone] : [S.standName, S.standPhone]).filter(Boolean).join(' · '));
  // A ligação abre a página do carro com todas as fotografias; é dela que o WhatsApp tira a imagem da pré-visualização.
  if (withLink && c.share) lines.push(`${location.origin}${c.share}`);
  return lines.join('\n').replace(/[\u202f\u00a0]/g, ' ');
}
const coverFiles = new Map(); // carro → fotografia de capa já descarregada (pedida ao aproximar do botão, para a partilha abrir de imediato)
function coverFile(c) {
  if (!c.cover) return Promise.resolve(null);
  if (!coverFiles.has(c.id)) {
    coverFiles.set(c.id, fetch(c.cover.replace('?t=1', ''), { credentials: 'same-origin' }).then((r) => (r.ok ? r.blob() : null))
      .then((b) => b && new File([b], `${c.brand}-${c.model}`.replace(/[^\w-]+/g, '-').toLowerCase() + '.jpg', { type: 'image/jpeg' })).catch(() => null));
  }
  return coverFiles.get(c.id);
}
const canShareFiles = () => { try { return !!navigator.canShare && navigator.canShare({ files: [new File([''], 'a.jpg', { type: 'image/jpeg' })] }); } catch { return false; } };
async function shareCar(c, L, withLink) {
  const text = carMessage(c, L, withLink);
  if (canShareFiles()) {
    // Telemóvel (e alguns computadores): abre a partilha do sistema; escolhe-se o WhatsApp e o contacto, e a fotografia vai com o texto.
    if (navigator.clipboard) navigator.clipboard.writeText(text).catch(() => {});
    const file = await coverFile(c);
    try { await navigator.share(file ? { files: [file], text } : { text }); toast('Se o texto não aparecer no WhatsApp, cole: já está copiado.'); return; }
    catch (e) { if (e && e.name === 'AbortError') return; }
  }
  // Computador: o WhatsApp não aceita uma fotografia vinda de fora. Com link, é o próprio WhatsApp que mostra
  // a fotografia e o título como pré-visualização; sem link, segue só o texto.
  window.open(`https://wa.me/?text=${encodeURIComponent(text)}`, '_blank', 'noopener');
  toast(withLink && c.cover ? 'WhatsApp aberto. Escolha o contacto: a fotografia aparece na pré-visualização do link.' : 'WhatsApp aberto com os dados do carro.');
}
// Antes de enviar: escolher se a mensagem leva o link da página do carro.
function dialogShare(c, L) {
  coverFile(c); // começa já a buscar a fotografia, para a partilha abrir sem espera
  const seller = S.user.role === 'seller';
  const d = openDialog(`<h2>Enviar por WhatsApp</h2>
    <p class="lead">${esc(`${c.brand} ${c.model}`)} · ${fmtEuro(shownPrice(c))}${seller && c.myPrice ? ' (o seu preço)' : seller ? ' (preço sugerido)' : ''}</p>
    <pre class="msg">${esc(carMessage(c, L, false))}</pre>
    <p class="fine">Com link, quem recebe abre ${seller ? 'a sua página do carro, com o seu preço e o seu contacto' : 'a página do carro'}, com todas as fotografias. ${canShareFiles() ? '' : 'No computador, a fotografia só aparece na mensagem quando vai com link.'}</p>
    <div class="row share-row"><button type="button" class="btn" data-close>Cancelar</button>
      <button type="button" class="btn" data-send="">Enviar sem link</button>
      <button type="button" class="btn wa solid" data-send="1">${ic('whatsapp')}Enviar com link</button><button type="submit" hidden></button></div>`, async () => {});
  $$('[data-send]', d).forEach((b) => b.addEventListener('click', () => { d.close(); shareCar(c, L, !!b.dataset.send).catch((e) => toast(e.message, true)); }));
}
// O vendedor define o seu preço para um carro.
function dialogMyPrice(c, done) {
  openDialog(`<h2>O meu preço</h2><p class="lead">${esc(`${c.brand} ${c.model}`)}. O preço sugerido pelo stand é ${fmtEuro(c.price)}.</p>
    <label class="field"><span>O meu preço (€)</span><input class="input" name="price" inputmode="numeric" autocomplete="off" value="${esc(c.myPrice ?? '')}" placeholder="${c.price}" autofocus>
      <small>É o preço que aparece na sua página e nas mensagens que enviar. Deixe vazio para usar o sugerido.</small></label>
    ${dialogButtons('Guardar preço')}`,
  async (v) => { await api('PUT', `/api/cars/${c.id}/my-price`, { price: v.price }); toast(v.price ? 'O seu preço foi guardado.' : 'Voltou a usar o preço sugerido.'); done(); });
}
// Preço num cartão ou numa ficha: para o vendedor com preço próprio, o dele em destaque e o sugerido por baixo.
const priceTag = (c) => (c.myPrice ? `<strong>${fmtEuro(c.myPrice)}<small>sugerido ${fmtEuro(c.price)}</small></strong>` : `<strong>${fmtEuro(c.price)}</strong>`);

const carPills = (c, L) => `<span class="pill ${CAR_DOT[c.availability]}"><b>${esc(L.availability[c.availability])}</b></span>
  ${c.availability === 'entregue' ? '' : `<span class="pill plain">${esc(L.situations[c.situation])}</span>`}`;
function carDates(c) {
  const parts = [];
  if (c.arrivalDate && c.situation === 'transporte') parts.push(`Chega ${fmtDay(c.arrivalDate)}`);
  if (c.readyDate && c.situation !== 'pronto' && c.situation !== 'entregue') parts.push(`Entrega a partir de ${fmtDay(c.readyDate)}`);
  return parts.join(' · ');
}

// ---------------------------------------------------------------- lista
async function viewCars() {
  const page = shell('estoque', `${pageHead('Estoque', 'Cada viatura, no seu lugar.',
    can('cars.manage') ? `<button class="btn primary" id="add-car">${ic('plus')}Adicionar carro</button>`
      : S.user.role === 'seller' ? `<button class="btn" id="my-page">${ic('link')}A minha página</button>` : '')}
    <div class="skel pillbar wide"></div><div class="car-grid" id="cars">${'<div class="skel car-skel"></div>'.repeat(6)}</div>`);
  const add = $('#add-car', page);
  if (add) add.addEventListener('click', () => dialogCar());
  const L = await api('GET', '/api/cars');
  if (!$('#cars')) return; // o utilizador saiu do ecrã entretanto
  const mp = $('#my-page', page);
  if (mp && L.catalog) mp.addEventListener('click', () => {
    const url = `${location.origin}${L.catalog}`;
    const d = openDialog(`<h2>A minha página</h2><p class="lead">Mostra todos os carros disponíveis aos seus preços, com o seu nome e o seu contacto, sem a marca do stand. Envie esta ligação aos seus clientes.</p>
      <label class="field"><span>Ligação</span><input class="input" readonly value="${esc(url)}"></label>
      <div class="row"><button type="button" class="btn" data-close>Fechar</button><a class="btn" href="${esc(L.catalog)}" target="_blank" rel="noopener">Abrir</a>
        <button type="submit" class="btn primary">Copiar ligação</button></div>`,
      async () => { await navigator.clipboard.writeText(url); toast('Ligação copiada.'); });
    $('input', d).addEventListener('focus', (e) => e.target.select());
  });

  const count = (k) => (k === 'todos' ? L.cars.length : L.cars.filter((c) => c.availability === k).length);
  const filters = [['todos', 'Todos'], ['disponivel', 'Disponíveis'], ['financiamento', 'Em financiamento'], ['vendido', 'Vendidos'], ['entregue', 'Entregues']];
  $('.skel.pillbar', page).outerHTML = `
    <div class="toolbar">
      <label class="search">${ic('search')}<input class="input" type="search" id="car-q" placeholder="Procurar marca, modelo ou matrícula" value="${esc(carsSearch)}" autocomplete="off"></label>
      <div class="tabs" role="tablist" id="car-f"></div>
    </div>`;

  const draw = () => {
    $('#car-f').innerHTML = filters.map(([k, l]) =>
      `<button role="tab" data-f="${k}" class="${k === carsFilter ? 'on' : ''}" aria-selected="${k === carsFilter}">${l}<b>${count(k)}</b></button>`).join('');
    $$('#car-f button').forEach((b) => b.addEventListener('click', () => { carsFilter = b.dataset.f; draw(); }));
    const words = carsSearch.toLowerCase().split(/\s+/).filter(Boolean);
    const shown = L.cars.filter((c) => {
      if (carsFilter !== 'todos' && c.availability !== carsFilter) return false;
      const hay = `${c.brand} ${c.model} ${c.version || ''} ${c.plate || ''} ${(c.plate || '').replace(/-/g, '')} ${c.year || ''} ${c.color || ''}`.toLowerCase();
      return words.every((w) => hay.includes(w));
    });
    const el = $('#cars');
    if (!shown.length) {
      el.className = '';
      el.innerHTML = `<div class="card empty">${ic('estoque')}<h2>${L.cars.length ? 'Nenhum carro encontrado' : 'Estoque vazio'}</h2>
        <p>${L.cars.length ? 'Experimente outra procura ou outro filtro.' : can('cars.manage') ? 'Ainda não há carros. Adicione o primeiro.' : 'Ainda não há carros no estoque.'}</p></div>`;
      return;
    }
    el.className = 'car-grid';
    el.innerHTML = shown.map((c) => `
      <article class="card car ${c.availability === 'disponivel' ? '' : 'taken'}">
        <a class="car-link" href="#/estoque/${c.id}">
          <div class="car-img">${c.cover ? `<img src="${esc(c.cover)}" alt="" loading="lazy">` : ic('estoque')}
            ${carRibbon(c)}${c.photoCount > 1 ? `<span class="car-n">${ic('camera')}${c.photoCount}</span>` : ''}</div>
          <div class="car-body">
            <div class="car-top"><h3>${carTitle(c)}</h3>${priceTag(c)}</div>
            <p class="car-sub">${esc(carSub(c)) || '&nbsp;'}</p>
            ${c.color || c.plate ? `<p class="car-meta">${c.color ? `<span>${esc(c.color)}</span>` : ''}${c.plate ? `<span class="plate">${esc(c.plate)}</span>` : ''}</p>` : ''}
            <div class="car-pills">${carPills(c, L)}</div>
            ${c.lock ? `<p class="car-dates">${ic('vendedores')}Reservado por ${esc(c.lock.sellerName)}</p>` : carDates(c) ? `<p class="car-dates">${ic('calendar')}${esc(carDates(c))}</p>` : ''}
          </div></a>
        <div class="car-acts"><button type="button" class="btn sm wa" data-wa="${c.id}" aria-label="Enviar ${esc(c.brand)} ${esc(c.model)} por WhatsApp">${ic('whatsapp')}WhatsApp</button>
          ${S.user.role === 'seller' ? `<button type="button" class="btn sm" data-price="${c.id}">${ic('edit')}${c.myPrice ? 'O meu preço' : 'Definir preço'}</button>` : ''}
          <a class="btn sm" href="#/estoque/${c.id}">Ver${ic('right')}</a></div>
      </article>`).join('');
    $$('[data-wa]', el).forEach((b) => {
      const car = L.cars.find((c) => c.id === Number(b.dataset.wa));
      for (const ev of ['pointerenter', 'touchstart', 'focus']) b.addEventListener(ev, () => coverFile(car), { passive: true });
      b.addEventListener('click', () => dialogShare(car, L));
    });
    $$('[data-price]', el).forEach((b) => b.addEventListener('click', () => dialogMyPrice(L.cars.find((c) => c.id === Number(b.dataset.price)), viewCars)));
  };
  let t;
  $('#car-q').addEventListener('input', (e) => { carsSearch = e.target.value; clearTimeout(t); t = setTimeout(draw, 120); });
  draw();
}

// ---------------------------------------------------------------- ficha do carro
async function viewCar(id) {
  const page = shell('estoque', `<a class="back" href="#/estoque">${ic('left')}Estoque</a>
    <div class="car-page"><div class="skel tall"></div><div class="skel-list"><div class="skel"></div><div class="skel"></div><div class="skel"></div></div></div>`);
  let c, L;
  try { [c, L] = await Promise.all([api('GET', `/api/cars/${id}`), api('GET', '/api/cars')]); }
  catch (e) {
    if (!$('.car-page')) return;
    $('.car-page', page).outerHTML = `<div class="card empty">${ic('estoque')}<h2>Carro não encontrado</h2><p>${esc(e.message)}</p></div>`;
    return;
  }
  if (!$('.car-page')) return;
  const manage = can('cars.manage') && c.situationSet !== 'entregue';
  const row = (k, v) => (v === null || v === undefined || v === '' ? '' : `<dt>${k}</dt><dd>${v}</dd>`);
  $('.car-page', page).outerHTML = `
    <div class="car-page">
      <div class="car-left">
        <div class="card gallery">
          <div class="gal-main" id="gal-main">${c.photos.length ? c.photos.map((p, i) => `<img src="${esc(p.url)}" alt="Fotografia ${i + 1}" loading="${i ? 'lazy' : 'eager'}">`).join('')
            : `<div class="gal-empty">${ic('estoque')}<p>Sem fotografias</p></div>`}</div>
          ${c.photos.length > 1 ? `<div class="gal-thumbs" id="gal-thumbs">${c.photos.map((p, i) => `<button type="button" data-i="${i}" class="${i ? '' : 'on'}" aria-label="Fotografia ${i + 1}"><img src="${esc(p.thumb)}" alt=""></button>`).join('')}</div>` : ''}
          ${manage ? `<div class="gal-acts"><label class="btn sm">${ic('camera')}Adicionar outras fotografias<input type="file" accept="image/*" multiple id="car-files" hidden></label>
            ${c.photos.length ? `<button type="button" class="btn sm" id="car-manage">${ic('star')}Escolher a capa e gerir</button>` : ''}
            <small>${c.photos.length} de 20</small></div>` : ''}
        </div>
        ${manage ? `<div class="card box"><h2>Fotografias padrão</h2><p>As fotografias que cada carro deve ter. A da frente fica como capa; pode trocar a capa em "Escolher a capa e gerir".</p>
          <div class="slots">${c.photoSlots.map((sl) => { const p = c.photos.find((x) => x.slot === sl.key); return `<label class="slot ${p ? 'has' : ''}" title="${p ? 'Trocar' : 'Adicionar'}: ${esc(sl.label)}">
            ${p ? `<img src="${esc(p.thumb)}" alt="">` : ic('camera')}<span>${esc(sl.label)}</span>${p ? `<em>${ic('check')}</em>` : ''}
            <input type="file" accept="image/*" data-slot="${sl.key}" hidden></label>`; }).join('')}</div>
          <small class="slots-n">${c.photos.filter((p) => p.slot).length} de ${c.photoSlots.length} feitas. Toque numa para a tirar ou trocar.</small></div>` : ''}
        ${c.docs ? `<div class="card box"><h2>Documentos do carro <span class="pill plain only">${ic('lock')}Só o proprietário vê</span></h2><p>Compra, importação, matrícula e o que mais for do carro. PDF ou fotografia, até 15 MB.</p>
          <ul class="doclist">${c.docs.map((d) => `<li class="doc ${d.files.length ? 'ok' : ''}">
            <span class="doc-st">${ic(d.files.length ? 'check' : 'file')}</span>
            <div class="doc-main"><strong>${esc(d.label)}</strong>${d.files.length ? '' : '<small>Por juntar</small>'}
              ${d.files.map((f) => `<div class="doc-file"><button type="button" class="linkbtn" data-cdoc="${f.id}">${ic('file')}${esc(f.name)}</button><span>${fmtSize(f.size)}</span>
                <button type="button" class="doc-del" data-cdel="${f.id}" aria-label="Remover ${esc(f.name)}">${ic('trash')}</button></div>`).join('')}
              <div class="progress" hidden><i></i></div></div>
            ${d.files.length >= d.max ? '' : `<label class="btn sm">${ic('upload')}Adicionar<input type="file" accept="application/pdf,image/*" data-cup="${d.kind}" hidden></label>`}</li>`).join('')}</ul></div>` : ''}
        ${c.notes ? `<div class="card box"><h2>Observações</h2><p class="notes">${esc(c.notes)}</p></div>` : ''}
      </div>
      <div class="stack">
        <div class="card box car-head">
          <h1>${carTitle(c)}</h1>
          <p class="car-price">${fmtEuro(shownPrice(c))}</p>
          <p class="price-note">${S.user.role === 'seller' ? (c.myPrice ? `O seu preço. Sugerido pelo stand: ${fmtEuro(c.price)}.` : 'Preço sugerido pelo stand. Pode definir o seu.') : 'Preço sugerido. Cada vendedor pode definir o seu.'}</p>
          <div class="car-pills">${carPills(c, L)}</div>
          <div class="pacts">${manage ? `<button class="btn primary" id="car-edit">${ic('edit')}Editar carro</button>` : ''}
            ${S.user.role === 'seller' ? `<button class="btn" id="car-myprice">${ic('edit')}${c.myPrice ? 'Alterar o meu preço' : 'Definir o meu preço'}</button>` : ''}
            <button class="btn wa" id="car-wa">${ic('whatsapp')}Enviar por WhatsApp</button>
            ${c.share ? `<button class="btn" id="car-pub">${ic('link')}Copiar ligação pública</button>` : ''}</div>
          ${c.share ? `<p class="fine" style="margin:14px 0 0">${S.user.role === 'seller' ? 'A sua ligação mostra as fotografias, o seu preço e o seu contacto, sem a marca do stand.' : 'A ligação pública mostra as fotografias, o preço sugerido e o contacto do stand.'} Não mostra matrícula, chassis nem cliente. <a class="linkbtn" href="${esc(c.share)}" target="_blank" rel="noopener">Ver a página</a></p>` : ''}
        </div>
        <div class="card box"><h2>Datas</h2>
          <dl class="kv wide">${row('Previsão de chegada', c.arrivalDate ? fmtDay(c.arrivalDate) : '<i>Sem data</i>')}
            ${row('Disponível para entrega em', c.readyDate ? fmtDay(c.readyDate) : '<i>Sem data</i>')}</dl></div>
        <div class="card box"><h2>Dados</h2>
          <dl class="kv wide">${row('Ano', c.year)}${row('Combustível', FUEL[c.fuel])}${row('Caixa', GEARBOX[c.gearbox])}${row('Cor', esc(c.color))}${row('Matrícula', esc(c.plate))}
            ${row('Quilometragem', c.km !== null ? `${fmtNum(c.km)} km` : null)}${row('N.º de chassis', esc(c.vin))}</dl></div>
        <div class="card box"><h2>Venda</h2>${carSale(c, L)}</div>
        <div class="card box"><h2>Histórico</h2>
          <ul class="timeline">${c.history.map((h) => `<li><time>${fmtDateTime(h.createdAt)}</time><span>${esc(h.detail)}</span><small>${esc(h.userName || '')}</small></li>`).join('')}</ul></div>
      </div>
    </div>`;

  // galeria: as miniaturas levam à fotografia; ao deslizar, a miniatura certa fica marcada
  const main = $('#gal-main'), thumbs = $('#gal-thumbs');
  if (thumbs) {
    $$('button', thumbs).forEach((b) => b.addEventListener('click', () => main.scrollTo({ left: main.clientWidth * Number(b.dataset.i), behavior: 'smooth' })));
    main.addEventListener('scroll', () => {
      const i = Math.round(main.scrollLeft / main.clientWidth);
      $$('button', thumbs).forEach((b, n) => b.classList.toggle('on', n === i));
    }, { passive: true });
  }
  const lk = $('#car-link');
  if (lk) lk.addEventListener('click', () => window.startLinkCar(c));
  const wa = $('#car-wa'), shareable = { ...c, cover: c.photos[0] ? c.photos[0].thumb : null };
  const pub = $('#car-pub');
  if (pub) pub.addEventListener('click', async () => {
    try { await navigator.clipboard.writeText(`${location.origin}${c.share}`); toast('Ligação copiada.'); } catch { window.open(c.share, '_blank', 'noopener'); }
  });
  for (const ev of ['pointerenter', 'touchstart', 'focus']) wa.addEventListener(ev, () => coverFile(shareable), { passive: true });
  wa.addEventListener('click', () => dialogShare(shareable, L));
  const myp = $('#car-myprice');
  if (myp) myp.addEventListener('click', () => dialogMyPrice(c, () => viewCar(id)));
  // documentos do carro (só existem na resposta do proprietário)
  const cfiles = new Map((c.docs || []).flatMap((d) => d.files).map((f) => [String(f.id), f]));
  $$('[data-cdoc]', page).forEach((b) => b.addEventListener('click', () => openDoc(cfiles.get(b.dataset.cdoc), '/api/cardocs')));
  $$('[data-cdel]', page).forEach((b) => b.addEventListener('click', async () => {
    if (!b.dataset.sure) { b.dataset.sure = '1'; b.classList.add('sure'); b.innerHTML = 'Remover?'; return; }
    try { await api('DELETE', `/api/cardocs/${b.dataset.cdel}`); toast('Documento removido.'); viewCar(id); } catch (e) { toast(e.message, true); }
  }));
  $$('[data-cup]', page).forEach((inp) => inp.addEventListener('change', async () => {
    const file = inp.files[0]; inp.value = '';
    if (!file) return;
    const li = inp.closest('.doc'), bar = $('.progress', li), fill = $('i', bar);
    bar.hidden = false; li.classList.add('busy');
    try { await sendFile(`/api/cars/${c.id}/docs`, { kind: inp.dataset.cup }, '/api/cardocs', file, (f) => { fill.style.width = `${Math.round(f * 100)}%`; }); toast('Documento enviado.'); viewCar(id); }
    catch (e) { bar.hidden = true; li.classList.remove('busy'); toast(e.message, true); }
  }));
  // fotografias padrão: cada lugar recebe uma fotografia (enviar de novo troca-a)
  $$('[data-slot]', page).forEach((inp) => inp.addEventListener('change', async () => {
    const file = inp.files[0]; inp.value = '';
    if (!file) return;
    inp.closest('.slot').classList.add('busy');
    try { await apiRaw(`/api/cars/${c.id}/photos?slot=${inp.dataset.slot}`, await carPhotoBytes(file)); toast('Fotografia guardada.'); viewCar(id); }
    catch (e) { inp.closest('.slot').classList.remove('busy'); toast(e.message, true); }
  }));
  if (!manage) return;
  $('#car-edit').addEventListener('click', () => dialogCar(c));
  const mg = $('#car-manage');
  if (mg) mg.addEventListener('click', () => dialogPhotos(c));
  $('#car-files').addEventListener('change', async (e) => {
    const files = [...e.target.files].slice(0, 20 - c.photos.length); e.target.value = '';
    if (!files.length) return toast('Este carro já tem 20 fotografias.', true);
    let done = 0;
    for (const f of files) {
      toast(`A enviar fotografia ${done + 1} de ${files.length}…`);
      try { await apiRaw(`/api/cars/${c.id}/photos`, await carPhotoBytes(f)); done++; }
      catch (ex) { toast(ex.message, true); break; }
    }
    if (done) { toast(done === 1 ? 'Fotografia adicionada.' : `${done} fotografias adicionadas.`); viewCar(id); }
  });
}

// Bloco "Venda" da ficha: quem tem o carro reservado e o botão certo para cada caso.
function carSale(c, L) {
  if (c.lock) {
    const mine = c.lock.processId; // só vem preenchido para quem tem acesso ao cliente
    const key = S.user.role === 'owner' ? 'financiamentos' : 'processos';
    return `<p class="muted">${c.availability === 'vendido' ? 'Vendido' : 'Reservado'} por <b>${esc(c.lock.sellerName)}</b>${mine ? ` para ${esc(c.lock.clientName)}` : ''}.</p>
      ${mine ? `<a class="btn" style="margin-top:16px" href="#/${key}/${c.lock.processId}">${S.user.role === 'owner' ? 'Ver o processo' : 'Ver o meu processo'}${ic('right')}</a>` : ''}`;
  }
  if (c.availability === 'entregue') return '<p class="muted">Carro entregue ao comprador.</p>';
  return `<p class="muted">Sem cliente ligado. O carro está disponível para venda.</p>
    ${can('processes.link') ? `<button class="btn primary" style="margin-top:16px" id="car-link">${ic('link')}Ligar cliente a este carro</button>` : ''}`;
}

// Fotografia de carro: reduzida no próprio aparelho (lado maior até 1600 px) e acompanhada de uma miniatura para as listas.
// Formato enviado: 4 bytes com o tamanho da miniatura, a miniatura e a fotografia.
async function carPhotoBytes(file) {
  if (!file || !/^image\//.test(file.type)) throw new Error('Escolha ficheiros de imagem.');
  let img;
  try { img = await createImageBitmap(file, { imageOrientation: 'from-image' }); }
  catch { throw new Error('Não foi possível ler esta imagem. Experimente JPG ou PNG.'); }
  const shot = (max, cover, quality) => new Promise((ok, no) => {
    const c = document.createElement('canvas');
    let sx = 0, sy = 0, sw = img.width, sh = img.height;
    if (cover) { // miniatura 4:3, recortada ao centro
      const r = 4 / 3;
      if (sw / sh > r) { sw = sh * r; sx = (img.width - sw) / 2; } else { sh = sw / r; sy = (img.height - sh) / 2; }
      c.width = max; c.height = max / r;
    } else {
      const k = Math.min(1, max / Math.max(sw, sh));
      c.width = Math.round(sw * k); c.height = Math.round(sh * k);
    }
    c.getContext('2d').drawImage(img, sx, sy, sw, sh, 0, 0, c.width, c.height);
    c.toBlob((b) => (b ? ok(b) : no(new Error('Não foi possível preparar a imagem.'))), 'image/jpeg', quality);
  });
  const [thumb, full] = await Promise.all([shot(560, true, 0.8), shot(1600, false, 0.82)]);
  const head = new DataView(new ArrayBuffer(4)); head.setUint32(0, thumb.size);
  return new Blob([head, thumb, full]);
}

// Capa e fotografias. A janela fica sempre aberta: cada toque grava e a grelha atualiza-se ali mesmo.
// A ficha por trás só é redesenhada ao fechar.
function dialogPhotos(c) {
  let photos = c.photos, changed = false;
  const d = openDialog(`
    <h2>Capa e fotografias</h2><p class="lead">Toque numa fotografia para a tornar capa. A capa é a que aparece na lista do estoque e a que segue no WhatsApp.</p>
    <div class="photo-grid" id="photo-grid"></div>
    <div class="row"><button type="button" class="btn primary" data-close>Concluído</button><button type="submit" hidden></button></div>`, async () => {}, 'wide');
  const grid = $('#photo-grid', d);
  const run = async (fn, msg) => {
    grid.classList.add('busy');
    try {
      await fn();
      changed = true;
      photos = (await api('GET', `/api/cars/${c.id}`)).photos;
      toast(msg);
      if (photos.length) draw(); else d.close();
    } catch (e) { toast(e.message, true); }
    finally { grid.classList.remove('busy'); }
  };
  function draw() {
    grid.innerHTML = photos.map((p, i) => `<figure class="${i === 0 ? 'is-cover' : ''}">
      <button type="button" class="pick" data-cover="${p.id}" ${i === 0 ? 'disabled' : ''} aria-label="${i === 0 ? 'Esta é a capa' : 'Tornar capa'}"><img src="${esc(p.thumb)}" alt=""></button>
      <span class="cover-tag">${i === 0 ? 'Capa' : `${ic('star')}Tornar capa`}</span>
      <button type="button" class="btn sm danger" data-del="${p.id}" aria-label="Apagar fotografia">${ic('trash')}</button></figure>`).join('');
    $$('[data-cover]', grid).forEach((b) => b.addEventListener('click', () => {
      // Mostra logo o resultado (a escolhida passa para o início) e grava em seguida.
      const id = Number(b.dataset.cover);
      photos = [photos.find((x) => x.id === id), ...photos.filter((x) => x.id !== id)];
      draw();
      run(() => api('POST', `/api/cars/${c.id}/photos/${id}/cover`), 'Capa alterada.');
    }));
    $$('[data-del]', grid).forEach((b) => b.addEventListener('click', () => {
      if (b.dataset.sure) return run(() => api('DELETE', `/api/cars/${c.id}/photos/${b.dataset.del}`), 'Fotografia apagada.');
      b.dataset.sure = '1'; b.textContent = 'Apagar?'; // segundo toque confirma
    }));
  }
  draw();
  d.addEventListener('close', () => { if (changed) viewCar(c.id); });
}

// ---------------------------------------------------------------- cadastro e edição
function dialogCar(c) {
  const v = (k) => esc(c && c[k] !== null && c[k] !== undefined ? c[k] : '');
  const sit = c ? c.situationSet : 'transporte';
  openDialog(`
    <h2>${c ? 'Editar carro' : 'Adicionar carro'}</h2>
    <p class="lead">${c ? 'Altere os dados, as datas ou a situação.' : 'Os dados essenciais primeiro. As fotografias adicionam-se a seguir, na ficha do carro.'}</p>
    <div class="grid2">
      <label class="field"><span>Marca</span><input class="input" name="brand" required maxlength="40" value="${v('brand')}" placeholder="BMW"></label>
      <label class="field"><span>Modelo</span><input class="input" name="model" required maxlength="60" value="${v('model')}" placeholder="320d"></label>
      <label class="field span2"><span>Versão</span><input class="input" name="version" maxlength="80" value="${v('version')}" placeholder="Pack M"></label>
      <label class="field"><span>Preço sugerido (€)</span><input class="input" name="price" required inputmode="numeric" value="${v('price')}" placeholder="28900"></label>
      <label class="field"><span>Quilometragem</span><input class="input" name="km" inputmode="numeric" value="${v('km')}" placeholder="68000"></label>
      <label class="field"><span>Ano</span><input class="input" name="year" inputmode="numeric" maxlength="4" value="${v('year')}" placeholder="2021"></label>
      <label class="field"><span>Combustível</span><select class="input" name="fuel"><option value="">Escolher…</option>
        ${Object.entries(FUEL).map(([k, t]) => `<option value="${k}" ${c && c.fuel === k ? 'selected' : ''}>${t}</option>`).join('')}</select></label>
      <label class="field"><span>Caixa</span><select class="input" name="gearbox"><option value="">Escolher…</option>
        ${Object.entries(GEARBOX).map(([k, t]) => `<option value="${k}" ${c && c.gearbox === k ? 'selected' : ''}>${t}</option>`).join('')}</select></label>
      <label class="field"><span>Cor</span><input class="input" name="color" maxlength="40" value="${v('color')}"></label>
      <label class="field"><span>Matrícula</span><input class="input" name="plate" maxlength="12" value="${v('plate')}" placeholder="AA-00-AA" autocapitalize="characters"></label>
      <label class="field"><span>N.º de chassis</span><input class="input" name="vin" maxlength="17" value="${v('vin')}" autocapitalize="characters"></label>
      <label class="field"><span>Previsão de chegada</span><input class="input" type="date" name="arrivalDate" value="${v('arrivalDate')}"></label>
      <label class="field"><span>Disponível para entrega em</span><input class="input" type="date" name="readyDate" value="${v('readyDate')}">
        <small>A entrega só pode acontecer a partir desta data.</small></label>
      <label class="field span2"><span>Situação</span><select class="input" name="situation">
        <option value="transporte" ${sit === 'transporte' ? 'selected' : ''}>Em transporte</option>
        <option value="preparacao" ${sit === 'preparacao' ? 'selected' : ''}>Em preparação</option>
        <option value="pronto" ${sit === 'pronto' ? 'selected' : ''}>Pronto para entrega</option></select>
        <small>Passa sozinha a "Pronto para entrega" quando chega a data de entrega.</small></label>
      <label class="field span2"><span>Observações</span><textarea class="input area" name="notes" maxlength="2000" rows="3">${v('notes')}</textarea></label>
    </div>
    ${dialogButtons(c ? 'Guardar' : 'Adicionar carro')}`,
  async (f) => {
    if (c) { await api('PATCH', `/api/cars/${c.id}`, f); toast('Carro atualizado.'); viewCar(c.id); }
    else { const r = await api('POST', '/api/cars', f); toast('Carro adicionado. Junte agora as fotografias.'); location.hash = `#/estoque/${r.id}`; }
  }, 'wide');
}

VIEWS.estoque = (rest) => (rest[0] ? viewCar(rest[0]) : viewCars());
