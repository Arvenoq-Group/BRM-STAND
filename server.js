'use strict';
// BRM Automóveis — servidor para correr no computador (desenvolvimento) ou num servidor próprio.
// Na Vercel este ficheiro não é usado: a entrada é api/index.js.
//   node server.js            arranca em http://localhost:7001
//   PORT                      porta
//   DATABASE_URL              Postgres a usar; sem ela, usa uma base de dados embutida em data/
//   COOKIE_SECURE=1           obrigatório em produção (HTTPS)

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { config, SECURITY_HEADERS } = require('./src/core');
const { db } = require('./src/db');
const { nodeApi } = require('./src/http');
const { runDaily } = require('./src/dashboard');

const PUBLIC_DIR = path.join(__dirname, 'public');
const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2', '.webmanifest': 'application/manifest+json',
};

function serveStatic(res, pathname) {
  let full = path.join(PUBLIC_DIR, path.normalize(pathname === '/' ? '/index.html' : pathname));
  const exists = full.startsWith(PUBLIC_DIR + path.sep) && fs.existsSync(full) && fs.statSync(full).isFile();
  if (!exists) {
    if (path.extname(pathname)) { res.writeHead(404, SECURITY_HEADERS); return res.end('Não encontrado'); }
    full = path.join(PUBLIC_DIR, 'index.html');
  }
  const asset = full.includes(`${path.sep}assets${path.sep}`);
  res.writeHead(200, {
    ...SECURITY_HEADERS,
    'Content-Type': TYPES[path.extname(full)] || 'application/octet-stream',
    'Cache-Control': asset ? 'public, max-age=86400' : 'no-cache',
  });
  // Um ficheiro que desapareça ou não se consiga ler a meio não pode derrubar o servidor.
  fs.createReadStream(full).on('error', () => res.destroy()).pipe(res);
}

const server = http.createServer((req, res) => {
  const pathname = String(req.url || '/').split('?')[0];
  if (pathname.startsWith('/api/') || pathname.startsWith('/c/') || pathname.startsWith('/v/')) { // /c/… e /v/… são as páginas públicas (carro e vendedor)
    return nodeApi(req, res).catch((e) => { console.error(e); if (!res.headersSent) { res.writeHead(500); res.end(); } });
  }
  if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405, SECURITY_HEADERS); return res.end(); }
  try { serveStatic(res, decodeURIComponent(pathname)); }
  catch { res.writeHead(400, SECURITY_HEADERS); res.end(); }
});

// Liga à base de dados antes de aceitar pedidos, para falhar logo se estiver mal configurada.
db().then((d) => {
  server.listen(config.port, () => console.log(`${config.standName} em http://localhost:${config.port} (base de dados ${d.kind})`));
  // Rotina diária (na Vercel é o agendador que a chama, ver vercel.json).
  const daily = () => runDaily().catch((e) => console.error('rotina diária:', e.message));
  daily(); setInterval(daily, 24 * 3600 * 1000).unref();
}).catch((e) => { console.error('Não foi possível abrir a base de dados:', e.message); process.exit(1); });
