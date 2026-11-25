# BRM stand — próxima sessão

Atualizado em 13/11/2026.

## Onde está

- **Publicado:** https://brm-stand.vercel.app (Vercel, time `brm13`, função em Dublin; Postgres no Supabase, projeto "BRM", Irlanda).
- **V1 completa:** início de sessão e permissões, perfil com fotografia, definições, estoque com fotografias, leads e clientes com documentos e segundo titular, liberações, processos de venda com trava do carro, fila de financiamentos, painel e limpeza automática aos 6 meses.
- **Testes:** `npm test` — 56 a passar (base de dados embutida).
- **Preços e páginas públicas** (14/11/2026): o preço do carro é o sugerido pelo proprietário; cada vendedor define o seu preço por carro. Páginas públicas sem sessão: `/c/<código>` (um carro; a do stand com o preço sugerido e a marca do stand, a do vendedor com o preço e o contacto dele, sem a marca do stand) e `/v/<código>` (todos os carros disponíveis de um vendedor). O botão de WhatsApp abre um popup com "Enviar com link" e "Enviar sem link".
- **Painel com metas e comissões** (13/11/2026): ranking de vendedores, meta mensal, comissão por venda fixada na aprovação, marcação de comissões pagas. Meta e comissão são definidas vendedor a vendedor, em Vendedores → Editar (decisão do dono em 13/11/2026: não há regra geral do stand).
- **Estoque** (13/11/2026): documentos do carro só para o proprietário, 11 fotografias padrão (a da frente é a capa), combustível e caixa, faixa de Reservado/Vendido/Entregue no cartão e botão de WhatsApp (partilha do sistema com a fotografia de capa; no computador abre o WhatsApp com o texto e descarrega a fotografia).
- **Design:** proposta visual 01 (preto, vidro, vermelho) com menu flutuante e movimento, aprovada pelo dono em 13/11/2026.

- **Super admin** (25/11/2026, pedido do dono): perfil acima do proprietário, para a conta da Arvenoq. Tem o acesso do proprietário em tudo, vê e gere os proprietários, e o stand não o vê: fora da lista de utilizadores, do ecrã de permissões, do registo de atividade, do ranking do painel e do nome nos históricos e nas fichas. O proprietário que tente editar ou repor a palavra-passe da conta recebe "Utilizador não encontrado". Não se cria pelo app: `node scripts/super-admin.js <email> [--producao] [--desfazer]`, que recusa se o stand ficasse sem proprietário ativo. Testes em `test/superadmin.test.mjs`.
- **Registo de proprietário com código** (25/11/2026, pedido do dono): página própria em `/registo`, sem ligação a partir do início de sessão. Só abre enquanto houver um código por usar; sem código mostra "Registo indisponível". Só cria proprietários. Vendedores (e outros proprietários) são criados pelo proprietário dentro do app, com o e-mail e uma palavra-passe provisória que a pessoa troca no primeiro acesso. Cada código cria uma única conta de proprietário e vale 7 dias; na base de dados fica só o hash. Só o super admin gera códigos (Vendedores → "Código de proprietário", ou `node scripts/super-admin.js <email> --codigo`). O script aceita promover a super admin quando há um código por usar, mesmo sem outro proprietário.

## Como publicar

`python3 scripts/publicar.py` (lê o token de `.env.local`). Um `git push` **não** publica: a Vercel gratuita não liga repositórios privados de organizações.

## Por fazer

0. ~~**Super admin em produção.**~~ Feito em 25/11/2026: publicado `5d2c184`; `contact@nextwaveia.co` é super admin; apagados os dados de teste (2 carros, 4 fotografias, 2 clientes, 6 documentos, 1 processo e o histórico deles). Ficaram as contas, as definições e o registo de atividade. Foi gerado um código de registo de proprietário, válido até 02/12/2026; o stand fica sem proprietário até o dono da BRM se registar.
1. **Teste do dono em produção.** Nada do que precisa de sessão iniciada foi conferido em produção (só na cópia local): adicionar carro e fotografias, enviar um documento grande pelo telemóvel, ligar cliente a carro, aprovar e entregar.
2. ~~**GitHub.**~~ Feito em 25/11/2026: o repositório `Arvenoq-Group/BRM-STAND` está igual ao publicado (`1cb5555`).
3. **Certificado da base de dados.** Está `PG_SSL_NO_VERIFY=1`; trocar por `DATABASE_CA_CERT` antes de entrarem dados reais de clientes.
4. **Espaço.** Fotografias e documentos ficam na base de dados (500 MB no plano gratuito do Supabase). Decidir se passam para o Supabase Storage.
5. **V2 do documento:** avisos por WhatsApp ou e-mail e exportação do painel.

## Decisões tomadas sem o dono (pode reverter)

- Super admin: o que ele faz continua nos históricos, sem autor (como a limpeza automática); no registo de atividade, as linhas dele não aparecem ao proprietário. Ações antigas da conta, de quando era proprietário, também ficam escondidas.
- Super admin: não conta como proprietário. O stand tem sempre de ter um proprietário ativo próprio.
- Limites conhecidos: se o super admin abrir clientes ou ligar carros em nome próprio, a ficha fica sem vendedor e textos como "Reservado por <nome>" ficam com o nome dele; e criar outro utilizador com o e-mail do super admin dá "Já existe um utilizador com este e-mail".

- "Marca branca" nas páginas do vendedor: sem logótipo, nome ou telefone do stand; só o nome, a fotografia e o telefone do vendedor.
- O valor da venda e a comissão continuam a ser calculados sobre o preço sugerido do carro, não sobre o preço do vendedor.

- Propostas 12.1 a 12.5 do `documento-do-app.md` adotadas como estavam.
- Os documentos só podem ser enviados depois de registado o consentimento do cliente.
- Vendedor liberado: vê, junta documentos e mexe nos estados do banco; não aprova, não entrega, não liga a outro carro.
- Um cliente arquivado (carro entregue) pode voltar a ser ligado a outro carro.
- Comissões: a meta é em número de carros por mês; a comissão é percentagem do preço ou valor fixo por carro; só fica "a pagar" depois de o carro ser entregue; o vendedor vê a sua própria comissão.
