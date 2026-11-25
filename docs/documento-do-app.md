# Stand Estoque — Documento do app

Versão 1.1 do documento · 13/11/2026 · Estado: V1 construída e publicada (aprovação do proprietário em 13/11/2026)

"Stand Estoque" é um nome de trabalho. O nome final é decisão do proprietário.

---

## 1. Resumo

Hoje o estoque de carros do stand é gerido num grupo de WhatsApp. A informação perde-se na conversa, dois vendedores podem negociar o mesmo carro sem saber, e os documentos dos compradores circulam em mensagens.

O app substitui o grupo por um sítio único onde:

- o **proprietário** publica os carros, trata dos financiamentos com o banco e vê os números do stand;
- os **vendedores** registam leads, abrem clientes com a documentação e ligam cada cliente a um carro;
- o carro fica **travado** assim que é ligado a um cliente, e só volta a ficar disponível se o financiamento for reprovado ou a venda cair.

Âmbito: **um stand, em Portugal**. Moeda em euros, português de Portugal, documentos sujeitos ao RGPD.

---

## 2. Perfis e permissões

| Ação | Proprietário | Vendedor |
|---|---|---|
| Ver o estoque completo | Sim | Sim |
| Cadastrar e editar carros, fotos, datas e situação | Sim | Não |
| Criar leads e abrir clientes | Sim | Sim |
| Ver dados e documentos de um cliente | Todos | Os seus e os que lhe forem liberados |
| Subir documentos de um cliente | Todos | Os seus e os que lhe forem liberados |
| Ligar um cliente a um carro disponível | Sim | Sim (os seus clientes) |
| Desfazer a ligação antes do envio ao banco | Sim | Sim (os seus clientes) |
| Atualizar o status do financiamento | Sim | Só nos clientes que lhe forem liberados |
| Definir a data de entrega e marcar como entregue | Sim | Não |
| Libertar um carro travado | Sim, com motivo | Não |
| Liberar um cliente a outro vendedor | Sim | Não |
| Ver o dashboard | Stand inteiro | Só os seus números |
| Criar, desativar e repor a palavra-passe de vendedores | Sim | Não |

O proprietário tem acesso total. Pode existir mais de um utilizador com perfil de proprietário.

---

## 3. Carro

### 3.1 Dados

Marca, modelo, versão, ano, combustível, caixa, cor, matrícula, número de chassis, quilometragem, preço sugerido, observações e fotografias (até 20, com 11 fotografias padrão). O preço do carro é o sugerido pelo proprietário; cada vendedor pode definir o seu preço, que é o que aparece na página pública dele. Os documentos do carro (compra, importação, matrícula) só são vistos pelo proprietário.

### 3.2 Situação (onde o carro está)

| Situação | Significado |
|---|---|
| Em transporte | Translado até ao stand |
| Em preparação | Pintura, revisão e restantes trabalhos |
| Pronto para entrega | Já pode ser entregue |
| Entregue | Entregue ao comprador |

A situação é alterada pelo proprietário. Passa a "Pronto para entrega" automaticamente quando chega a data "disponível para entrega em", ou antes, se o proprietário a marcar. "Entregue" resulta sempre da entrega de uma venda.

### 3.3 Disponibilidade comercial (se pode ser vendido)

A disponibilidade é independente da situação. Um carro em transporte já pode ser vendido.

| Estado | Quando |
|---|---|
| Disponível | Desde o cadastro, sem cliente ligado |
| Em financiamento | Um cliente foi ligado ao carro; está travado para esse vendedor |
| Vendido | Financiamento aprovado ou venda a pronto fechada |
| Entregue | Carro entregue |

### 3.4 Datas

| Data | Papel |
|---|---|
| Previsão de chegada | Informativa. O carro já está à venda. |
| Disponível para entrega em | Data mínima de entrega. A venda pode fechar antes, mas a entrega só acontece a partir desta data. |

---

## 4. Lead e cliente

Lead e cliente são a mesma ficha em duas fases.

### 4.1 Lead

Criado pelo vendedor com o mínimo: **nome, telefone, e-mail**. Fica na carteira do vendedor.

### 4.2 Cliente

O vendedor "abre o cliente" a partir do lead e completa os dados pessoais e a documentação.

| Campo | Formato |
|---|---|
| Nome | Texto |
| Telefone | Texto |
| E-mail | Texto |
| Tipo de habitação | Lista: própria, arrendada, de familiares, outra |
| Anos em Portugal | Número |
| Anos na empresa | Número |
| Tipo de contrato de trabalho | Lista: sem termo (efetivo), a termo, temporário, independente, reformado, outro |
| Valor da renda | Euros (ver decisão pendente 12.1) |
| Valor de entrada máxima | Euros |
| Valor de prestação máxima | Euros |
| Segundo titular | Sim / Não |

### 4.3 Documentos

| Documento | Obrigatório | Ficheiros |
|---|---|---|
| Identidade | Sim | 1 a 2 (frente e verso) |
| 3 últimos recibos de vencimento | Sim | 1 a 4 |
| NIB | Sim | 1 |
| Comprovativo de morada (fatura) | Sim | 1 |
| Contrato de trabalho | Não | 1 |
| Declaração de efetividade | Não | 1 |
| IRS | Não | 1 |
| Mapa CRC do Banco de Portugal | Não | 1 |

Formatos aceites: PDF e fotografia (JPG, PNG, HEIC). Tamanho máximo de 15 MB por ficheiro.

A ficha mostra uma lista de verificação com o que já foi entregue e o que falta.

### 4.4 Segundo titular

- Ao marcar "Sim", abre-se uma segunda ficha ligada à primeira, com os mesmos dados pessoais e a mesma lista de documentos.
- "Valor de entrada máxima" e "Valor de prestação máxima" são do negócio e ficam só no primeiro titular.
- Os dois titulares seguem juntos: ligam-se ao mesmo carro, são arquivados juntos e reutilizados juntos.
- Se o vendedor mudar para "Não", a ficha do segundo titular é desligada, mas os dados não são apagados na hora.

---

## 5. Processo de venda

O processo nasce quando um cliente é ligado a um carro.

### 5.1 Condições para ligar

- O carro está "Disponível".
- O cliente não está ligado a outro carro.
- Todos os documentos obrigatórios estão entregues, do primeiro titular e do segundo, quando existir.

### 5.2 Estados do processo

| Estado | Quem coloca | O que acontece |
|---|---|---|
| A aguardar envio ao banco | Automático, ao ligar | Carro travado. Processo entra na fila do proprietário. |
| Em trâmite para o banco | Proprietário | Documentação enviada ao banco. |
| Em análise | Proprietário | Banco a analisar. |
| Em aprovação | Proprietário | Fase final no banco. |
| Aprovado | Proprietário | Exige data de entrega. Carro passa a "Vendido". |
| Reprovado | Proprietário | Exige motivo da recusa. Carro é libertado. |
| Entregue | Proprietário | Carro passa a "Entregue". Processo arquivado. |
| Cancelado | Vendedor (antes do envio) ou proprietário | Carro é libertado. Motivo registado. |

Nos clientes liberados a outro vendedor, esse vendedor também pode alterar os estados do banco.

Venda a pronto pagamento: segue o mesmo fluxo e trava o carro da mesma forma. O proprietário passa diretamente de "A aguardar" para "Aprovado" (venda fechada).

### 5.3 Regras

1. **Um processo ativo por carro.** Enquanto houver cliente ligado, nenhum outro vendedor consegue ligar um cliente a esse carro.
2. **Trava atómica.** Se dois vendedores tentarem ligar ao mesmo carro no mesmo instante, só um consegue; o outro recebe aviso de que o carro acabou de ser reservado.
3. **Data de entrega.** Nunca anterior a "disponível para entrega em".
4. **Reprovação.** O carro volta a "Disponível" para todos. O cliente e os documentos continuam com o mesmo vendedor.
5. **Troca de veículo.** O vendedor liga o cliente a outro carro disponível, sem subir documentos de novo. É um novo processo; o anterior fica no histórico.
6. **Desfazer a ligação.** O vendedor pode desfazer enquanto o processo está "A aguardar envio ao banco". Depois disso, só o proprietário liberta o carro.
7. **Processos parados.** O proprietário vê um alerta nos processos sem movimento há mais de 3 dias. Não há libertação automática.

---

## 6. Arquivo e retenção de documentos

| Situação | O que acontece |
|---|---|
| Carro entregue | Processo e documentos arquivados junto com o carro "Entregue". |
| Financiamento reprovado | Processo arquivado. Documentos mantidos na ficha do cliente, reutilizáveis. |
| Venda cancelada | Igual à reprovação. |

- O prazo é de **6 meses**, contados da data de entrega, reprovação ou cancelamento.
- Arquivado significa: fora das listas do dia a dia, só para consulta, sem edição.
- Se o cliente for ligado a um novo carro dentro do prazo, os documentos voltam a estar ativos e o prazo recomeça quando esse novo processo fechar.
- **Ao fim dos 6 meses os ficheiros são apagados de forma definitiva.** O registo da venda permanece (carro, vendedor, datas, estado), sem documentos nem dados financeiros do cliente.
- Uma rotina diária faz esta limpeza e regista o que apagou.

---

## 7. Liberação de acesso entre vendedores

- O proprietário pode liberar um cliente específico de um vendedor a outro vendedor.
- O vendedor liberado pode ver os dados e documentos, subir novos documentos e atualizar o estado no banco.
- A venda continua a contar para o vendedor original.
- O proprietário pode retirar a liberação a qualquer momento.
- Cada liberação e cada retirada ficam no histórico, com autor e hora.

---

## 8. Dashboard

Calculado em tempo real, com filtro por período.

**Proprietário**

- Vendas por vendedor: quantidade e valor.
- Carros por situação e por disponibilidade.
- Funil de financiamento: quantos processos em cada estado.
- Taxa de aprovação e de reprovação, com os motivos de recusa mais frequentes.
- Entregas previstas nos próximos dias.
- Processos parados há mais de 3 dias.
- Histórico de carros vendidos por cada vendedor.
- Ranking de vendedores, meta mensal (carros por vendedor) e comissões: a pagar (vendas entregues), previstas (aprovadas, por entregar) e pagas.

**Vendedor**

- Os mesmos indicadores, limitados aos seus clientes e processos.
- Leads por converter e clientes com documentação incompleta.

---

## 9. Histórico

Todas as ações relevantes ficam registadas com autor e hora: criação e edição de carros, mudança de situação e datas, ligação e desligação de clientes, mudanças de estado, envio e remoção de documentos, liberações de acesso, libertação de carros e limpezas automáticas.

---

## 10. Arquitetura

### 10.1 Visão geral

> **Como ficou construído (V1):** o app corre na Vercel (interface estática + uma função para a API, em Dublin) com base de dados Postgres no Supabase (Irlanda), em vez de um servidor único com SQLite. As fotografias e os documentos ficam na base de dados, e a rotina diária é chamada pelo agendador da Vercel. O desenho abaixo é o do planeamento inicial.

```
Telemóvel / computador (navegador ou app instalado)
        │  HTTPS
        ▼
Servidor único (Node.js)
 ├─ Interface web (ecrãs e dashboard)
 ├─ API (regras de negócio e permissões)
 ├─ Rotina diária (arquivo, limpeza dos 6 meses, alertas)
 ├─ Base de dados (SQLite, um ficheiro)
 └─ Pasta de ficheiros (documentos e fotografias, fora do acesso público)
        │
        ▼
Cópia de segurança diária (base de dados + ficheiros) para armazenamento externo
```

Um processo, uma base de dados e uma pasta, sem serviços de terceiros.

### 10.2 Camadas

| Camada | Tecnologia | Papel |
|---|---|---|
| Interface | Web app instalável (PWA), pensada para telemóvel | Estoque, leads e clientes, processos, dashboard |
| API | Node.js | Toda a regra é validada no servidor, nunca só no ecrã |
| Dados | SQLite | Utilizadores, carros, clientes, processos, histórico |
| Ficheiros | Disco do servidor, com nomes aleatórios | Entregues só depois de verificada a permissão |
| Rotina diária | Tarefa agendada no próprio servidor | Arquiva, apaga documentos vencidos, assinala processos parados |

### 10.3 Modelo de dados

| Tabela | Guarda |
|---|---|
| Utilizadores | Nome, e-mail, telefone, fotografia de identificação, palavra-passe (hash), perfil, ativo |
| Definições | Dados do stand: nome, NIF, morada, telefone, e-mail |
| Sessões | Sessões de início de sessão |
| Carros | Dados, situação, datas, processo ativo |
| Fotografias | Fotografias de cada carro |
| Clientes | Lead ou cliente, dados pessoais, vendedor responsável, ligação ao segundo titular |
| Documentos | Ficheiros por cliente e por tipo, quem enviou, data de expiração |
| Processos | Cliente + carro + vendedor, estado, motivo da recusa, data de entrega |
| Liberações | Cliente liberado a outro vendedor, por quem e quando |
| Histórico | Quem fez o quê e quando |

### 10.4 Segurança

- Palavras-passe guardadas com hash forte (scrypt).
- Sessão por cookie protegido; tráfego só por HTTPS.
- Limite de tentativas de início de sessão.
- Cada pedido de documento confere se o utilizador é proprietário, vendedor responsável ou vendedor liberado.
- Upload restrito a PDF e imagens, com tamanho máximo.
- Documentos servidos de forma isolada, para um ficheiro malicioso não correr no app.

### 10.5 Alojamento

- Um servidor pequeno (cerca de 5 € por mês), com domínio próprio e HTTPS.
- Cópia de segurança diária para fora do servidor.
- A criação da conta de alojamento e a publicação são passos do proprietário.

### 10.6 Limites

- Serve um stand. Para vários stands seria preciso separar os dados por empresa e passar a base de dados para Postgres.
- Não há app nas lojas (App Store, Google Play); instala-se a partir do navegador.

---

## 11. Fases

| Fase | Conteúdo |
|---|---|
| V1 | Tudo o que está neste documento. |
| V2 | Avisos por WhatsApp ou e-mail (carro chegou, aprovado, reprovado, entrega amanhã). Exportação do dashboard. |
| V3 | Só se virar produto para vários stands: multiempresa e planos. |

---

## 12. Decisões pendentes

> Com a aprovação de 13/11/2026 para construir os restantes módulos, as propostas 12.1 a 12.5 foram adotadas tal como estão na tabela. O proprietário pode rever qualquer uma.

| N.º | Decisão | Proposta |
|---|---|---|
| 12.1 | "Valor da renda" é a renda da casa ou o rendimento mensal do cliente? | Dois campos: "Rendimento mensal líquido" e "Renda ou prestação da casa". |
| 12.2 | Fim dos 6 meses: apagar ou só bloquear os documentos? | Apagar, por causa do RGPD. |
| 12.3 | Ligar ao carro exige todos os documentos obrigatórios? | Sim, dos dois titulares. |
| 12.4 | O proprietário vê os leads antes de serem ligados a um carro? | Sim, tem acesso total. |
| 12.5 | Consentimento RGPD do cliente | Registar na ficha que o cliente autorizou o tratamento dos dados, com data. |
| 12.6 | Nome do app e identidade visual | Por definir. |
