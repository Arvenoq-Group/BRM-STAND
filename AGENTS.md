# AGENTS.md — BRM Automóveis, app de estoque

Regras para qualquer agente que trabalhe nesta pasta. Leia tudo antes de mexer num arquivo.

## O que é

App interno do stand BRM Automóveis (Portugal): estoque de carros, leads e clientes, processos de venda com trava do carro, financiamentos, painel com metas e comissões. Cliente de software da Arvenoq Dev (ORG-16).

- Publicado em https://brm-stand.vercel.app (Vercel, time `brm13`, função em Dublin).
- Base de dados: Postgres no Supabase, projeto "BRM", Irlanda.
- Repositório: `Arvenoq-Group/BRM-STAND` (GitHub, privado).

## Antes de começar

1. Leia `docs/sessions/NEXT-SESSION.md`: o que está feito, o que falta e as decisões tomadas.
2. Leia `docs/PROJECT-STATE.md`: o que espera o dono.
3. Para regras de negócio, leia `docs/documento-do-app.md`. Para a interface, leia `docs/ui-ux.md`.

## Regras

1. **Idioma.** Textos do app, mensagens de erro e documentação do projeto em **português de Portugal** (telemóvel, utilizador, palavra-passe, fotografia, stand). Moeda em euros.
2. **Dados pessoais.** Os documentos dos clientes estão sujeitos ao RGPD. Nunca use dados reais em testes, capturas ou exemplos. `scripts/seed-demo.js` só corre sem `DATABASE_URL`; não contorne isso.
3. **Credenciais.** Ficam só em `.env.local`. Nunca abra, copie ou imprima esse arquivo. `scripts/publicar.py` lê o token sozinho.
4. **Publicar.** `python3 scripts/publicar.py`. Um `git push` não publica: a Vercel gratuita não liga repositórios privados de organizações. Só publique quando o dono pedir.
5. **Git.** Commit só com caminhos explícitos, nunca `git add -A`. O push é sempre do dono.
6. **Testes.** `npm test` (67 testes, base de dados embutida) tem de passar antes de qualquer commit ou publicação. Os testes arrancam o servidor numa porta aleatória e às vezes falham com "O servidor não arrancou"; corra de novo antes de concluir que há erro.
7. **Super admin.** O perfil `superadmin` (conta da Arvenoq) tem o acesso do proprietário e é invisível para o stand. Qualquer lista, registo ou nome novo que mostre utilizadores tem de o esconder a quem não é super admin, com teste em `test/superadmin.test.mjs`. Não se cria pelo app, só por `scripts/super-admin.js`. Os proprietários novos registam-se com um código de uso único que só o super admin gera (`src/owner-codes.js`).
8. **Base de dados.** As tabelas são criadas no primeiro pedido (`src/db.js`). Mudança de esquema tem de ser aditiva: a produção já tem dados.
9. **Design.** Proposta visual 01 (preto, vidro, vermelho, menu flutuante), aprovada em 13/11/2026. As referências estão em `_design/`. Não mude a direção visual sem o dono.
10. **Decisões.** Decisão de produto é do dono. Se tomar uma decisão sem ele, registe-a em "Decisões tomadas sem o dono" no `NEXT-SESSION.md`, para ele poder desfazê-la.
11. **Fecho de sessão.** Atualize `docs/sessions/NEXT-SESSION.md` e `docs/PROJECT-STATE.md` com o que mudou.

## Mapa

| Parte | Onde |
|---|---|
| Interface (HTML, CSS, JS) | `public/` |
| API (função única da Vercel) | `api/index.js` → `src/` |
| Servidor local (porta 7001) | `server.js` |
| Testes | `test/*.test.mjs` |
| Referências visuais | `_design/` |
