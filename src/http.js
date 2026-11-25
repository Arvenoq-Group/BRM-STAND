'use strict';
// Adaptador entre o servidor HTTP do Node (local ou função da Vercel) e o núcleo do app.

const { config, HttpError, handleApi } = require('./core');
require('./auth');
require('./profile');
require('./cars');
require('./clients');
require('./processes');
require('./dashboard');
require('./commissions');

/** IP real do cliente. Só acredita em cabeçalhos escritos pela nossa própria infraestrutura. */
function clientIp(req) {
  const direct = req.socket.remoteAddress || '';
  // Na Vercel, x-real-ip e x-forwarded-for são escritos pela plataforma e substituem o que o cliente enviar.
  if (config.onVercel) return String(req.headers['x-real-ip'] || String(req.headers['x-forwarded-for'] || '').split(',')[0]).trim() || direct;
  if (!config.trustProxy) return direct;
  const chain = String(req.headers['x-forwarded-for'] || '').split(',').map((v) => v.trim()).filter(Boolean);
  return chain[chain.length - config.trustProxy] || direct;
}
const isLoopback = (req) => ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.socket.remoteAddress || '');

function readStream(req, max = config.maxJson) {
  return new Promise((resolve, reject) => {
    const chunks = []; let size = 0, over = false;
    req.on('data', (c) => {
      size += c.length;
      if (over) { if (size > max * 4) req.destroy(); return; } // quem insiste em enviar muito mais é desligado
      // Deixa de guardar, mas continua a receber: assim quem enviou lê a resposta 413 em vez de perder a ligação.
      if (size > max) { over = true; chunks.length = 0; reject(new HttpError(413, 'Pedido demasiado grande.')); return; }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

/** Corpo em bytes (ficheiros). Na Vercel o corpo application/octet-stream já chega lido, como Buffer. */
async function readRaw(req, max) {
  let buf;
  if (config.onVercel && 'body' in req) {
    try { buf = req.body; } catch { throw new HttpError(400, 'Pedido inválido.'); }
  }
  if (!Buffer.isBuffer(buf)) buf = await readStream(req, max);
  if (!buf.length) throw new HttpError(400, 'Ficheiro vazio.');
  if (buf.length > max) throw new HttpError(413, 'Ficheiro demasiado grande.');
  return buf;
}

async function readBody(req) {
  let v;
  if (config.onVercel && 'body' in req) {
    // A Vercel já leu o corpo e interpreta-o ao aceder a req.body (lança erro se o JSON for inválido).
    try { v = req.body; } catch { throw new HttpError(400, 'Pedido inválido.'); }
    if (v === undefined || v === null || v === '') return {};
  } else {
    const text = (await readStream(req)).toString('utf8');
    if (!text) return {};
    try { v = JSON.parse(text); } catch { throw new HttpError(400, 'Pedido inválido.'); }
  }
  if (!v || typeof v !== 'object' || Array.isArray(v) || Buffer.isBuffer(v)) throw new HttpError(400, 'Pedido inválido.');
  if (JSON.stringify(v).length > config.maxJson) throw new HttpError(413, 'Pedido demasiado grande.');
  return v;
}

/** Trata um pedido /api/* vindo do Node e escreve a resposta. */
async function nodeApi(req, res) {
  let url;
  try { url = new URL(req.url, 'http://localhost'); }
  catch { res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' }); return res.end('{"error":"Pedido inválido."}'); }
  const out = await handleApi({
    method: req.method, path: url.pathname, query: url.searchParams, headers: req.headers,
    ip: clientIp(req), loopback: isLoopback(req), readBody: () => readBody(req), readRaw: (max) => readRaw(req, max),
  });
  if (!req.complete) req.resume();
  if (res.headersSent) return;
  res.writeHead(out.status, out.headers);
  res.end(out.raw ? out.body : JSON.stringify(out.body === undefined ? null : out.body));
}

module.exports = { nodeApi };
