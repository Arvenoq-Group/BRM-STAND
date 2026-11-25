'use strict';
// Matriz de permissões do app. É a única fonte da verdade: o servidor decide por aqui
// e o ecrã "Permissões" mostra exatamente esta tabela.
//
// Alcance: 'total' = tudo · 'proprios' = só os seus e os que lhe forem liberados · 'nao' = sem acesso.

const ROLES = { owner: 'Proprietário', seller: 'Vendedor' };
// O super admin (conta da Arvenoq) tem o alcance do proprietário em tudo, mas não aparece
// em nenhuma lista, registo ou ecrã que o stand veja. Não se cria pelo app: só por scripts/super-admin.js.
const SUPER_LABEL = 'Super admin';

const PERMISSIONS = [
  { key: 'users.manage', group: 'Equipa', label: 'Criar, editar e desativar utilizadores', owner: 'total', seller: 'nao' },
  { key: 'users.reset_password', group: 'Equipa', label: 'Repor a palavra-passe de outro utilizador', owner: 'total', seller: 'nao' },
  { key: 'audit.view', group: 'Equipa', label: 'Ver o registo de atividade', owner: 'total', seller: 'nao' },
  { key: 'account.password', group: 'Conta', label: 'Alterar a própria palavra-passe', owner: 'total', seller: 'total' },
  { key: 'account.profile', group: 'Conta', label: 'Alterar o próprio nome, telefone e fotografia', owner: 'total', seller: 'total' },

  { key: 'settings.manage', group: 'Stand', label: 'Alterar os dados do stand nas definições', owner: 'total', seller: 'nao' },

  { key: 'cars.view', group: 'Estoque', label: 'Ver o estoque completo', owner: 'total', seller: 'total' },
  { key: 'cars.manage', group: 'Estoque', label: 'Adicionar e editar carros, fotos, datas e situação', owner: 'total', seller: 'nao' },
  { key: 'cars.release', group: 'Estoque', label: 'Libertar um carro travado', owner: 'total', seller: 'nao' },

  { key: 'clients.create', group: 'Clientes', label: 'Criar leads e abrir clientes', owner: 'total', seller: 'total' },
  { key: 'clients.view', group: 'Clientes', label: 'Ver dados e documentos de clientes', owner: 'total', seller: 'proprios' },
  { key: 'clients.documents', group: 'Clientes', label: 'Enviar documentos de clientes', owner: 'total', seller: 'proprios' },
  { key: 'clients.grant', group: 'Clientes', label: 'Liberar um cliente a outro vendedor', owner: 'total', seller: 'nao' },

  { key: 'processes.link', group: 'Vendas', label: 'Ligar um cliente a um carro disponível', owner: 'total', seller: 'proprios' },
  { key: 'processes.unlink', group: 'Vendas', label: 'Desfazer a ligação antes do envio ao banco', owner: 'total', seller: 'proprios' },
  { key: 'processes.status', group: 'Vendas', label: 'Atualizar o estado do financiamento', owner: 'total', seller: 'proprios', note: 'Vendedor: só em clientes que o proprietário lhe liberou.' },
  { key: 'processes.deliver', group: 'Vendas', label: 'Definir a data de entrega e marcar como entregue', owner: 'total', seller: 'nao' },

  { key: 'commissions.manage', group: 'Painel', label: 'Definir metas e comissões e marcar comissões como pagas', owner: 'total', seller: 'nao' },
  { key: 'dashboard.view', group: 'Painel', label: 'Ver o painel', owner: 'total', seller: 'proprios', note: 'Vendedor: só os seus números.' },
];

const byKey = new Map(PERMISSIONS.map((p) => [p.key, p]));

/** Alcance de uma permissão para um utilizador: 'total', 'proprios' ou 'nao'. */
function scope(user, key) {
  const p = byKey.get(key);
  if (!p) throw new Error(`Permissão desconhecida: ${key}`);
  if (!user) return 'nao';
  return p[user.role === 'superadmin' ? 'owner' : user.role] || 'nao';
}
const can = (user, key) => scope(user, key) !== 'nao';

/** Mapa chave → alcance, enviado ao ecrã para mostrar ou esconder menus e botões. */
function scopesFor(user) {
  const out = {};
  for (const p of PERMISSIONS) out[p.key] = scope(user, p.key);
  return out;
}

module.exports = { ROLES, SUPER_LABEL, PERMISSIONS, scope, can, scopesFor };
