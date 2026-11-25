# Stand Estoque — UI/UX

Versão 1.0 do documento · 13/11/2026 · Acompanha o `documento-do-app.md`

---

## 1. Princípios

1. **Telemóvel primeiro.** Os vendedores vêm do WhatsApp e usam o app no stand, de pé, com uma mão. O computador é o ecrã secundário, sobretudo para o proprietário.
2. **O estado vê-se sem abrir.** Em qualquer lista, cada carro e cada cliente mostram o seu estado com cor e texto.
3. **Uma ação principal por ecrã.** Um botão em destaque; o resto fica secundário.
4. **O app diz o que falta.** Em vez de bloquear sem explicar, mostra a lista do que falta para avançar.
5. **Nada de surpresa em ações sérias.** Travar, libertar, reprovar e apagar pedem confirmação e, quando se aplica, motivo.
6. **Menos escrita.** Listas de escolha, teclado numérico em valores, câmara direta no envio de documentos.

---

## 2. Navegação

### 2.1 Vendedor (barra inferior no telemóvel)

| Separador | Conteúdo |
|---|---|
| Estoque | Lista de carros |
| Clientes | Leads e clientes da sua carteira |
| Processos | Os seus processos e o estado no banco |
| Painel | O seu dashboard |
| Conta | Perfil (fotografia, nome, telefone), palavra-passe e sair |

### 2.2 Proprietário (menu flutuante: em baixo no telemóvel, em cápsula no topo no computador, com doca de atalhos à esquerda)

| Separador | Conteúdo |
|---|---|
| Painel | Dashboard do stand (ecrã inicial) |
| Estoque | Lista de carros, com cadastro e edição |
| Financiamentos | Fila de processos por estado |
| Clientes | Todos os leads e clientes |
| Mais | Vendedores, liberações de acesso, definições, conta |

### 2.3 Mapa de ecrãs

```
Entrar
 ├─ Estoque ── Carro ── Ligar cliente
 │                  └─ Editar carro (proprietário)
 ├─ Clientes ── Novo lead
 │           └─ Cliente ── Dados pessoais
 │                      ├─ Documentos (1.º titular / 2.º titular)
 │                      └─ Ligar a um carro
 ├─ Processos / Financiamentos ── Processo ── Mudar estado (proprietário)
 ├─ Painel
 └─ Mais ── Vendedores ── Liberações ── Definições ── Conta
```

---

## 3. Ecrãs

### 3.1 Entrar

- E-mail e palavra-passe, botão "Entrar".
- Erro genérico: "E-mail ou palavra-passe incorretos."
- Sem registo público. As contas são criadas pelo proprietário.

### 3.2 Estoque

```
┌──────────────────────────────────┐
│ Estoque                    [+]   │  [+] só para o proprietário
│ [ Procurar marca, modelo… ]      │
│ (Todos)(Disponíveis)(Em financ.) │  filtros em linha, com contagem
│ (Vendidos)(Entregues)            │
├──────────────────────────────────┤
│ ┌──────┐ BMW 320d Pack M         │
│ │ foto │ 2021 · 68 000 km        │
│ └──────┘ 28 900 €                │
│ ● Disponível   · Em transporte   │
│ Chega 22/11 · Entrega a partir   │
│ de 02/12                         │
├──────────────────────────────────┤
│ ┌──────┐ Audi A3 Sportback       │
│ │ foto │ 2020 · 81 000 km        │
│ └──────┘ 21 500 €                │
│ ● Em financiamento · Ana Silva   │
│ Pronto para entrega              │
└──────────────────────────────────┘
```

- Cada cartão mostra duas etiquetas: disponibilidade (com cor) e situação.
- Carro travado mostra o nome do vendedor que o tem.
- Ordenação padrão: disponíveis primeiro, depois por data de chegada.
- No computador, a lista passa a grelha de 3 colunas.

### 3.3 Carro

- Galeria de fotografias no topo, deslizável.
- Nome, preço e as duas etiquetas de estado.
- Bloco "Datas": previsão de chegada e disponível para entrega em.
- Bloco "Dados": ano, cor, matrícula, quilometragem, observações.
- Bloco "Venda": se houver processo, mostra vendedor e estado. O nome do cliente só aparece a quem tem permissão.
- Histórico do carro.

Botão principal, conforme o caso:

| Quem | Estado do carro | Botão |
|---|---|---|
| Vendedor | Disponível | "Ligar cliente a este carro" |
| Vendedor | Travado por si | "Ver o meu processo" |
| Vendedor | Travado por outro | Sem botão. Texto: "Reservado por Ana Silva." |
| Proprietário | Qualquer | "Editar carro" e, se travado, "Libertar carro" |

### 3.4 Clientes

- Dois separadores: **Leads** e **Clientes**.
- Cada linha: nome, telefone e uma etiqueta.

| Etiqueta | Significado |
|---|---|
| Lead | Só contacto |
| Documentos em falta (3) | Cliente aberto, faltam obrigatórios |
| Pronto para ligar | Documentação completa, sem carro |
| Em financiamento | Ligado a um carro |
| Reprovado | Último processo reprovado; pode ser ligado a outro carro |
| Arquivado | Fora das listas ativas, só consulta |

- Botão principal: "Novo lead".
- O proprietário vê uma coluna extra com o vendedor responsável e pode filtrar por vendedor.

### 3.5 Novo lead

- Três campos: nome, telefone, e-mail.
- Botões: "Guardar lead" e "Guardar e abrir cliente".

### 3.6 Cliente

```
┌──────────────────────────────────┐
│ ← João Pereira                   │
│ ● Documentos em falta (2)        │
│ 912 345 678 · joao@email.pt      │
├──────────────────────────────────┤
│ (Dados) (Documentos) (Histórico) │
├──────────────────────────────────┤
│ 1.º titular │ 2.º titular        │  só aparece com segundo titular
├──────────────────────────────────┤
│ ✓ Identidade              2 fich.│
│ ✓ Recibos de vencimento   3 de 4 │
│ ✗ NIB                 [Adicionar]│
│ ✗ Comprovativo morada [Adicionar]│
│ ─ opcionais ─                    │
│ ○ Contrato de trabalho [Adicionar]
│ ○ Declaração efetividade         │
│ ○ IRS                            │
│ ○ Mapa CRC Banco de Portugal     │
├──────────────────────────────────┤
│ [ Ligar a um carro ]  (inativo)  │
│ Faltam 2 documentos obrigatórios │
└──────────────────────────────────┘
```

**Separador Dados**

- Formulário em blocos: Contacto, Habitação, Trabalho, Negócio (entrada máxima, prestação máxima).
- Interruptor "Segundo titular". Ao ligar, aparece o separador do 2.º titular com os mesmos blocos, exceto "Negócio".
- Guarda automaticamente ao sair de cada campo, com indicação "Guardado".

**Separador Documentos**

- Lista de verificação: obrigatórios em cima, opcionais em baixo.
- "Adicionar" abre a escolha: tirar fotografia, escolher da galeria ou escolher ficheiro.
- Barra de progresso durante o envio.
- Tocar num documento abre a pré-visualização. Remover pede confirmação.
- Aviso de retenção quando aplicável: "Documentos guardados até 14/05/2027."

**Botão "Ligar a um carro"**

- Inativo enquanto faltarem obrigatórios, com a contagem do que falta por baixo.
- Ativo: abre a lista de carros disponíveis.

### 3.7 Ligar cliente a carro

1. Lista de carros disponíveis, com procura.
2. Ecrã de confirmação com o resumo: cliente, carro, preço, data mínima de entrega.
3. Escolha "Financiamento" ou "Pronto pagamento".
4. Texto de aviso: "O carro fica reservado para si e a documentação segue para o proprietário."
5. Botão "Confirmar e reservar".

Se o carro tiver sido reservado entretanto: "Este carro acabou de ser reservado por outro vendedor." e volta à lista.

### 3.8 Processo

- Cabeçalho: carro, cliente, vendedor.
- Linha do tempo com os estados; o atual em destaque.

```
● A aguardar envio ao banco   12/11
● Em trâmite para o banco     13/11
◉ Em análise                  hoje
○ Em aprovação
○ Aprovado
```

- Reprovado mostra o motivo da recusa num bloco vermelho.
- Aprovado mostra a data de entrega num bloco verde.
- Ligação direta à documentação do cliente.
- Histórico do processo.

| Quem | Botão principal |
|---|---|
| Vendedor, antes do envio ao banco | "Desfazer ligação" |
| Vendedor, depois do envio | Sem botão. Só acompanha. |
| Vendedor, processo reprovado | "Ligar cliente a outro carro" |
| Proprietário ou vendedor liberado | "Atualizar estado" |

### 3.9 Atualizar estado (proprietário)

- Folha inferior com os estados possíveis a partir do atual.
- "Aprovado" pede a data de entrega. O calendário não deixa escolher antes da data mínima do carro.
- "Reprovado" pede o motivo da recusa, com atalhos para os mais comuns (taxa de esforço, incidentes no Banco de Portugal, vínculo laboral, documentação insuficiente) e texto livre.
- "Entregue" pede confirmação.

### 3.10 Financiamentos (proprietário)

- Colunas por estado no computador; separadores no telemóvel.
- A primeira coluna, "A aguardar envio ao banco", é a fila de trabalho.
- Cada cartão: carro, cliente, vendedor, dias no estado atual.
- Cartões parados há mais de 3 dias têm marca de alerta.

### 3.11 Painel

**Proprietário**

```
┌───────────┬───────────┬───────────┐
│ Vendidos  │ Valor     │ Aprovação │
│ 14        │ 312 400 € │ 68 %      │
└───────────┴───────────┴───────────┘
[ Este mês ▾ ]

Vendas por vendedor        (barras horizontais)
Funil de financiamento     (barras por estado)
Estoque por situação       (contagem por situação)
Próximas entregas          (lista com data)
Processos parados          (lista com dias parados)
Motivos de recusa          (lista ordenada)
```

- Tocar numa barra abre a lista dos carros ou processos por trás do número.
- "Vendas por vendedor" abre o histórico de carros vendidos por esse vendedor.

**Vendedor**

- Os mesmos blocos, só com os seus números.
- Bloco extra "A fazer": leads por abrir, clientes com documentos em falta, clientes reprovados por religar.

### 3.12 Vendedores e liberações (proprietário)

- Lista de utilizadores com perfil e estado (ativo ou desativado).
- "Novo vendedor": nome, e-mail, palavra-passe inicial.
- Em cada cliente, o proprietário tem a ação "Liberar a outro vendedor", que mostra quem já tem acesso e permite retirar.

---

## 4. Estados e cores

### 4.1 Disponibilidade do carro

| Estado | Cor | Uso |
|---|---|---|
| Disponível | Verde | Pode ser vendido |
| Em financiamento | Âmbar | Travado |
| Vendido | Azul | Aprovado, a aguardar entrega |
| Entregue | Cinzento | Fechado |

### 4.2 Processo

| Estado | Cor |
|---|---|
| A aguardar envio ao banco | Cinzento |
| Em trâmite, em análise, em aprovação | Âmbar |
| Aprovado | Verde |
| Reprovado | Vermelho |
| Entregue | Azul |
| Cancelado | Cinzento |

A cor nunca é o único sinal: cada etiqueta tem sempre o texto do estado.

---

## 5. Componentes

| Componente | Uso |
|---|---|
| Cartão de carro | Listas de estoque e escolha de carro |
| Etiqueta de estado | Ponto de cor + texto |
| Lista de verificação de documentos | Ficha do cliente |
| Linha do tempo | Processo |
| Folha inferior | Ações com poucos campos (atualizar estado, libertar carro) |
| Caixa de confirmação | Ações sem volta |
| Aviso temporário | Confirmação de ações ("Cliente ligado ao carro.") |
| Estado vazio | Listas sem conteúdo, com a ação seguinte |

---

## 6. Estilo visual

- **Tom:** sóbrio e profissional. Fundo claro, texto escuro, uma cor de destaque.
- **Tipografia:** letra do sistema (sem carregar tipos externos). Corpo com 16 px no mínimo.
- **Áreas de toque:** 44 px de altura no mínimo.
- **Cantos e sombras:** cantos suaves, sombras discretas, sem gradientes.
- **Fotografias:** proporção 4:3 nos cartões. Sem fotografia, mostra um ícone de carro.
- **Modo escuro:** acompanha a definição do telemóvel.
- A cor de destaque e o logótipo ficam por definir com a identidade do stand.

---

## 7. Textos

Regras: frases curtas, voz ativa, sem jargão técnico, tratamento formal ("Introduza", "Confirme").

| Situação | Texto |
|---|---|
| Estoque vazio (proprietário) | "Ainda não há carros. Adicione o primeiro." |
| Sem leads | "Ainda não tem leads. Crie o primeiro." |
| Documentos em falta | "Faltam 2 documentos obrigatórios." |
| Ligação feita | "Carro reservado. A documentação seguiu para o proprietário." |
| Carro já reservado | "Este carro acabou de ser reservado por outro vendedor." |
| Data de entrega inválida | "A entrega só é possível a partir de 02/12/2026." |
| Reprovado | "Financiamento reprovado. O carro voltou a ficar disponível e o cliente continua na sua carteira." |
| Libertar carro | "Libertar este carro? A venda é cancelada e o carro volta a ficar disponível." |
| Sem permissão | "Não tem acesso a este cliente." |
| Sem rede | "Sem ligação. Tente de novo." |

---

## 8. Acessibilidade e desempenho

- Contraste mínimo de 4,5:1 no texto.
- Todos os campos com etiqueta visível; erros junto ao campo, em texto.
- Navegável por teclado no computador.
- Fotografias reduzidas antes do envio, para funcionar bem com rede móvel fraca.
- Listas carregam primeiro o texto e depois as imagens.

---

## 9. Fluxos principais

**Vender um carro (vendedor)**

Novo lead → Abrir cliente → Preencher dados → Subir documentos → Ligar a um carro → Acompanhar o estado.

**Tratar um financiamento (proprietário)**

Financiamentos → Abrir processo da fila → Ver documentação → Enviar ao banco → Atualizar estado → Aprovar com data de entrega → Marcar como entregue.

**Recuperar um cliente reprovado (vendedor)**

Clientes → Cliente com etiqueta "Reprovado" → Ligar a um carro → Escolher outro carro → Confirmar. Sem novo envio de documentos.
