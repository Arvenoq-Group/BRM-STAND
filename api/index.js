'use strict';
// Entrada na Vercel: todos os pedidos /api/* chegam aqui (ver vercel.json).
// Os ficheiros de public/ são servidos diretamente pela Vercel.

const { nodeApi } = require('../src/http');

module.exports = (req, res) => nodeApi(req, res);
