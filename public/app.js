'use strict';
// BRM Automóveis — interface. Módulo 1: início de sessão, utilizadores, permissões, perfil e definições.

const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
// Etiqueta do perfil. O super admin chega como proprietário com a marca superAdmin (só ele a recebe).
const roleLabel = (u) => (u.superAdmin && S.roles.superadmin) || S.roles[u.role];
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const ic = (name) => `<svg class="ic" aria-hidden="true"><use href="#i-${name}"/></svg>`;
const initials = (n) => String(n || '?').trim().split(/\s+/).map((p) => p[0]).slice(0, 2).join('').toUpperCase();
// Círculo de identificação: a fotografia do utilizador ou, sem ela, as iniciais do nome.
const avatar = (u, cls = '') => `<span class="avatar ${cls}">${u.photo ? `<img src="${esc(u.photo)}" alt="">` : esc(initials(u.name))}</span>`;
const app = $('#app');
let S = null; // estado vindo do servidor: { standName, setupNeeded, user, permissions, roles }

// ---------------------------------------------------------------- servidor
// Barra fina no topo enquanto há pedidos a decorrer: o app nunca parece parado.
let busy = 0;
function track(promise) {
  const bar = $('#bar');
  if (++busy === 1 && bar) bar.className = 'on';
  return promise.finally(() => { if (--busy === 0 && bar) { bar.className = 'done'; setTimeout(() => { if (!busy) bar.className = ''; }, 350); } });
}

async function request(method, path, body) {
  const res = await fetch(path, {
    method,
    headers: method === 'GET' ? {} : { 'Content-Type': 'application/json', 'X-Requested-With': 'stand-app' },
    body: method === 'GET' ? undefined : JSON.stringify(body === undefined ? {} : body),
    credentials: 'same-origin',
  }).catch(() => { throw new Error('Sem ligação. Tente de novo.'); });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(data.error || 'Algo correu mal. Tente de novo.');
    err.code = data.code; err.status = res.status;
    // Sessão perdida ou palavra-passe provisória a meio da utilização: volta ao ecrã certo.
    if ((err.code === 'no_session' || err.code === 'must_change_password') && S && S.user) { cache.clear(); boot(); }
    throw err;
  }
  return data;
}

// Memória das leituras. Uma página já visitada (ou pré-carregada) abre de imediato com o que está guardado;
// em segundo plano pede-se a versão atual e, se mudou, o ecrã é redesenhado sem animação.
const cache = new Map();    // endereço → { data, text, at }
const pending = new Map();  // endereço → pedido em curso (para não pedir duas vezes o mesmo)
const FRESH = 15000;        // durante 15 s não se volta a perguntar ao servidor
const KEEP = 10 * 60000;    // ao fim de 10 minutos o que está guardado já não é mostrado

function fetchFresh(path, quiet = false) {
  if (pending.has(path)) return pending.get(path);
  const p = request('GET', path).then((data) => { cache.set(path, { data, text: JSON.stringify(data), at: Date.now() }); return data; })
    .finally(() => pending.delete(path));
  pending.set(path, p);
  return quiet ? p : track(p);
}
function cachedGet(path) {
  const hit = cache.get(path), age = hit ? Date.now() - hit.at : Infinity;
  if (!hit || age > KEEP) return fetchFresh(path);
  if (age > FRESH) {
    const shown = location.hash;
    fetchFresh(path, true).then((data) => {
      // Só redesenha se houve mesmo mudança, se a pessoa continua na mesma página e se não está a meio de escrever ou de um diálogo.
      if (JSON.stringify(data) === hit.text || location.hash !== shown || $('dialog[open]')) return;
      const el = document.activeElement;
      if (el && /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName)) return;
      quietRender();
    }).catch(() => {});
  }
  return Promise.resolve(hit.data);
}
/** Pede em segundo plano o que a pessoa vai provavelmente abrir a seguir. */
function prefetch(paths) {
  for (const p of paths) { const hit = cache.get(p); if (!hit || Date.now() - hit.at > FRESH) fetchFresh(p, true).catch(() => {}); }
}

async function api(method, path, body) {
  if (method === 'GET') return path === '/api/state' ? track(request('GET', path)) : cachedGet(path);
  const data = await track(request(method, path, body));
  cache.clear(); // qualquer alteração pode mudar listas e fichas: o que estava guardado deixa de valer
  return data;
}
// Envio de um ficheiro em bytes (fotografias e documentos).
async function apiRaw(path, bytes) {
  const res = await track(fetch(path, { method: 'POST', headers: { 'Content-Type': 'application/octet-stream', 'X-Requested-With': 'stand-app' }, body: bytes, credentials: 'same-origin' }))
    .catch(() => { throw new Error('Sem ligação. Tente de novo.'); });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Algo correu mal. Tente de novo.');
  cache.clear();
  return data;
}
const can = (key) => !!(S.permissions && S.permissions[key] && S.permissions[key] !== 'nao');

let toastTimer;
function toast(msg, bad = false) {
  const t = $('#toast');
  t.textContent = msg; t.className = `show${bad ? ' bad' : ''}`;
  clearTimeout(toastTimer); toastTimer = setTimeout(() => { t.className = ''; }, 3200);
}

const fmtDateTime = (iso) => {
  if (!iso) return null;
  const d = new Date(iso);
  return d.toLocaleDateString('pt-PT', { day: '2-digit', month: '2-digit', year: 'numeric' }) + ' ' +
    d.toLocaleTimeString('pt-PT', { hour: '2-digit', minute: '2-digit' });
};

// Milhares separados por espaço fino, à portuguesa: 28 900 € · 9 900 €
const fmtNum = (n) => String(Math.round(Number(n))).replace(/\B(?=(\d{3})+(?!\d))/g, '\u202f');
const fmtEuro = (n) => `${fmtNum(n)}\u00a0€`;
// Datas vindas do servidor como AAAA-MM-DD: 22/11 (ou 22/11/2027 quando o ano não é o atual).
const fmtDay = (iso) => {
  if (!iso) return '';
  const [y, m, d] = iso.split('-');
  return `${d}/${m}${Number(y) === new Date().getFullYear() ? '' : `/${y}`}`;
};
// Ecrãs de cada módulo: cada ficheiro (estoque.js, …) regista aqui os seus, pela chave da página.
window.VIEWS = window.VIEWS || {};

function randomPassword() {
  const chars = 'abcdefghjkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const buf = crypto.getRandomValues(new Uint32Array(12));
  return [...buf].map((n) => chars[n % chars.length]).join('');
}

// Fotografia de identificação: recortada ao quadrado e reduzida no próprio aparelho antes de ser enviada,
// para funcionar bem com rede móvel fraca e não ocupar espaço.
const PHOTO_SIZE = 320;
async function photoDataUrl(file) {
  if (!file || !/^image\//.test(file.type)) throw new Error('Escolha um ficheiro de imagem.');
  let img;
  try {
    img = 'createImageBitmap' in window
      ? await createImageBitmap(file, { imageOrientation: 'from-image' })
      : await new Promise((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = no; i.src = URL.createObjectURL(file); });
  } catch { throw new Error('Não foi possível ler esta imagem. Experimente JPG ou PNG.'); }
  const side = Math.min(img.width, img.height);
  const c = document.createElement('canvas'); c.width = c.height = PHOTO_SIZE;
  const g = c.getContext('2d');
  g.fillStyle = '#111'; g.fillRect(0, 0, PHOTO_SIZE, PHOTO_SIZE);
  g.drawImage(img, (img.width - side) / 2, (img.height - side) / 2, side, side, 0, 0, PHOTO_SIZE, PHOTO_SIZE);
  return c.toDataURL('image/jpeg', 0.86);
}
// Bloco "fotografia + botões". `base` é o endereço da API (/api/me ou /api/users/ID); `done` corre depois de cada alteração.
const photoBlock = (u) => `<div class="photo-edit">${avatar(u, 'xl')}
  <div><div class="photo-btns"><label class="btn sm">${ic('camera')}${u.photo ? 'Trocar fotografia' : 'Adicionar fotografia'}<input type="file" accept="image/*" data-photo hidden></label>
    ${u.photo ? '<button type="button" class="btn sm" data-photo-del>Remover</button>' : ''}</div>
    <small>No telemóvel pode tirar a fotografia na hora. Fica recortada em círculo.</small></div></div>`;
function wirePhoto(root, base, done) {
  const input = $('[data-photo]', root), del = $('[data-photo-del]', root);
  input.addEventListener('change', async () => {
    const file = input.files[0]; input.value = '';
    if (!file) return;
    try { await api('PUT', `${base}/photo`, { image: await photoDataUrl(file) }); toast('Fotografia guardada.'); await done(); }
    catch (e) { toast(e.message, true); }
  });
  if (del) del.addEventListener('click', async () => {
    try { await api('DELETE', `${base}/photo`); toast('Fotografia removida.'); await done(); }
    catch (e) { toast(e.message, true); }
  });
}

// Campo de palavra-passe com botão de mostrar/esconder.
const pwField = (name, label, { hint = '', auto = 'current-password' } = {}) => `
  <label class="field"><span>${label}</span>
    <div class="pw"><input class="input" type="password" name="${name}" autocomplete="${auto}" required minlength="8">
      <button type="button" data-toggle-pw aria-label="Mostrar palavra-passe">${ic('eye')}</button></div>
    ${hint ? `<small>${hint}</small>` : ''}</label>`;

function wireForm(form, onSubmit) {
  $$('[data-toggle-pw]', form).forEach((b) => b.addEventListener('click', () => {
    const i = b.previousElementSibling; i.type = i.type === 'password' ? 'text' : 'password';
  }));
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const err = $('.err', form), btn = $('button[type=submit]', form);
    if (err) err.classList.remove('show');
    btn.disabled = true;
    const data = Object.fromEntries(new FormData(form));
    if (e.submitter && e.submitter.name) data[e.submitter.name] = e.submitter.value; // qual dos botões foi usado
    try { await onSubmit(data); }
    catch (ex) { if (ex.keepOpen) return; if (err) { err.textContent = ex.message; err.classList.add('show'); } else toast(ex.message, true); }
    finally { btn.disabled = false; }
  });
}

// ---------------------------------------------------------------- ecrãs de entrada
function viewLogin() {
  app.innerHTML = `
    <main class="auth"><form class="glass auth-card" novalidate>
      <span class="logo" role="img" aria-label="BRM Automóveis"></span>
      <h1>Iniciar sessão</h1><p class="sub">Cada viatura, no seu lugar.</p>
      <div class="err" role="alert"></div>
      <label class="field"><span>E-mail</span><input class="input" type="email" name="email" autocomplete="username" required autofocus></label>
      ${pwField('password', 'Palavra-passe')}
      <button class="btn primary block" type="submit">Entrar</button>
      <p class="foot">Esqueceu-se da palavra-passe? Peça ao proprietário para a repor.</p>
    </form></main>`;
  wireForm($('form', app), async (v) => { await api('POST', '/api/login', v); location.hash = ''; await boot(); });
}

// Registo do proprietário, em /registo (endereço próprio, sem ligação a partir do início de sessão).
// A página só abre enquanto houver um código por usar; o código serve uma única vez.
const onRegisterPage = () => location.pathname.replace(/\/+$/, '') === '/registo';
async function viewRegister() {
  let open = false;
  try { open = (await api('GET', '/api/register-owner')).open; } catch { /* trata-se como fechado */ }
  if (!open) {
    app.innerHTML = `<main class="auth"><div class="glass auth-card">
      <span class="logo" role="img" aria-label="BRM Automóveis"></span>
      <h1>Registo indisponível</h1>
      <p class="sub">Esta página só abre com um código de registo válido, e cada código serve uma única vez. Se precisa de acesso, peça um código novo.</p>
      <p class="foot"><a href="/">Ir para o início de sessão</a></p>
    </div></main>`;
    return;
  }
  app.innerHTML = `
    <main class="auth"><form class="glass auth-card" novalidate>
      <span class="logo" role="img" aria-label="BRM Automóveis"></span>
      <h1>Criar conta de proprietário</h1><p class="sub">Use o código que recebeu. Cada código serve para uma única conta.</p>
      <div class="err" role="alert"></div>
      <label class="field"><span>Código de registo</span><input class="input" name="code" autocomplete="off" autocapitalize="characters" spellcheck="false" placeholder="XXXX-XXXX-XXXX" required autofocus></label>
      <label class="field"><span>Nome</span><input class="input" name="name" autocomplete="name" required></label>
      <label class="field"><span>E-mail</span><input class="input" type="email" name="email" autocomplete="username" required></label>
      ${pwField('password', 'Palavra-passe', { hint: 'Pelo menos 8 caracteres.', auto: 'new-password' })}
      <button class="btn primary block" type="submit">Criar conta e entrar</button>
      <p class="foot"><a href="/">Já tenho conta</a></p>
    </form></main>`;
  wireForm($('form', app), async (v) => { await api('POST', '/api/register-owner', v); location.replace('/'); });
}

function viewSetup() {
  if (S.setupMode === 'blocked') {
    app.innerHTML = `<main class="auth"><div class="glass auth-card">
      <span class="logo" role="img" aria-label="BRM Automóveis"></span>
      <h1>Configuração bloqueada</h1>
      <p class="sub">Por segurança, a primeira conta só pode ser criada com um código de instalação. Defina SETUP_TOKEN no servidor e volte a abrir esta página.</p>
    </div></main>`;
    return;
  }
  app.innerHTML = `
    <main class="auth"><form class="glass auth-card" novalidate>
      <span class="logo" role="img" aria-label="BRM Automóveis"></span>
      <h1>Configuração inicial</h1><p class="sub">Crie a conta do proprietário. Só se faz uma vez.</p>
      <div class="err" role="alert"></div>
      ${S.setupMode === 'token' ? '<label class="field"><span>Código de instalação</span><input class="input" name="setupToken" autocomplete="off" required><small>Definido por quem instalou o app no servidor.</small></label>' : ''}
      <label class="field"><span>Nome</span><input class="input" name="name" autocomplete="name" required autofocus></label>
      <label class="field"><span>E-mail</span><input class="input" type="email" name="email" autocomplete="username" required></label>
      ${pwField('password', 'Palavra-passe', { hint: 'Pelo menos 8 caracteres.', auto: 'new-password' })}
      <button class="btn primary block" type="submit">Criar conta e entrar</button>
    </form></main>`;
  wireForm($('form', app), async (v) => { await api('POST', '/api/setup', v); await boot(); });
}

function viewMustChange() {
  app.innerHTML = `
    <main class="auth"><form class="glass auth-card" novalidate>
      <span class="logo" role="img" aria-label="BRM Automóveis"></span>
      <h1>Defina a sua palavra-passe</h1><p class="sub">A palavra-passe que recebeu é provisória. Escolha uma só sua para continuar.</p>
      <div class="err" role="alert"></div>
      ${pwField('current', 'Palavra-passe provisória')}
      ${pwField('password', 'Nova palavra-passe', { hint: 'Pelo menos 8 caracteres.', auto: 'new-password' })}
      <button class="btn primary block" type="submit">Guardar e continuar</button>
      <p class="foot"><button type="button" class="linkbtn" id="out">Terminar sessão</button></p>
    </form></main>`;
  wireForm($('form', app), async (v) => { await api('POST', '/api/me/password', v); toast('Palavra-passe definida.'); await boot(); });
  $('#out').addEventListener('click', logout);
}

async function logout() { await api('POST', '/api/logout').catch(() => {}); cache.clear(); shellSeen = false; location.hash = ''; await boot(); }

// ---------------------------------------------------------------- estrutura e navegação
const PAGES = {
  painel: { label: 'Painel', icon: 'painel' },
  estoque: { label: 'Estoque', icon: 'estoque' },
  financiamentos: { label: 'Financiamentos', icon: 'financiamentos' },
  clientes: { label: 'Clientes', icon: 'clientes' },
  processos: { label: 'Processos', icon: 'processos' },
  vendedores: { label: 'Vendedores', icon: 'vendedores', permission: 'users.manage' },
  definicoes: { label: 'Definições', icon: 'definicoes', permission: 'users.manage' },
  conta: { label: 'Conta', icon: 'conta' },
  mais: { label: 'Mais', icon: 'mais' },
};
const NAV = {
  owner: { side: ['painel', 'estoque', 'financiamentos', 'clientes', 'vendedores', 'definicoes'], tabs: ['painel', 'estoque', 'financiamentos', 'clientes', 'mais'], home: 'painel' },
  seller: { side: ['estoque', 'clientes', 'processos', 'painel'], tabs: ['estoque', 'clientes', 'processos', 'painel', 'conta'], home: 'estoque' },
};

// O menu é redesenhado a cada página; guardar onde estava o indicador permite que ele deslize até ao novo sítio.
const indPos = {};
let shellSeen = false;
function placeIndicator(nav, id, animate = true) {
  const ind = $('.ind', nav), on = $('a.on', nav);
  if (!ind || !nav.offsetWidth) return; // menu escondido neste tamanho de ecrã
  const put = (p) => { ind.style.transform = `translateX(${p.x}px)`; ind.style.width = `${p.w}px`; };
  if (!on) { ind.classList.remove('show'); return; }
  const to = { x: on.offsetLeft, w: on.offsetWidth };
  const from = animate && indPos[id];
  if (from) { ind.style.transition = 'none'; put(from); ind.classList.add('show'); void ind.offsetWidth; ind.style.transition = ''; }
  put(to); ind.classList.add('show');
  indPos[id] = to;
}
const placeIndicators = (animate) => { for (const [sel, id] of [['.navpill', 'top'], ['.tabbar', 'tabs']]) { const n = $(sel); if (n) placeIndicator(n, id, animate); } };
window.addEventListener('resize', () => placeIndicators(false));
if (document.fonts && document.fonts.ready) document.fonts.ready.then(() => placeIndicators(false));

// Brilho dos cartões a seguir o ponteiro.
let glow = null;
document.addEventListener('pointermove', (e) => {
  if (e.pointerType === 'touch') return;
  const first = !glow; glow = e;
  if (first) requestAnimationFrame(() => {
    const ev = glow; glow = null;
    const c = ev.target.closest && ev.target.closest('.card');
    if (!c) return;
    const r = c.getBoundingClientRect();
    c.style.setProperty('--mx', `${ev.clientX - r.left}px`); c.style.setProperty('--my', `${ev.clientY - r.top}px`);
  });
}, { passive: true });

// O que cada página pede ao servidor. Serve para pré-carregar: tudo o que o menu mostra logo a seguir a entrar,
// e cada página quando o ponteiro (ou o dedo) chega ao botão dela.
const PAGE_DATA = {
  painel: () => [`/api/dashboard?periodo=${typeof dashPeriod === 'string' ? dashPeriod : 'mes'}`],
  estoque: () => ['/api/cars'],
  clientes: () => ['/api/clients'],
  processos: () => ['/api/processes'],
  financiamentos: () => ['/api/processes'],
  vendedores: () => ['/api/users', '/api/permissions', '/api/audit', '/api/audit?tipo=acessos'],
  definicoes: () => ['/api/settings'],
};
function dataFor(hash) {
  const [key, id] = String(hash).replace(/^.*#\/?/, '').split('/');
  if (id && /^\d+$/.test(id)) {
    if (key === 'estoque') return [`/api/cars/${id}`, '/api/cars'];
    if (key === 'clientes') return [`/api/clients/${id}`];
    if (key === 'processos' || key === 'financiamentos') return [`/api/processes/${id}`];
  }
  const page = PAGES[key];
  if (!PAGE_DATA[key] || (page && page.permission && !can(page.permission))) return [];
  return PAGE_DATA[key]();
}
function prefetchAll() {
  if (!S || !S.user || S.user.mustChangePassword) return;
  const nav = NAV[S.user.role];
  prefetch([...new Set([...nav.side, ...nav.tabs].flatMap((k) => dataFor(`#/${k}`)))]);
}
// Ao aproximar o ponteiro ou tocar numa ligação, os dados dessa página começam logo a ser pedidos.
for (const ev of ['pointerenter', 'touchstart', 'focusin']) {
  document.addEventListener(ev, (e) => {
    const a = e.target.closest && e.target.closest('a[href^="#/"]');
    if (a && S && S.user) prefetch(dataFor(a.getAttribute('href')));
  }, { capture: true, passive: true });
}
// Ao voltar ao separador depois de um tempo fora, atualiza em segundo plano.
document.addEventListener('visibilitychange', () => { if (!document.hidden) prefetchAll(); });

// Redesenha a página atual sem animações nem salto de posição (usado quando chegam dados mais recentes).
let quiet = false;
function quietRender() {
  const y = window.scrollY;
  quiet = true; document.documentElement.classList.add('quiet');
  Promise.resolve(render()).finally(() => {
    window.scrollTo(0, y); quiet = false;
    setTimeout(() => document.documentElement.classList.remove('quiet'), 60);
  });
}

let openAddUser = false; // pedido pela doca: abrir "Adicionar utilizador" ao chegar a Vendedores

function shell(pageKey, body) {
  const nav = NAV[S.user.role];
  // No telemóvel, as páginas que não cabem na barra ficam dentro de "Mais".
  const tabOn = nav.tabs.includes(pageKey) ? pageKey : (nav.tabs.includes('mais') ? 'mais' : null);
  const link = (k, on) => `<a href="#/${k}" class="${on ? 'on' : ''}" ${on ? 'aria-current="page"' : ''}>${ic(PAGES[k].icon)}<span>${PAGES[k].label}</span></a>`;
  const dock = (k, tip) => `<a href="#/${k}" class="${k === pageKey ? 'on' : ''}" data-tip="${tip}" aria-label="${tip}">${ic(PAGES[k].icon)}</a>`;
  app.innerHTML = `
    <div class="shell ${shellSeen ? 'seen' : ''}">
      <header class="top">
        <a class="brand" href="#/${nav.home}"><span class="logo" role="img" aria-label="${esc(S.standName)}"></span></a>
        <nav class="glass navpill" aria-label="Menu"><span class="ind"></span>${nav.side.map((k) => link(k, k === pageKey)).join('')}</nav>
        <a class="who" href="#/conta" aria-label="A minha conta">${avatar(S.user)}<span>${esc(S.user.name)}<small>${esc(roleLabel(S.user))}</small></span></a>
      </header>
      <aside class="glass dock" aria-label="Atalhos">
        ${can('users.manage') ? `<button type="button" id="dock-add" data-tip="Adicionar utilizador" aria-label="Adicionar utilizador">${ic('plus')}</button>` : ''}
        ${dock('conta', 'A minha conta')}
        ${can('settings.manage') ? dock('definicoes', 'Definições') : ''}
        <hr><button type="button" id="dock-out" data-tip="Terminar sessão" aria-label="Terminar sessão">${ic('out')}</button>
      </aside>
      <main class="page" id="page">${body}</main>
    </div>
    <nav class="glass tabbar" aria-label="Menu"><span class="ind"></span>${nav.tabs.map((k) => link(k, k === tabOn)).join('')}</nav>`;
  shellSeen = true;
  placeIndicators(!quiet);
  $('#dock-out').addEventListener('click', logout);
  const add = $('#dock-add');
  if (add) add.addEventListener('click', () => {
    if (pageKey === 'vendedores') return dialogUser();
    openAddUser = true; location.hash = '#/vendedores';
  });
  if (!quiet) window.scrollTo(0, 0);
  return $('#page');
}

// Blocos a cintilar enquanto os dados chegam do servidor.
const skeleton = (n, cls = '') => `<div class="skel-list ${cls}">${'<div class="skel"></div>'.repeat(n)}</div>`;

const pageHead = (title, sub, action = '') => `<div class="page-head"><div><h1>${title}</h1><p>${sub}</p></div>${action}</div>`;

function viewPlaceholder(key) {
  shell(key, `${pageHead(PAGES[key].label, 'Módulo ainda por construir.')}
    <div class="card empty">${ic('tools')}<h2>Em construção</h2>
    <p>Este ecrã ainda não está disponível.</p></div>`);
}
function viewForbidden(key) {
  shell(key, `${pageHead(PAGES[key].label, '')}
    <div class="card empty">${ic('lock')}<h2>Sem acesso</h2><p>O seu perfil não tem permissão para abrir este ecrã.</p></div>`);
}

// ---------------------------------------------------------------- utilizadores e permissões
let usersTab = 'users';

async function viewUsers() {
  const page = shell('vendedores', `${pageHead('Vendedores', 'Quem entra no app e o que pode fazer.',
    `${S.user.superAdmin ? '<button class="btn" id="code">Código de proprietário</button>' : ''}<button class="btn primary" id="add">${ic('plus')}Adicionar utilizador</button>`)}
    <div class="tabs" role="tablist"><div class="skel pillbar"></div></div><div id="tab">${skeleton(4)}</div>`);
  $('#add', page).addEventListener('click', () => dialogUser());
  if ($('#code', page)) $('#code', page).addEventListener('click', dialogOwnerCode);
  if (openAddUser) { openAddUser = false; dialogUser(); }
  const [users, perms, log, access] = await Promise.all([api('GET', '/api/users'), api('GET', '/api/permissions'),
    api('GET', '/api/audit'), api('GET', '/api/audit?tipo=acessos')]);
  if (!$('#tab')) return; // o utilizador saiu do ecrã entretanto

  const tabs = [['users', 'Utilizadores', users.length], ['perms', 'Permissões', null], ['log', 'Alterações', null], ['access', 'Acessos', null]];
  const draw = () => {
    $('.tabs', page).innerHTML = tabs.map(([k, l, n]) =>
      `<button role="tab" data-tab="${k}" class="${k === usersTab ? 'on' : ''}" aria-selected="${k === usersTab}">${l}${n === null ? '' : `<b>${n}</b>`}</button>`).join('');
    $$('.tabs button', page).forEach((b) => b.addEventListener('click', () => { usersTab = b.dataset.tab; draw(); }));
    const el = $('#tab', page);
    if (usersTab === 'users') drawUsers(el, users);
    else if (usersTab === 'perms') drawPermissions(el, perms);
    else drawLog(el, usersTab === 'access' ? access : log);
  };
  draw();
}

function drawUsers(el, users) {
  el.innerHTML = `<div class="users">${users.map((u) => {
    const me = u.id === S.user.id;
    const state = !u.active ? '<span class="pill mute">Desativado</span>'
      : u.mustChangePassword ? '<span class="pill warn"><b>Palavra-passe provisória</b></span>'
      : '<span class="pill ok"><b>Ativo</b></span>';
    return `<article class="card user ${u.active ? '' : 'off'}">
      <div class="id">${avatar(u)}
        <div style="min-width:0"><strong>${esc(u.name)}${me ? '<span class="you">você</span>' : ''}</strong><small>${esc(u.email)}${u.phone ? ` · ${esc(u.phone)}` : ''}</small></div></div>
      <div class="tags"><span class="pill ${u.role === 'owner' ? 'red' : 'plain'}"><b>${esc(roleLabel(u))}</b></span></div>
      <div class="tags">${state}</div>
      <div class="last">${u.lastLoginAt ? `${fmtDateTime(u.lastLoginAt)}<span>último acesso</span>` : 'Ainda não entrou'}</div>
      <div class="acts">
        <button class="btn sm" data-edit="${u.id}">Editar</button>
        ${me ? '' : `<button class="btn sm" data-reset="${u.id}">Repor palavra-passe</button>
        <button class="btn sm ${u.active ? 'danger' : ''}" data-toggle="${u.id}">${u.active ? 'Desativar' : 'Reativar'}</button>`}
      </div></article>`;
  }).join('')}</div>`;
  const find = (id) => users.find((u) => u.id === Number(id));
  $$('[data-edit]', el).forEach((b) => b.addEventListener('click', () => dialogUser(find(b.dataset.edit))));
  $$('[data-reset]', el).forEach((b) => b.addEventListener('click', () => dialogReset(find(b.dataset.reset))));
  $$('[data-toggle]', el).forEach((b) => b.addEventListener('click', () => dialogToggle(find(b.dataset.toggle))));
}

function drawPermissions(el, { roles, permissions }) {
  const cell = (s) => ({
    total: `<span class="sc total">${ic('check')}Sim</span>`,
    proprios: `<span class="sc proprios">${ic('check')}Só os seus</span>`,
    nao: `<span class="sc nao">${ic('x')}Não</span>`,
  }[s]);
  let group = null;
  const rows = permissions.map((p) => {
    const head = p.group !== group ? `<tr class="grp"><td colspan="3">${esc(group = p.group)}</td></tr>` : '';
    return `${head}<tr><td>${esc(p.label)}${p.note ? `<small>${esc(p.note)}</small>` : ''}</td>
      <td class="c" data-role="${esc(roles.owner)}">${cell(p.owner)}</td><td class="c" data-role="${esc(roles.seller)}">${cell(p.seller)}</td></tr>`;
  }).join('');
  el.innerHTML = `<div class="card"><table class="matrix">
    <thead><tr><th>O que pode fazer</th><th class="c">${esc(roles.owner)}</th><th class="c">${esc(roles.seller)}</th></tr></thead>
    <tbody>${rows}</tbody></table></div>
    <p class="note">"Só os seus" inclui os clientes que o proprietário liberar a esse vendedor.</p>`;
}

function drawLog(el, log) {
  el.innerHTML = log.length
    ? `<ul class="card log">${log.map((e) => `<li><time>${fmtDateTime(e.createdAt)}</time><b>${esc(e.userName || 'Sem sessão')}</b><span>${esc(e.detail || e.action)}</span></li>`).join('')}</ul>`
    : `<div class="card empty"><p>Ainda não há atividade registada.</p></div>`;
}

// ---------------------------------------------------------------- diálogos
// Só o super admin vê isto: gera um código de registo de proprietário (uma vez, 7 dias).
async function dialogOwnerCode() {
  const list = await api('GET', '/api/owner-codes').catch(() => []);
  const valid = list.filter((c) => c.valid);
  const d = openDialog(`
    <h2>Código de proprietário</h2>
    <p class="lead">Envie o endereço e o código ao novo proprietário. A página de registo só abre enquanto houver um código por usar; cada código serve uma vez e vale 7 dias. Vendedores e outros proprietários são criados pelo proprietário, dentro do app.</p>
    <label class="field"><span>Endereço de registo</span><input class="input" readonly value="${esc(location.origin)}/registo"></label>
    <div id="oc-out"></div>
    ${valid.length ? `<p class="lead">${valid.length} código${valid.length === 1 ? '' : 's'} por usar, o último válido até ${esc(fmtDateTime(valid[0].expiresAt))}. <button type="button" class="linkbtn" id="oc-revoke">Anular os códigos por usar</button></p>` : ''}
    ${dialogButtons('Gerar código')}`, async (v, dlg) => {
    const c = await api('POST', '/api/owner-codes');
    $('#oc-out', dlg).innerHTML = `<label class="field"><span>Código (só aparece agora)</span><input class="input" readonly value="${esc(c.code)}"><small>Válido até ${esc(fmtDateTime(c.expiresAt))}.</small></label>`;
    if (navigator.clipboard) navigator.clipboard.writeText(`${location.origin}/registo\nCódigo: ${c.code}`).then(() => toast('Endereço e código copiados.'), () => {});
    $('button[type=submit]', dlg).textContent = 'Gerar outro';
    throw Object.assign(new Error(''), { keepOpen: true }); // fica aberto para copiar o código
  });
  const rv = $('#oc-revoke', d);
  if (rv) rv.addEventListener('click', async () => { for (const c of valid) await api('DELETE', `/api/owner-codes/${c.id}`); toast('Códigos anulados.'); d.close(); });
}

function openDialog(html, onSubmit, cls = '') {
  const d = document.createElement('dialog');
  d.className = cls;
  d.innerHTML = `<form novalidate>${html}</form>`;
  document.body.append(d);
  d.addEventListener('close', () => d.remove());
  $$('[data-close]', d).forEach((b) => b.addEventListener('click', () => d.close()));
  wireForm($('form', d), async (v) => { await onSubmit(v, d); d.close(); });
  d.showModal();
  return d;
}
const dialogButtons = (label, cls = 'primary') => `<div class="err" role="alert"></div>
  <div class="row"><button type="button" class="btn" data-close>Cancelar</button><button type="submit" class="btn ${cls}">${label}</button></div>`;

const provisionalField = () => `<label class="field"><span>Palavra-passe provisória</span>
  <div class="with-btn"><input class="input" name="password" required minlength="8" autocomplete="off" value="${randomPassword()}">
  <button type="button" class="btn" data-gen>Gerar outra</button></div>
  <small>Entregue-a em mão ao utilizador. Ele terá de a trocar no primeiro acesso.</small></label>`;
const wireGen = (d) => $('[data-gen]', d).addEventListener('click', () => { $('[name=password]', d).value = randomPassword(); });

function dialogUser(u) {
  const self = u && u.id === S.user.id;
  const d = openDialog(`
    <h2>${u ? 'Editar utilizador' : 'Adicionar utilizador'}</h2>
    <p class="lead">${u ? 'Altere a fotografia, o nome, os contactos ou o perfil.' : 'Crie o acesso de um vendedor ou de outro proprietário. A fotografia pode ser posta depois.'}</p>
    ${u ? photoBlock(u) : ''}
    <label class="field"><span>Nome</span><input class="input" name="name" required value="${esc(u ? u.name : '')}"></label>
    <label class="field"><span>E-mail</span><input class="input" type="email" name="email" required value="${esc(u ? u.email : '')}"></label>
    ${u ? `<label class="field"><span>Telefone</span><input class="input" type="tel" name="phone" autocomplete="off" value="${esc(u.phone || '')}"></label>` : ''}
    <label class="field"><span>Perfil</span><select class="input" name="role" ${self ? 'disabled' : ''}>
      <option value="seller" ${u && u.role === 'seller' ? 'selected' : ''}>Vendedor</option>
      <option value="owner" ${u && u.role === 'owner' ? 'selected' : ''}>Proprietário (acesso total)</option></select>
      ${self ? '<small>Não pode alterar o seu próprio perfil.</small>' : ''}</label>
    ${u && can('commissions.manage') ? `<div class="grid2 terms"><label class="field span2"><span>Meta mensal (carros vendidos)</span><input class="input" name="goalCars" inputmode="numeric" maxlength="3" value="${esc(u.goalCars ?? '')}" placeholder="Sem meta"></label>
      <label class="field"><span>Comissão</span><select class="input" name="commissionType"><option value="">Sem comissão</option>
        <option value="percent" ${u.commissionType === 'percent' ? 'selected' : ''}>% do preço do carro</option><option value="fixed" ${u.commissionType === 'fixed' ? 'selected' : ''}>€ por carro vendido</option></select></label>
      <label class="field"><span>Valor da comissão</span><input class="input" name="commissionValue" inputmode="decimal" maxlength="10" value="${esc(u.commissionValue ?? '')}" placeholder="Ex.: 1,5 ou 300"></label>
      <p class="fine span2">A meta e a comissão são só deste utilizador. A comissão de cada venda fica fixada quando a venda é aprovada.</p></div>` : ''}
    ${u ? '' : provisionalField()}
    ${dialogButtons(u ? 'Guardar' : 'Criar utilizador')}`,
  async (v) => {
    const terms = 'goalCars' in v ? { goalCars: v.goalCars, commissionType: v.commissionType, commissionValue: v.commissionType ? v.commissionValue : '' } : {};
    if (u) await api('PATCH', `/api/users/${u.id}`, { name: v.name, email: v.email, phone: v.phone, ...terms, ...(self ? {} : { role: v.role }) });
    else await api('POST', '/api/users', v);
    toast(u ? 'Utilizador atualizado.' : 'Utilizador criado.');
    if (self) await boot(); else viewUsers();
  });
  if (!u) wireGen(d);
  // A fotografia grava logo; depois reabre a lista (e a sessão, se for a própria) já com a imagem nova.
  else wirePhoto(d, `/api/users/${u.id}`, async () => { d.close(); if (self) await boot(); else await viewUsers(); });
}

function dialogReset(u) {
  const d = openDialog(`
    <h2>Repor palavra-passe</h2>
    <p class="lead">${esc(u.name)} deixa de conseguir entrar com a palavra-passe antiga e as sessões abertas são terminadas.</p>
    ${provisionalField()}${dialogButtons('Repor palavra-passe')}`,
  async (v) => { await api('POST', `/api/users/${u.id}/reset-password`, { password: v.password }); toast('Palavra-passe reposta.'); viewUsers(); });
  wireGen(d);
}

function dialogToggle(u) {
  openDialog(`
    <h2>${u.active ? 'Desativar' : 'Reativar'} ${esc(u.name)}?</h2>
    <p class="lead">${u.active
      ? 'Deixa de conseguir entrar no app e as sessões abertas são terminadas. O histórico dele mantém-se.'
      : 'Volta a conseguir entrar no app com a mesma palavra-passe.'}</p>
    ${dialogButtons(u.active ? 'Desativar' : 'Reativar', u.active ? 'danger' : 'primary')}`,
  async () => { await api('PATCH', `/api/users/${u.id}`, { active: !u.active }); toast(u.active ? 'Utilizador desativado.' : 'Utilizador reativado.'); viewUsers(); });
}

// ---------------------------------------------------------------- conta e "mais"
function viewAccount() {
  const u = S.user;
  const page = shell('conta', `${pageHead('A minha conta', 'O seu perfil e os seus dados de acesso.')}
    <div class="cols">
      <form class="card box" id="profile" novalidate><h2>Perfil</h2><p>É assim que a equipa o identifica no app.</p>
        ${photoBlock(u)}
        <div class="err" role="alert"></div>
        <label class="field"><span>Nome</span><input class="input" name="name" autocomplete="name" required maxlength="80" value="${esc(u.name)}"></label>
        <label class="field"><span>Telefone</span><input class="input" type="tel" name="phone" autocomplete="tel" maxlength="30" value="${esc(u.phone || '')}"></label>
        <dl class="kv"><dt>E-mail</dt><dd>${esc(u.email)}</dd><dt>Perfil</dt><dd>${esc(roleLabel(u))}</dd></dl>
        <p class="fine">${can('users.manage') ? 'O e-mail de acesso altera-se em Vendedores.' : 'Para alterar o e-mail de acesso, fale com o proprietário.'}</p>
        <button class="btn primary" type="submit">Guardar perfil</button></form>
      <div class="stack">
        <form class="card box" id="pw" novalidate><h2>Alterar palavra-passe</h2><p>As suas outras sessões abertas são terminadas.</p>
          <div class="err" role="alert"></div>
          ${pwField('current', 'Palavra-passe atual')}
          ${pwField('password', 'Nova palavra-passe', { hint: 'Pelo menos 8 caracteres.', auto: 'new-password' })}
          <button class="btn primary" type="submit">Guardar</button></form>
        <div class="card box"><h2>Sessão</h2><p>${u.lastLoginAt ? `Último início de sessão: ${fmtDateTime(u.lastLoginAt)}.` : 'Sessão iniciada neste aparelho.'}</p>
          <button class="btn danger" id="out">${ic('out')}Terminar sessão</button></div>
      </div>
    </div>`);
  $('#out', page).addEventListener('click', logout);
  wirePhoto(page, '/api/me', boot);
  wireForm($('#profile', page), async (v) => { await api('PATCH', '/api/me', { name: v.name, phone: v.phone }); toast('Perfil guardado.'); await boot(); });
  const pw = $('#pw', page);
  wireForm(pw, async (v) => { await api('POST', '/api/me/password', v); pw.reset(); toast('Palavra-passe alterada.'); });
}

// ---------------------------------------------------------------- definições do stand (proprietário)
async function viewSettings() {
  const page = shell('definicoes', `${pageHead('Definições', 'Os dados do stand e as regras de acesso.')}<div id="settings"><div class="skel-list two"><div class="skel tall"></div><div class="skel tall"></div></div></div>`);
  const st = await api('GET', '/api/settings');
  const el = $('#settings', page);
  if (!el) return; // o utilizador saiu do ecrã entretanto
  const f = (name, label, attrs = '', hint = '') => `<label class="field"><span>${label}</span>
    <input class="input" name="${name}" value="${esc(st[name])}" ${attrs}>${hint ? `<small>${hint}</small>` : ''}</label>`;
  el.innerHTML = `<div class="cols">
    <form class="card box" novalidate><h2>Dados do stand</h2><p>Identificam o stand no app e nos documentos dos próximos módulos.</p>
      <div class="err" role="alert"></div>
      ${f('standName', 'Nome do stand', 'required maxlength="60"')}
      ${f('nif', 'NIF', 'inputmode="numeric" maxlength="9" autocomplete="off"', '9 algarismos.')}
      ${f('address', 'Morada', 'maxlength="200" autocomplete="street-address"')}
      ${f('phone', 'Telefone', 'type="tel" maxlength="30"')}
      ${f('email', 'E-mail', 'type="email" maxlength="200"')}
      <button class="btn primary" type="submit">Guardar definições</button></form>
    <div class="stack">
      <div class="card box"><h2>Equipa e acessos</h2><p>Quem entra no app e o que cada perfil pode fazer.</p>
        <div class="card menu flat"><a href="#/vendedores">${ic('vendedores')}Vendedores, metas e comissões${ic('right')}</a>
          <a href="#/conta">${ic('conta')}A minha conta${ic('right')}</a></div></div>
      <div class="card box"><h2>Segurança das sessões</h2><p>Regras fixas do app, iguais para todos.</p>
        <ul class="facts"><li>Uma sessão sem uso termina ao fim de 7 dias.</li><li>Qualquer sessão termina ao fim de 30 dias.</li>
          <li>Depois de 5 palavras-passe erradas seguidas, cada nova tentativa tem de esperar.</li>
          <li>Desativar um utilizador ou repor a palavra-passe termina as sessões dele de imediato.</li></ul></div>
    </div></div>`;
  wireForm($('form', el), async (v) => { await api('PUT', '/api/settings', v); toast('Definições guardadas.'); await boot(); });
}

function viewMore() {
  const items = ['vendedores', 'definicoes', 'conta'].filter((k) => !PAGES[k].permission || can(PAGES[k].permission));
  const page = shell('mais', `${pageHead('Mais', 'Equipa, definições e conta.')}
    <div class="card menu">${items.map((k) => `<a href="#/${k}">${ic(PAGES[k].icon)}${k === 'conta' ? 'A minha conta' : PAGES[k].label}${ic('right')}</a>`).join('')}
      <button id="out">${ic('out')}Terminar sessão</button></div>`);
  $('#out', page).addEventListener('click', logout);
}

// ---------------------------------------------------------------- arranque e rotas
function render() {
  $$('dialog').forEach((d) => d.close());
  if (onRegisterPage()) return viewRegister();
  if (S.setupNeeded) return viewSetup();
  if (!S.user) return viewLogin();
  if (S.user.mustChangePassword) return viewMustChange();
  const nav = NAV[S.user.role];
  const [key = nav.home, ...rest] = location.hash.replace(/^#\/?/, '').split('/').filter(Boolean);
  const page = Object.hasOwn(PAGES, key) ? PAGES[key] : null;
  if (!page) { location.hash = `#/${nav.home}`; return; }
  if (page.permission && !can(page.permission)) return viewForbidden(key);
  if (key === 'vendedores') return viewUsers().catch((e) => toast(e.message, true));
  // (as restantes páginas devolvem a sua própria promessa mais abaixo)
  if (key === 'conta') return viewAccount();
  if (key === 'definicoes') return viewSettings().catch((e) => toast(e.message, true));
  if (key === 'mais') return viewMore();
  if (VIEWS[key]) return Promise.resolve(VIEWS[key](rest)).catch((e) => toast(e.message, true));
  return viewPlaceholder(key);
}

async function boot() {
  try { S = await api('GET', '/api/state'); document.title = S.standName; render(); prefetchAll(); }
  catch (e) { app.innerHTML = `<p class="boot">${esc(e.message)}</p>`; }
}
window.addEventListener('hashchange', () => { if (S) render(); });
boot();
