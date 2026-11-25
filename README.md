# BRM Automóveis — app de estoque

App interno do stand: estoque de carros, clientes, vendas e financiamentos.

**Estado:** V1 completa — início de sessão, utilizadores e permissões, perfil e definições, estoque com fotografias padrão, documentos do carro e partilha por WhatsApp, leads e clientes com documentos, processos de venda (com a trava do carro), fila de financiamentos, liberações, painel e limpeza automática dos documentos ao fim de 6 meses.

Documentação funcional em `docs/documento-do-app.md` e `docs/ui-ux.md`.

## Como está montado

| Parte | Onde |
|---|---|
| Interface (HTML, CSS, JS) | `public/` — servida diretamente pela Vercel |
| API | `api/index.js` → `src/` — uma função da Vercel |
| Base de dados | Postgres (Supabase ou Neon), via `DATABASE_URL` |
| Servidor local | `server.js` — só para desenvolvimento |

As tabelas são criadas sozinhas no primeiro pedido. Não há passo de migração manual.

## Publicar na Vercel

### 1. Criar a base de dados

No Supabase, crie um projeto numa **região europeia** (por exemplo Frankfurt). Em *Connect*, copie a ligação do **Transaction pooler** (porta 6543) e substitua `[YOUR-PASSWORD]` pela palavra-passe da base de dados.

### 2. Importar o repositório

Na Vercel: *Add New → Project → Import* deste repositório. Não é preciso escolher framework nem comando de build.

### 3. Variáveis de ambiente

Em *Settings → Environment Variables*, antes do primeiro deploy:

| Variável | Valor |
|---|---|
| `DATABASE_URL` | A ligação do passo 1 |
| `SETUP_TOKEN` | Um código longo à sua escolha. É pedido uma única vez, ao criar a conta do proprietário |
| `DATABASE_CA_CERT` | O certificado do Supabase (*Database → Settings → SSL → Download certificate*), colado por inteiro |

Se não quiser configurar o certificado, defina `PG_SSL_NO_VERIFY=1` em vez de `DATABASE_CA_CERT`. A ligação continua cifrada, mas sem confirmar a identidade do servidor; para dados reais de clientes, prefira o certificado.

### 4. Publicar e configurar

Faça o deploy e abra o endereço. O app pede o código de instalação (`SETUP_TOKEN`) e cria a conta do proprietário. A partir daí, cada `git push` para `main` publica uma nova versão.

### Notas

- As fotografias dos carros e os documentos dos clientes ficam guardados na própria base de dados (os documentos em pedaços de 1 MB). O plano gratuito do Supabase tem 500 MB: quando o stand estiver em uso a sério, acompanhe o espaço ou passe os ficheiros para um armazenamento próprio.
- A rotina diária (`crons` em `vercel.json`, às 04:00 UTC) apaga os documentos e os dados financeiros dos clientes 6 meses depois de o último processo fechar. Precisa de `CRON_SECRET` definido nas variáveis de ambiente.

- A função corre em Dublin (`dub1`, em `vercel.json`), para ficar perto da base de dados (Supabase na Irlanda, `eu-west-1`).
- O plano gratuito da Vercel é para uso pessoal e não comercial. Antes de o stand usar o app, passe para o plano pago.
- Nunca corra `scripts/seed-demo.js` contra a base de dados de produção. O script recusa-se a correr quando existe `DATABASE_URL`.

## Correr no computador

Precisa do Node 22.

    npm install
    node scripts/seed-demo.js   # opcional: contas de demonstração
    node server.js              # http://localhost:7001

Sem `DATABASE_URL`, usa uma base de dados Postgres embutida, guardada em `data/`. Para usar um Postgres real, defina `DATABASE_URL`.

## Testes

    npm test

Os testes arrancam o servidor numa base de dados temporária. Para os correr contra um Postgres real, defina `DATABASE_URL` com uma base de dados **vazia e de teste**.

## Variáveis de ambiente

| Variável | Para que serve |
|---|---|
| `DATABASE_URL` | Ligação ao Postgres. Obrigatória na Vercel e em produção |
| `DATABASE_CA_CERT` | Certificado da autoridade do fornecedor da base de dados |
| `PG_SSL_NO_VERIFY=1` | Cifra a ligação sem verificar o certificado |
| `PG_POOL_MAX` | Ligações em simultâneo por instância (padrão 3) |
| `SETUP_TOKEN` | Código exigido na configuração inicial |
| `CRON_SECRET` | Segredo que autoriza a rotina diária (`/api/cron/daily`). Na Vercel é enviado pelo agendador |
| `PORT` | Porta do servidor local (padrão 7001) |
| `DATA_DIR` | Pasta da base de dados embutida (padrão `data/`) |
| `COOKIE_SECURE=1` | Obrigatório em produção fora da Vercel; exige HTTPS |
| `TRUST_PROXY` | Número de proxies de confiança, num servidor próprio |
