'use strict';
// Promove a super admin uma conta de proprietário que já existe (ou desfaz).
// O super admin tem o acesso do proprietário em tudo e não aparece para o stand.
// Não há forma de o criar pelo app: só por este script.
//
//   node scripts/super-admin.js <email>                       base de dados local (data/)
//   node scripts/super-admin.js <email> --producao            base de produção (lê DATABASE_URL do .env.local)
//   node scripts/super-admin.js <email> --desfazer [--producao]   volta a proprietário
//   node scripts/super-admin.js <email> --codigo [--producao]     gera também um código de registo de proprietário
//                                                                 (vale uma vez, 7 dias) e mostra-o
//
// Recusa se a promoção deixasse o stand sem proprietário ativo e sem código de registo por usar:
// o stand tem sempre de ter, ou poder vir a ter, o seu proprietário.

const fs = require('node:fs');
const path = require('node:path');

const args = process.argv.slice(2);
const email = (args.find((a) => !a.startsWith('--')) || '').trim().toLowerCase();
const prod = args.includes('--producao');
const undo = args.includes('--desfazer');
const withCode = args.includes('--codigo');

if (!email) {
  console.error('Uso: node scripts/super-admin.js <email> [--codigo] [--desfazer] [--producao]');
  process.exit(2);
}

if (prod) {
  // Lê só as variáveis da base de dados do .env.local, sem as mostrar.
  const file = path.join(__dirname, '..', '.env.local');
  for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
    const m = line.match(/^\s*(DATABASE_URL|DATABASE_CA_CERT|PG_SSL_NO_VERIFY)\s*=\s*(.*)\s*$/);
    if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^(['"])(.*)\1$/, '$2');
  }
  if (!process.env.DATABASE_URL) { console.error('DATABASE_URL não encontrada no .env.local.'); process.exit(1); }
  // Mesma ligação que a produção usa hoje (ver NEXT-SESSION.md, certificado por configurar).
  if (!process.env.DATABASE_CA_CERT && !process.env.PG_SSL_NO_VERIFY) process.env.PG_SSL_NO_VERIFY = '1';
} else if (process.env.DATABASE_URL) {
  console.error('DATABASE_URL está definida. Para a produção use --producao; para a base local, retire-a.');
  process.exit(1);
}

const { tx } = require('../src/db');
const { issueCode } = require('../src/owner-codes');

(async () => {
  const msg = await tx(async (run) => {
    await run('SELECT pg_advisory_xact_lock(7001)'); // o mesmo bloqueio das alterações de utilizadores no app
    const u = (await run('SELECT id, name, role, active FROM users WHERE email = $1', [email]))[0];
    if (!u) throw new Error(`Não existe nenhuma conta com o e-mail ${email}.`);

    if (undo) {
      if (u.role !== 'superadmin') return `${email} não é super admin. Nada foi alterado.`;
      await run(`UPDATE users SET role = 'owner' WHERE id = $1`, [u.id]);
      await run('INSERT INTO audit (user_id, action, detail) VALUES ($1,$2,$3)', [u.id, 'superadmin_removed', `${u.name}: super admin → Proprietário.`]);
      return `${email} voltou a ser proprietário. A conta passa a aparecer para o stand.`;
    }

    const issued = withCode ? await issueCode(run, u.id) : null;
    const codeText = issued ? `\nCódigo de registo de proprietário: ${issued.code} (uma vez, válido até ${new Date(issued.expiresAt).toLocaleString('pt-PT')}).` : '';
    if (u.role === 'superadmin') return `${email} já é super admin.${codeText}`;
    if (u.role !== 'owner') throw new Error(`${email} é ${u.role === 'seller' ? 'vendedor' : u.role}. Só uma conta de proprietário pode ser promovida.`);
    if (!u.active) throw new Error(`${email} está desativada. Reative-a antes.`);
    const others = (await run(`SELECT COUNT(*)::int AS n FROM users WHERE role = 'owner' AND active AND id <> $1`, [u.id]))[0].n;
    const codes = (await run(`SELECT COUNT(*)::int AS n FROM owner_codes WHERE used_at IS NULL AND expires_at > now()`))[0].n;
    if (others === 0 && codes === 0) throw new Error('Recusado: esta é a única conta de proprietário ativa. Crie outro proprietário ou use --codigo para gerar um código de registo.');

    await run(`UPDATE users SET role = 'superadmin' WHERE id = $1`, [u.id]);
    // Fica no registo, mas o registo só mostra as linhas do super admin ao próprio super admin.
    await run('INSERT INTO audit (user_id, action, detail) VALUES ($1,$2,$3)', [u.id, 'superadmin_set', `${u.name}: Proprietário → super admin.`]);
    const owners = others ? `${others} proprietário${others === 1 ? '' : 's'} ativo${others === 1 ? '' : 's'} no stand` : 'o stand ainda não tem proprietário: falta registar-se com o código';
    return `${email} é agora super admin (${owners}).${codeText}`;
  });
  console.log(msg);
  process.exit(0);
})().catch((e) => { console.error(e.message); process.exit(1); });
