# Replika CRM v2 — Kommo | levantamento funcional

Cópia do mapa de recon de 19/12/2026 (pasta do projeto, `replica/kommo/recon.md`), base da [especificação de paridade](spec.md) e do [inventário](features.csv). Só fontes públicas. O texto abaixo está como foi aprovado; mudanças de escopo vão na spec.


Escopo: réplica fiel de todas as funcionalidades e fluxos do Kommo, sem mudanças (melhorias só depois). Começando pelo ciclo principal, vender pelo WhatsApp: caixa de entrada de conversas, funil de vendas em quadro (kanban), ficha do lead, tarefas, automações por etapa (Funil Digital + Salesbot) e agente de IA que responde e qualifica.
Para: produto SaaS para pequenas empresas brasileiras (lojas, clínicas, pousadas, prestadores de serviço) e uso próprio.
Data: 2026-12-19
Método: só fontes públicas (site, central de ajuda, docs de API públicas). Nada de código, API privada ou login em conta de terceiros.

## Fontes

| # | fonte | URL | o que deu |
| --- | --- | --- | --- |
| 1 | visão geral do produto | https://www.kommo.com/product-overview/ | áreas do produto, visões (funil, lista, inbox), IA, broadcast |
| 2 | interface / menu | https://support.kommo.com/docs/kommo-interface | menu lateral: Funis, Comunicação, Tarefas, Listas, IA e Automações, Insights, Configurações |
| 3 | planos | https://support.kommo.com/docs/kommo-subscription-plans-overview | o que cada plano libera (mostra o que vale dinheiro) |
| 4 | modelo de dados (API pública) | https://developers.kommo.com/docs/subject-area | entidades e relações |
| 5 | gatilhos do Funil Digital | https://support.kommo.com/docs/set-up-digital-pipeline-triggers | lista de ações automáticas por etapa |
| 6 | página do WhatsApp | https://kommo.com/whatsapp/ | posicionamento "CRM de WhatsApp com IA" |
| 7 | preços | https://www.kommo.com/blog/kommo-pricing/ | faixas de preço por usuário |

## Ciclo principal

O cliente manda mensagem no WhatsApp, vira um lead no funil, o vendedor (ou o bot/IA) conversa dentro do CRM e empurra o lead de etapa até fechar a venda.

## Telas

| ID | tela | como chega | para que serve | componentes | estados |
| --- | --- | --- | --- | --- | --- |
| S01 | Cadastro / login | /login | entrar, teste grátis | formulário, Google | vazio, erro |
| S02 | Onboarding | primeiro acesso | conectar WhatsApp, criar funil, convidar equipe | stepper, QR code | passo a passo, falha de conexão |
| S03 | Funil (kanban) | menu Funis | ver todos os leads por etapa, arrastar | colunas, cartões, filtro, busca, total R$ por coluna | vazio, cheio, arrastando |
| S04 | Lista de leads | Funis > visão lista | tabela com filtros e ações em massa | tabela, filtros, seleção múltipla | vazio, filtrado |
| S05 | Ficha do lead | clicar num cartão | campos à esquerda, histórico + chat à direita | campos, tags, contato, feed, caixa de mensagem, tarefa | novo, com conversa |
| S06 | Caixa de entrada | menu Comunicação | todas as conversas de todos os canais | lista de chats, não respondidos, chat, modelos | sem chats, não lidos |
| S07 | Contatos e empresas | menu Listas | base de contatos | tabela, importar CSV | vazio, cheio |
| S08 | Ficha do contato | clicar num contato | dados, leads ligados, histórico | campos, feed | - |
| S09 | Tarefas | menu Tarefas | lista e calendário de tarefas do dia | lista, calendário, atrasadas | vazio, atrasadas |
| S10 | Funil Digital | Funis > Automatizar | gatilhos por etapa (bot, tarefa, mudar etapa, webhook...) | colunas de etapas, blocos de gatilho | sem gatilhos |
| S11 | Editor de Salesbot | IA e Automações | montar o robô em blocos | canvas de fluxo, blocos (mensagem, pergunta, botões, condição, ação) | rascunho, ativo |
| S12 | Agente de IA | IA e Automações | ensinar a IA (base de conhecimento, tom, regras, quando passar para humano) | textos, upload, teste ao vivo | sem base, treinado |
| S13 | Transmissões | Comunicação | disparo em massa por segmento | segmento, modelo, agendamento, relatório | rascunho, enviado |
| S14 | Painel | menu Insights | números do dia: leads, vendas, tempo de resposta | widgets, gráficos | sem dados |
| S15 | Relatórios | Insights | ganho/perdido, atividade da equipe, metas | tabelas, gráficos | - |
| S16 | Usuários e permissões | Configurações | convidar equipe, papéis | tabela, matriz de permissões | - |
| S17 | Campos, etapas e tags | Configurações | personalizar o CRM | editor de campos, etapas | - |
| S18 | Canais e integrações | Configurações | WhatsApp, Instagram, formulário web, botão de chat | cartões de canal, status | conectado, caiu |
| S19 | Modelos de mensagem | Configurações | respostas prontas e modelos aprovados do WhatsApp | lista, editor | - |
| S20 | Formulário web / botão de chat | site do cliente | captar lead fora do WhatsApp | formulário, widget | - |
| S21 | Chat interno da equipe | Comunicação | conversar entre colegas | chat | - |
| S22 | Plano e cobrança | Configurações | assinatura do SEU SaaS | planos, pagamento (Pix/cartão) | teste, ativo, vencido |

## Fluxos

```
F01 Cliente novo chama no WhatsApp e vira lead
    (WhatsApp) -> lead entra em "Entrada" no S03 -> vendedor abre S05 -> responde no chat
    cliques no caminho feliz: 2
    borda: número já é contato, dois vendedores respondem ao mesmo tempo, mensagem fora do horário

F02 Vendedor leva o lead até a venda
    S03 -> arrasta cartão de etapa -> S05 preenche valor -> "Ganho" ou "Perdido" (com motivo)
    cliques: 3
    borda: campo obrigatório vazio ao mudar etapa

F03 Gestor automatiza uma etapa
    S10 -> "+" na etapa -> escolhe Salesbot ou tarefa -> salva
    cliques: 4
    borda: lead que já estava na etapa (aplicar ou não)

F04 IA atende de madrugada e qualifica
    (WhatsApp) -> S12 agente responde -> preenche campos -> move etapa -> cria tarefa para o vendedor
    cliques: 0 (automático)
    borda: pergunta que a IA não sabe -> passa para humano

F05 Disparo em massa para clientes antigos
    S13 -> escolhe segmento -> escolhe modelo aprovado -> agenda -> vê relatório
    cliques: 5
    borda: modelo recusado pela Meta, número bloqueado

F06 Empresa nova configura a conta
    S01 -> S02 (QR ou API oficial) -> cria etapas -> convida equipe
    cliques: ~8

F07 Dono vê como está o mês
    S14 -> S15
```

## Componentes

| componente | variações | estados | onde |
| --- | --- | --- | --- |
| Cartão de lead | com/sem tarefa, atrasado | normal, arrastando, selecionado | S03 |
| Coluna de etapa | normal, Ganho, Perdido, Entrada | vazia, cheia | S03, S10 |
| Bolha de chat | cliente, equipe, bot, IA, nota interna | enviando, entregue, lido, erro | S05, S06 |
| Caixa de mensagem | texto, áudio, arquivo, modelo, resposta da IA | normal, fora da janela de 24h | S05, S06 |
| Feed de histórico | mensagem, nota, tarefa, mudança de etapa | - | S05, S08 |
| Campo personalizado | texto, número, lista, data, R$ | editando, obrigatório vazio | S05, S17 |
| Tag | cores | - | S03, S05 |
| Bloco de fluxo (bot) | mensagem, pergunta, botões, condição, ação, IA | - | S11 |
| Tabela com filtros | - | vazia, carregando | S04, S07, S16 |
| Modal, toast, menu lateral, botão, input | padrão | padrão | todas |

## Modelo de dados inferido

```
Conta (workspace)  id, nome, plano, status_assinatura
                   evidência: fonte 4, fonte 3. confiança: alta
Usuario      id, conta_id, nome, email, papel, permissões
             evidência: S16, fonte 4. confiança: alta
Funil        id, conta_id, nome, ordem (até 10 por conta no original)
Etapa        id, funil_id, nome, cor, ordem, tipo (normal | entrada | ganho | perdido)
             evidência: fonte 4 (3 etapas de sistema). confiança: alta
Lead         id, conta_id, funil_id, etapa_id, responsavel_id, nome, valor, origem,
             tags, campos_custom (json), motivo_perda, criado_em, fechado_em
             evidência: S03, S05, fonte 4. confiança: alta
Contato      id, conta_id, nome, telefone (único), email, empresa_id, campos_custom
Empresa      id, conta_id, nome, campos_custom
LeadContato  lead_id, contato_id, principal (bool)   (n-n)
Canal        id, conta_id, tipo (whatsapp_cloud | whatsapp_qr | instagram | form | widget), status, credenciais
Conversa     id, conta_id, canal_id, contato_id, lead_id, status (aberta | fechada), nao_respondida, janela_24h_ate
Mensagem     id, conversa_id, direcao (in | out), autor (cliente | usuario | bot | ia), tipo (texto | audio | imagem | doc | modelo), conteudo, status_entrega
Nota         id, entidade (lead | contato | empresa), entidade_id, autor_id, texto
Tarefa       id, conta_id, lead_id?, contato_id?, responsavel_id, tipo, prazo, feita, resultado
Gatilho      id, etapa_id, acao (salesbot | tarefa | mudar_etapa | tag | webhook | email | campo | responsavel), regra_execucao, config (json)
             evidência: fonte 5. confiança: alta
Bot          id, conta_id, nome, fluxo (json), ativo
AgenteIA     id, conta_id, instrucoes, base_conhecimento, regras_transferencia, ativo
             confiança: média (palpite sobre a estrutura)
Transmissao  id, conta_id, segmento (json), modelo_id, agendado_para, stats
ModeloMensagem id, conta_id, nome, texto, aprovado_meta (bool)
Evento       id, entidade, entidade_id, tipo, dados (json), criado_em   (histórico do feed)
```

Relações: Conta 1-n Usuario, Funil, Lead, Contato. Funil 1-n Etapa. Etapa 1-n Lead e 1-n Gatilho. Lead n-n Contato. Contato n-1 Empresa. Contato 1-n Conversa 1-n Mensagem. Lead 1-n Tarefa, Nota, Evento.

## Matriz de funcionalidades

Ver `features.csv`. Must: 18, should: 12, could: 12, skip: 4.

## Fora do escopo (não dá ou não deve ser copiado)

- Marca, nome, logo, cores e textos do Kommo. O clone terá marca própria (replica-brand).
- O marketplace de 100+ integrações de parceiros e a rede de parceiros.
- Os dados e clientes do Kommo.
- O "WhatsApp oficial" não é algo que se copia: é a API da Meta (Cloud API), com custo por conversa e aprovação de modelos. O clone usa a mesma API, com conta própria.

## Tamanho

Telas 22, fluxos 7, entidades 17.
Partes difíceis:
1. Conexão com o WhatsApp: API oficial da Meta (estável, paga, precisa de aprovação) ou via QR code (rápida, mas não oficial e com risco de banimento do número).
2. Tempo real: chat e kanban atualizando ao vivo para toda a equipe.
3. Agente de IA confiável: responder só o que sabe, preencher campos, passar para humano na hora certa.
4. Editor visual de Salesbot (canvas de blocos).
5. Multiempresa (cada cliente do SaaS isolado) + cobrança recorrente.

Tamanho: L (um trimestre) para a réplica inteira. Ordem de construção: primeiro o ciclo principal (S01-S06, S09, S12, S18, S22), depois automações (S10, S11, S13), depois relatórios e o resto. Tudo fica salvo na nuvem (pasta do projeto e, no build, repositório GitHub), nada no PC.
