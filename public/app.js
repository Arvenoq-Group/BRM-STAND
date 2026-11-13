'use strict';
// BRM Automóveis — interface. Módulo 1: início de sessão, utilizadores e permissões.

const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const ic = (name) => `<svg class="ic" aria-hidden="true"><use href="#i-${name}"/></svg>`;
const initials = (n) => String(n || '?').trim().split(/\s+/).map((p) => p[0]).slice(0, 2).join('').toUpperCase();
const app = $('#app');
let S = null; // estado vindo do servidor: { standName, setupNeeded, user, permissions, roles }

// ---------------------------------------------------------------- servidor
async function api(method, path, body) {
  const res = await fetch(path, {
    method,
    headers: method === 'GET' ? {} : { 'Content-Type': 'application/json', 'X-Requested-With': 'stand-app' },
    body: body === undefined ? undefined : JSON.stringify(body),
    credentials: 'same-origin',
  }).catch(() => { throw new Error('Sem ligação. Tente de novo.'); });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(data.error || 'Algo correu mal. Tente de novo.');
    err.code = data.code; err.status = res.status;
    // Sessão perdida ou palavra-passe provisória a meio da utilização: volta ao ecrã certo.
    if ((err.code === 'no_session' || err.code === 'must_change_password') && S && S.user) boot();
    throw err;
  }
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

function randomPassword() {
  const chars = 'abcdefghjkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const buf = crypto.getRandomValues(new Uint32Array(12));
  return [...buf].map((n) => chars[n % chars.length]).join('');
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
    try { await onSubmit(Object.fromEntries(new FormData(form))); }
    catch (ex) { if (err) { err.textContent = ex.message; err.classList.add('show'); } else toast(ex.message, true); }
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

async function logout() { await api('POST', '/api/logout').catch(() => {}); location.hash = ''; await boot(); }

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

function shell(pageKey, body) {
  const nav = NAV[S.user.role], page = PAGES[pageKey];
  // No telemóvel, as páginas que não cabem na barra ficam dentro de "Mais".
  const tabOn = nav.tabs.includes(pageKey) ? pageKey : (nav.tabs.includes('mais') ? 'mais' : null);
  const link = (k, on) => `<a href="#/${k}" class="${on ? 'on' : ''}" ${on ? 'aria-current="page"' : ''}>${ic(PAGES[k].icon)}<span>${PAGES[k].label}</span></a>`;
  app.innerHTML = `
    <div class="shell">
      <aside class="glass side">
        <a href="#/${nav.home}"><span class="logo" role="img" aria-label="BRM Automóveis"></span></a>
        <hr><p class="cap">GESTÃO DO STAND</p>
        <nav class="nav" aria-label="Menu">${nav.side.map((k) => link(k, k === pageKey)).join('')}</nav>
        <a class="me" href="#/conta"><span class="avatar">${ic('vendedores')}</span>
          <span><strong>${esc(S.user.name)}</strong><small>${esc(S.roles[S.user.role])}</small></span>${ic('chevron')}</a>
      </aside>
      <section class="glass main">
        <header class="topbar"><p class="crumb">Gestão<i>/</i><b>${page.label}</b></p><span class="sp"></span>
          <a class="who" href="#/conta"><span class="avatar">${ic('vendedores')}</span>${esc(S.user.name)}${ic('chevron')}</a></header>
        <header class="m-head"><span class="logo" role="img" aria-label="BRM Automóveis"></span><a href="#/conta" aria-label="A minha conta">${ic('vendedores')}</a></header>
        <div class="page" id="page">${body}</div>
      </section>
    </div>
    <nav class="glass tabbar" aria-label="Menu">${nav.tabs.map((k) => link(k, k === tabOn)).join('')}</nav>`;
  return $('#page');
}

const pageHead = (title, sub, action = '') => `<div class="page-head"><div><h1>${title}</h1><p>${sub}</p></div>${action}</div>`;

function viewPlaceholder(key) {
  shell(key, `${pageHead(PAGES[key].label, 'Módulo ainda por construir.')}
    <div class="card empty">${ic('tools')}<h2>Em construção</h2>
    <p>Este ecrã chega num dos próximos módulos. Por agora estão prontos o início de sessão, os utilizadores e as permissões.</p></div>`);
}
function viewForbidden(key) {
  shell(key, `${pageHead(PAGES[key].label, '')}
    <div class="card empty">${ic('lock')}<h2>Sem acesso</h2><p>O seu perfil não tem permissão para abrir este ecrã.</p></div>`);
}

// ---------------------------------------------------------------- utilizadores e permissões
let usersTab = 'users';

async function viewUsers() {
  const page = shell('vendedores', `${pageHead('Vendedores', 'Quem entra no app e o que pode fazer.',
    `<button class="btn primary" id="add">${ic('plus')}Adicionar utilizador</button>`)}
    <div class="tabs" role="tablist"></div><div id="tab"></div>`);
  $('#add', page).addEventListener('click', () => dialogUser());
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
      <div class="id"><span class="avatar">${esc(initials(u.name))}</span>
        <div style="min-width:0"><strong>${esc(u.name)}${me ? '<span class="you">você</span>' : ''}</strong><small>${esc(u.email)}</small></div></div>
      <div class="tags"><span class="pill ${u.role === 'owner' ? 'red' : 'plain'}"><b>${esc(S.roles[u.role])}</b></span></div>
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
    <p class="note">"Só os seus" inclui os clientes que o proprietário liberar a esse vendedor. As regras de Estoque, Clientes, Vendas e Painel entram em vigor à medida que cada módulo for construído.</p>`;
}

function drawLog(el, log) {
  el.innerHTML = log.length
    ? `<ul class="card log">${log.map((e) => `<li><time>${fmtDateTime(e.createdAt)}</time><b>${esc(e.userName || 'Sem sessão')}</b><span>${esc(e.detail || e.action)}</span></li>`).join('')}</ul>`
    : `<div class="card empty"><p>Ainda não há atividade registada.</p></div>`;
}

// ---------------------------------------------------------------- diálogos
function openDialog(html, onSubmit) {
  const d = document.createElement('dialog');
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
    <p class="lead">${u ? 'Altere o nome, o e-mail ou o perfil.' : 'Crie o acesso de um vendedor ou de outro proprietário.'}</p>
    <label class="field"><span>Nome</span><input class="input" name="name" required value="${esc(u ? u.name : '')}"></label>
    <label class="field"><span>E-mail</span><input class="input" type="email" name="email" required value="${esc(u ? u.email : '')}"></label>
    <label class="field"><span>Perfil</span><select class="input" name="role" ${self ? 'disabled' : ''}>
      <option value="seller" ${u && u.role === 'seller' ? 'selected' : ''}>Vendedor</option>
      <option value="owner" ${u && u.role === 'owner' ? 'selected' : ''}>Proprietário (acesso total)</option></select>
      ${self ? '<small>Não pode alterar o seu próprio perfil.</small>' : ''}</label>
    ${u ? '' : provisionalField()}
    ${dialogButtons(u ? 'Guardar' : 'Criar utilizador')}`,
  async (v) => {
    if (u) await api('PATCH', `/api/users/${u.id}`, self ? { name: v.name, email: v.email } : { name: v.name, email: v.email, role: v.role });
    else await api('POST', '/api/users', v);
    toast(u ? 'Utilizador atualizado.' : 'Utilizador criado.');
    if (self) await boot(); else viewUsers();
  });
  if (!u) wireGen(d);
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
  const page = shell('conta', `${pageHead('A minha conta', 'Os seus dados de acesso.')}
    <div class="cols">
      <div class="card box"><h2>Dados</h2><p>Para alterar o nome ou o e-mail, fale com o proprietário.</p>
        <dl class="kv"><dt>Nome</dt><dd>${esc(S.user.name)}</dd><dt>E-mail</dt><dd>${esc(S.user.email)}</dd><dt>Perfil</dt><dd>${esc(S.roles[S.user.role])}</dd></dl>
        <button class="btn danger" id="out">${ic('out')}Terminar sessão</button></div>
      <form class="card box" novalidate><h2>Alterar palavra-passe</h2><p>As suas outras sessões abertas são terminadas.</p>
        <div class="err" role="alert"></div>
        ${pwField('current', 'Palavra-passe atual')}
        ${pwField('password', 'Nova palavra-passe', { hint: 'Pelo menos 8 caracteres.', auto: 'new-password' })}
        <button class="btn primary" type="submit">Guardar</button></form>
    </div>`);
  $('#out', page).addEventListener('click', logout);
  const form = $('form', page);
  wireForm(form, async (v) => { await api('POST', '/api/me/password', v); form.reset(); toast('Palavra-passe alterada.'); });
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
  if (S.setupNeeded) return viewSetup();
  if (!S.user) return viewLogin();
  if (S.user.mustChangePassword) return viewMustChange();
  const nav = NAV[S.user.role];
  const key = location.hash.replace(/^#\/?/, '').split('/')[0] || nav.home;
  const page = Object.hasOwn(PAGES, key) ? PAGES[key] : null;
  if (!page) { location.hash = `#/${nav.home}`; return; }
  if (page.permission && !can(page.permission)) return viewForbidden(key);
  if (key === 'vendedores') return viewUsers().catch((e) => toast(e.message, true));
  if (key === 'conta') return viewAccount();
  if (key === 'mais') return viewMore();
  return viewPlaceholder(key);
}

async function boot() {
  try { S = await api('GET', '/api/state'); render(); }
  catch (e) { app.innerHTML = `<p class="boot">${esc(e.message)}</p>`; }
}
window.addEventListener('hashchange', () => { if (S) render(); });
boot();
