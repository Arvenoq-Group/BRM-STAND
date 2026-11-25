'use strict';
// Perfil de cada utilizador (nome, telefone, fotografia de identificação) e definições do stand.

const crypto = require('node:crypto');
const { q, one, tx } = require('./db');
const { config, audit, HttpError, bad, str, rateLimit, Binary, route } = require('./core');

// ---------------------------------------------------------------- validação
function phoneOf(v) {
  const p = str(v, 30, { label: 'Telefone' });
  if (p && !/^\+?[\d\s().-]{6,}$/.test(p)) throw bad('Telefone inválido.');
  return p;
}

const PHOTO_MAX = 120 * 1024; // a fotografia chega já reduzida pelo ecrã (cerca de 20 a 40 KB)
/** Lê uma fotografia enviada como "data:image/…;base64,…". O tipo é decidido pelo conteúdo, não pelo que o pedido diz. */
function photoOf(v) {
  const m = typeof v === 'string' && /^data:image\/[a-z+.-]+;base64,([A-Za-z0-9+/]+={0,2})$/.exec(v);
  if (!m) throw bad('Fotografia inválida.');
  if (m[1].length > PHOTO_MAX * 1.4) throw new HttpError(413, 'A fotografia é demasiado grande.');
  const data = Buffer.from(m[1], 'base64');
  if (data.length > PHOTO_MAX) throw new HttpError(413, 'A fotografia é demasiado grande.');
  const hex = data.subarray(0, 12).toString('hex');
  const mime = hex.startsWith('ffd8ff') ? 'image/jpeg'
    : hex.startsWith('89504e470d0a1a0a') ? 'image/png'
    : (hex.startsWith('52494646') && hex.slice(16) === '57454250') ? 'image/webp' : null;
  if (!mime) throw bad('Formato de fotografia não aceite. Use JPG, PNG ou WebP.');
  return { mime, data };
}

/** Endereço da fotografia de um utilizador, ou null. Muda quando a fotografia muda, para o navegador a poder guardar. */
const photoUrl = (u) => (u.photo_tag ? `/api/users/${u.id}/photo?v=${u.photo_tag}` : null);

async function savePhoto(userId, photo) {
  const tag = crypto.randomBytes(6).toString('hex');
  return tx(async (run) => {
    const u = (await run('UPDATE users SET photo_tag = $1 WHERE id = $2 RETURNING name', [tag, userId]))[0];
    if (!u) throw new HttpError(404, 'Utilizador não encontrado.');
    await run(`INSERT INTO user_photos (user_id, mime, data) VALUES ($1,$2,$3)
               ON CONFLICT (user_id) DO UPDATE SET mime = EXCLUDED.mime, data = EXCLUDED.data, updated_at = now()`,
      [userId, photo.mime, photo.data]);
    return u;
  });
}
async function removePhoto(userId) {
  return tx(async (run) => {
    const u = (await run('UPDATE users SET photo_tag = NULL WHERE id = $1 RETURNING name', [userId]))[0];
    if (!u) throw new HttpError(404, 'Utilizador não encontrado.');
    await run('DELETE FROM user_photos WHERE user_id = $1', [userId]);
    return u;
  });
}

// ---------------------------------------------------------------- o meu perfil
route('PATCH', /^\/api\/me$/, async ({ user, body: b }) => {
  const name = 'name' in b ? str(b.name, 80, { required: true, label: 'Nome' }) : user.name;
  const phone = 'phone' in b ? phoneOf(b.phone) : user.phone;
  await q('UPDATE users SET name = $1, phone = $2 WHERE id = $3', [name, phone, user.id]);
  const changes = [];
  if (name !== user.name) changes.push(`nome → ${name}`);
  if (phone !== user.phone) changes.push(phone ? `telefone → ${phone}` : 'telefone removido');
  if (changes.length) await audit(user.id, 'profile_updated', `${user.name} alterou o próprio perfil: ${changes.join(', ')}.`);
  return { ok: true };
}, { permission: 'account.profile' });

route('PUT', /^\/api\/me\/photo$/, async ({ user, body: b }) => {
  await rateLimit(`photo|${user.id}`, 30);
  await savePhoto(user.id, photoOf(b.image));
  await audit(user.id, 'photo_updated', `${user.name} alterou a própria fotografia.`);
  return { ok: true };
}, { permission: 'account.profile' });

route('DELETE', /^\/api\/me\/photo$/, async ({ user }) => {
  await removePhoto(user.id);
  await audit(user.id, 'photo_removed', `${user.name} removeu a própria fotografia.`);
  return { ok: true };
}, { permission: 'account.profile' });

// ---------------------------------------------------------------- fotografias dos utilizadores
// Qualquer utilizador com sessão vê as fotografias da equipa: servem para identificar quem é quem.
route('GET', /^\/api\/users\/(\d+)\/photo$/, async ({ params }) => {
  const p = await one('SELECT mime, data FROM user_photos WHERE user_id = $1', [Number(params[0])]);
  if (!p) throw new HttpError(404, 'Sem fotografia.');
  // O endereço traz a versão (?v=), por isso o navegador pode guardar a imagem; "private" impede caches partilhadas.
  return new Binary(Buffer.from(p.data), p.mime, 'private, max-age=31536000, immutable');
});

route('PUT', /^\/api\/users\/(\d+)\/photo$/, async ({ user, params, body: b }) => {
  await rateLimit(`photo|${user.id}`, 30);
  const u = await savePhoto(Number(params[0]), photoOf(b.image));
  await audit(user.id, 'photo_updated', `Fotografia de ${u.name} alterada.`);
  return { ok: true };
}, { permission: 'users.manage' });

route('DELETE', /^\/api\/users\/(\d+)\/photo$/, async ({ user, params }) => {
  const u = await removePhoto(Number(params[0]));
  await audit(user.id, 'photo_removed', `Fotografia de ${u.name} removida.`);
  return { ok: true };
}, { permission: 'users.manage' });

// ---------------------------------------------------------------- definições do stand
const SETTINGS = [
  { key: 'standName', label: 'Nome do stand', max: 60, required: true },
  { key: 'nif', label: 'NIF', max: 9, check: (v) => /^\d{9}$/.test(v), hint: 'O NIF tem 9 algarismos.' },
  { key: 'address', label: 'Morada', max: 200 },
  { key: 'phone', label: 'Telefone', max: 30, check: (v) => /^\+?[\d\s().-]{6,}$/.test(v), hint: 'Telefone inválido.' },
  { key: 'email', label: 'E-mail', max: 200, check: (v) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v), hint: 'E-mail inválido.' },
];

async function getSettings() {
  const out = { standName: config.standName, nif: '', address: '', phone: '', email: '' };
  for (const r of await q('SELECT key, value FROM settings')) if (r.key in out) out[r.key] = r.value;
  return out;
}
const standName = async () => (await one(`SELECT value FROM settings WHERE key = 'standName'`))?.value || config.standName;

route('GET', /^\/api\/settings$/, () => getSettings(), { permission: 'settings.manage' });

route('PUT', /^\/api\/settings$/, async ({ user, body: b }) => {
  const before = await getSettings();
  const next = {};
  for (const s of SETTINGS) {
    if (!(s.key in b)) continue;
    const v = str(b[s.key], s.max, { required: !!s.required, label: s.label }) || '';
    if (v && s.check && !s.check(v)) throw bad(s.hint);
    next[s.key] = v;
  }
  const changed = SETTINGS.filter((s) => s.key in next && next[s.key] !== before[s.key]);
  await tx(async (run) => {
    for (const s of changed) {
      await run(`INSERT INTO settings (key, value) VALUES ($1,$2) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`, [s.key, next[s.key]]);
    }
  });
  if (changed.length) await audit(user.id, 'settings_updated', `Definições do stand alteradas: ${changed.map((s) => s.label).join(', ')}.`);
  return { ok: true };
}, { permission: 'settings.manage' });

module.exports = { photoUrl, phoneOf, standName, getSettings };
