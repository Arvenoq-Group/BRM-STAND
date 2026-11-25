---
doc_id: brm-app-de-estoque-project-state
version: 1
status: ativo
last_updated: 2026-11-25
updated_by: Claude (retomada depois da mudança de pasta, fase 3 da ORG-16)
project_name: BRM Automóveis — app de estoque
size: M
phase: 5
phase_since: 2026-11-13
current_module: V1 em produção, à espera do teste do dono
owner: Berg (dono, único aprovador)
language: pt-PT
---

# Estado do projeto — BRM Automóveis, app de estoque

## 1. Esperando o dono

| # | O que precisa do dono | Porquê | Desde |
|---|---|---|---|
| 1 | Testar em produção (depois de o dono da BRM se registar) tudo o que precisa de sessão iniciada: adicionar carro e fotografias, enviar um documento grande pelo telemóvel, ligar cliente a carro, aprovar e entregar | até hoje só foi conferido na cópia local | 2026-11-13 |
| 2 | ~~Push para `Arvenoq-Group/BRM-STAND`~~ FEITO em 2026-11-25 pelo dono (`1cb5555`; local e GitHub iguais) | — | 2026-11-25 |
| 6 | ~~Super admin em produção~~ FEITO em 2026-11-25: publicado (`5d2c184`), `contact@nextwaveia.co` é super admin, dados de teste apagados | — | 2026-11-25 |
| 7 | Entregar ao dono da BRM o endereço https://brm-stand.vercel.app/registo e o código de registo (vale até 02/12/2026). Se expirar, gerar outro em Vendedores → "Código de proprietário" | o stand não tem proprietário até ele se registar | 2026-11-25 |
| 3 | Trocar `PG_SSL_NO_VERIFY=1` por `DATABASE_CA_CERT` | tem de estar feito antes de entrarem dados reais de clientes | 2026-11-13 |
| 4 | Decidir se fotografias e documentos passam para o Supabase Storage | hoje ficam na base de dados, e o plano gratuito tem 500 MB | 2026-11-13 |
| 5 | Passar a Vercel para o plano pago antes de o stand usar o app | o plano gratuito é só para uso não comercial | 2026-11-13 |

## 2. Onde o projeto está

- Fase: 5 (construção). V1 completa e publicada em https://brm-stand.vercel.app.
- Situação numa frase: a V1 está toda construída e publicada, e falta o teste do dono em produção.
- Em 2026-11-25 a pasta foi movida de `brm-stand/` para `empresas/arvenoq-dev/clientes/brm-automoveis/projetos/app-de-estoque/`. Nenhum script usava o caminho antigo.

## 3. Próximo passo

| Tarefa | Quem faz | Entrega | Limites |
|---|---|---|---|
| Teste em produção (§1, item 1) | dono | lista do que falhou | — |
| Corrigir o que o teste encontrar | agente | correção com `npm test` a passar | publica só quando o dono pedir |
| V2: avisos por WhatsApp ou e-mail e exportação do painel | agente, depois de o dono aprovar o âmbito | — | ver `documento-do-app.md` |

## 4. Última validação

Data: 2026-11-25. Corrida por: Claude.

| Comando | Resultado |
|---|---|
| `npm test` | passou (67 de 67, com os 11 do super admin e do registo de proprietário). Antes, 56 de 56. Na primeira corrida um ficheiro falhou com "O servidor não arrancou"; na segunda passou tudo. O teste é instável |

## 5. O que ainda não está provado

- Nenhum fluxo com sessão iniciada foi conferido em produção.
- Envio de documentos grandes pelo telemóvel na rede real.
