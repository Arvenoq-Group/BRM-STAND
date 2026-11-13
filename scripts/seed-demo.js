'use strict';
// Cria contas de demonstração numa base de dados vazia, para experimentar no computador.
// NÃO usar em produção: as palavras-passe estão escritas neste ficheiro.
//   node scripts/seed-demo.js

if (process.env.VERCEL || process.env.NODE_ENV === 'production' || process.env.DATABASE_URL) {
  console.error('Recusado: as contas de demonstração só podem ser criadas na base de dados local de desenvolvimento.');
  process.exit(1);
}

const { q, one } = require('../src/db');
const { hashPassword, audit } = require('../src/core');

const users = [
  { name: 'Bruno Martins', email: 'proprietario@brm.demo', role: 'owner', password: 'demo-brm-2026', mustChange: false, active: true, login: true },
  { name: 'Ana Silva', email: 'ana@brm.demo', role: 'seller', password: 'demo-brm-2026', mustChange: false, active: true, login: true },
  { name: 'Rui Costa', email: 'rui@brm.demo', role: 'seller', password: 'provisoria-2026', mustChange: true, active: true, login: false },
  { name: 'Marta Lopes', email: 'marta@brm.demo', role: 'seller', password: 'demo-brm-2026', mustChange: false, active: false, login: true },
];

(async () => {
  if ((await one('SELECT COUNT(*)::int AS n FROM users')).n > 0) {
    console.log('A base de dados já tem utilizadores. Nada foi alterado.');
    return;
  }
  let ownerId;
  for (const u of users) {
    const { id } = await one(
      `INSERT INTO users (name, email, password_hash, role, active, must_change_password, last_login_at)
       VALUES ($1,$2,$3,$4,$5,$6, CASE WHEN $7::boolean THEN now() END) RETURNING id`,
      [u.name, u.email, await hashPassword(u.password), u.role, u.active, u.mustChange, u.login]);
    if (u.role === 'owner') { ownerId = id; await audit(id, 'setup', `Dados de demonstração: proprietário ${u.name} criado.`); }
    else await audit(ownerId, 'user_created', `${u.name} (${u.email}) criado como Vendedor.`);
  }
  await audit(ownerId, 'user_deactivated', 'Marta Lopes: desativado.');

  console.log('Contas de demonstração criadas:');
  for (const u of users) console.log(`  ${u.role === 'owner' ? 'Proprietário' : 'Vendedor    '}  ${u.email}  /  ${u.password}${u.mustChange ? '  (provisória)' : ''}${u.active ? '' : '  (desativado)'}`);
})().then(() => process.exit(0), (e) => { console.error(e); process.exit(1); });
