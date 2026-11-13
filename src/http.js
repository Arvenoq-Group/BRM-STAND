'use strict';
// Adaptador entre o servidor HTTP do Node (local ou função da Vercel) e o núcleo do app.

const { config, HttpError, handleApi } = require('./core');
require('./auth');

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

function readStream(req) {
  return new Promise((resolve, reject) => {
    const chunks = []; let size = 0;
    req.on('data', (c) => {
      size += c.length;
      if (size > config.maxJson) { reject(new HttpError(413, 'Pedido demasiado grande.')); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

async function readBody(req) {
  let v;
  if (config.onVercel && 'body' in req) {
    // A Vercel já leu o corpo e interpreta-o ao aceder a req.body (lança erro se o JSON for inválido).
    try { v = req.body; } catch { throw new HttpError(400, 'Pedido inválido.'); }
    if (v === undefined || v === null || v === '') return {};
  } else {
    const text = await readStream(req);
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
    ip: clientIp(req), loopback: isLoopback(req), readBody: () => readBody(req),
  });
  if (!req.complete) req.resume();
  if (res.headersSent) return;
  res.writeHead(out.status, out.headers);
  res.end(JSON.stringify(out.body === undefined ? null : out.body));
}

module.exports = { nodeApi };
