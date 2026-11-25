'use strict';
// Códigos de registo de proprietário: cada código cria uma única conta de proprietário e deixa de valer.
// Só o super admin os gera (no app ou por scripts/super-admin.js --codigo). Na base de dados fica só o hash.

const crypto = require('node:crypto');

const CODE_DAYS = 7; // validade de um código por usar
const ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'; // sem 0/O, 1/I/L, para ditar ao telefone sem enganos

/** Código novo, no formato XXXX-XXXX-XXXX. */
function newCode() {
  let s = '';
  for (let i = 0; i < 12; i++) s += ALPHABET[crypto.randomInt(ALPHABET.length)];
  return s.match(/.{4}/g).join('-');
}
/** Hash do código, ignorando maiúsculas, espaços e traços (a pessoa pode escrevê-lo de qualquer forma). */
const hashCode = (code) => crypto.createHash('sha256')
  .update(String(code || '').toUpperCase().replace(/[^A-Z0-9]/g, '')).digest('hex');

/** Gera e guarda um código. `run` é a função de consulta (pode ser de uma transação). */
async function issueCode(run, createdBy) {
  const code = newCode();
  const row = (await run(
    `INSERT INTO owner_codes (code_hash, created_by, expires_at) VALUES ($1, $2, now() + $3::int * interval '1 day') RETURNING id, expires_at`,
    [hashCode(code), createdBy ?? null, CODE_DAYS]))[0];
  return { id: row.id, code, expiresAt: row.expires_at };
}

module.exports = { CODE_DAYS, newCode, hashCode, issueCode };
