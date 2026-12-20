# Replika CRM v2 — paridade com o Kommo (SDD)

Especificação para fechar todas as lacunas entre o Replika (este repositório) e o Kommo. A [especificação v2](../spec-v2.md) e a do [módulo de Marketing](../marketing/spec.md) continuam vigentes. Mudança de escopo muda este documento primeiro. **Aprovada pelo responsável pelo produto em 20/12/2026.** Cada fase começa depois do merge da anterior.

Regra do projeto: réplica fiel ao original; melhorias só depois da paridade. Marca, nome, logo e textos do Kommo não são copiados (recon, "Fora do escopo").

## Base verificada em main, 7bd2835

| Leitura | Consequência para a paridade |
|---|---|
| AGENTS.md, docs/spec-v2.md, docs/marketing/spec.md | Next.js 16 App Router, TypeScript, Supabase com RLS por `account_id`, Vitest junto do módulo, Vercel Pro com cron. Ler `node_modules/next/dist/docs/` antes de escrever código. |
| supabase/migrations 001, 002, 068, 071, 072 | `deals` tem um único `contact_id`, `assigned_to` opcional, `status` open/won/lost e `lost_reason`. O kanban grava `deals` pelo navegador sob RLS (`deal-form.tsx`, `pipeline-board.tsx`), então regras de etapa precisam de trigger no banco. A 072 enfileira cada entrada de etapa em `deal_stage_events`, drenada pelo cron de automações. |
| supabase/migrations 001 (`custom_fields`, `contact_custom_values`), `custom-fields-manager.tsx` | O gerenciador só cria campos `text`. Não há campos no negócio. |
| `src/types/index.ts` (AutomationStepType), `src/lib/automations/{engine,validate,trigger-meta}.ts` | Ações existentes: mensagem, botões, lista, modelo, etiqueta, atribuir conversa, campo do contato, criar negócio, espera, condição, webhook, fechar conversa. Não existem criar tarefa, mudar etapa, mudar responsável do negócio, iniciar robô nem enviar e-mail. |
| `engine.ts`, caso `assign_conversation` | O modo `round_robin` sempre devolve o primeiro perfil da conta (comentário no código). Não há rodízio real. |
| `src/lib/flows/engine.ts` | Fluxos com `trigger_type = 'manual'` existem, mas o início (`startNewRun`) é interno. Nenhuma automação consegue iniciar um robô. |
| `src/lib/ai/{auto-reply,generate,handoff}.ts` | O agente responde e passa para humano pelo marcador `HANDOFF_SENTINEL`, deixando resumo e atribuindo o agente de passagem. Não preenche campo, não move etapa, não cria tarefa. |
| `src/app/api/whatsapp/webhook/route.ts`, `src/lib/channels/inbound.ts` | A primeira mensagem cria contato e conversa sem duplicar e dispara `first_inbound_message`. Não cria negócio. |
| `src/lib/broadcast-audience.ts` | Público: todos, etiquetas, campo personalizado ou CSV. Sem filtro por etapa. |
| `src/components/pipelines/deal-card.tsx`, `src/lib/tasks`, migration 071 | Cartão mostra responsável e pontuação, sem tarefa. `tasks` não tem tipo nem resultado. |
| `src/components/dashboard/*`, `pipeline-analytics.tsx` | Painel com KPIs e mediana de resposta. Sem relatório por vendedor, sem motivos de perda, sem metas. |
| `public/`, `src/app/layout.tsx` | Sem manifest nem service worker. |
| Inventário de migrations até 088 | Numeração com lacunas. Reservar o próximo prefixo livre em main somente na implementação. Rever a RPC de convite (085) para contemplar as novas tabelas. |

A navegação parte deste documento, do [levantamento](recon.md) e do [inventário](features.csv).

## Revisão da lista do Kommo (20/12/2026)

A página "Lacunas do WACRM" listava 42 funções do Kommo: 29 prontas, 8 parciais, 5 ausentes. Conferindo cada tela (S01–S22), fluxo (F01–F07), componente e entidade do recon contra o código, a lista correta tem **45 funções: 27 prontas, 11 parciais, 7 ausentes, 18 lacunas**.

| Mudança | Motivo no recon | Evidência no código |
|---|---|---|
| Nova: vários contatos por negócio (ausente) | Modelo `LeadContato` n-n com principal | `deals.contact_id` único |
| Nova: tipo e resultado da tarefa (parcial) | Entidade `Tarefa` com tipo e resultado | 071 sem essas colunas |
| Nova: indicador de tarefa no cartão (ausente) | Componente "Cartão de lead: com/sem tarefa, atrasado" | `deal-card.tsx` sem tarefa |
| Campos personalizados: pronta → parcial | Componente "Campo: texto, número, lista, data, R$"; campos na ficha do lead | Só `text`, só no contato |
| Transmissão: pronta → parcial | features.csv: "por etapa e tag" | Sem público por etapa |
| Rodízio continua parcial, com defeito | F01 e "distribuição" | `round_robin` fixo no primeiro membro |
| Gatilhos por etapa: faltam também iniciar robô, e-mail e "aplicar aos que já estão" | Fonte 5 e borda de F03 | Ações ausentes em `AutomationStepType` |

Conferidos e mantidos como prontos: mensagem fora do horário (condição de janela de horário em `time-of-day.ts`), status de entrega, janela de 24 h, ficha do contato com negócios (`contact-detail-view.tsx`), cores de etiqueta e de etapa, testar agente ao vivo (`ai-playground.tsx`).

## Objetivo e escopo

Fechar as 18 lacunas para que o ciclo do recon funcione como no original: mensagem no WhatsApp → negócio na etapa Entrada → vendedor ou IA conversa, qualifica e cria tarefa → gatilhos movem o negócio → venda → relatório e meta. Entram todas as linhas `parcial` e `nao` do inventário, inclusive as `could`, porque o pedido é paridade completa. Não entram as quatro linhas `skip`. Não entram mudanças no Marketing (RD Station), que segue a própria spec.

## Requisitos (cada um precisa de teste automático)

| ID | Fase | Função | Recon / CSV | Dado | Quando | Então |
|---|---|---|---|---|---|---|
| RF-KOM-001 | 1 | Lead automático | F01 / L8 | um canal com funil de entrada configurado | chega a primeira mensagem de um número novo, duas vezes em paralelo | existe um único negócio aberto na etapa Entrada, ligado ao contato e à conversa, com origem do canal. |
| RF-KOM-002 | 1 | Etapa Entrada | S03 componente Coluna / L8 | um negócio na Entrada | o agente clica Aceitar ou Recusar | Aceitar move para a primeira etapa normal; Recusar exclui o negócio e mantém contato e conversa, como no original. Negócio já aberto do mesmo contato é reutilizado, sem nova Entrada. |
| RF-KOM-003 | 1 | Gatilho: criar tarefa | S10 F03 / L29 | um gatilho de etapa com tarefa "Ligar em 1 dia útil" para o responsável | o negócio entra na etapa duas vezes pelo mesmo evento | uma única tarefa ligada ao negócio, com prazo calculado e responsável válido. |
| RF-KOM-004 | 1 | Gatilho: mudar etapa | S10 / L29 | uma ação para etapa do mesmo funil | a ação roda | o negócio muda, a 072 registra uma entrada e etapa de outro funil ou de outra conta é rejeitada com log. |
| RF-KOM-005 | 1 | Gatilho: mudar responsável | S10 / L29 | modo fixo ou rodízio | a ação roda | `deals.assigned_to` recebe um membro ativo da conta; membro removido ou leitor gera falha sem troca. |
| RF-KOM-006 | 1 | Gatilho: iniciar robô | S10 S11 / L29 | um fluxo ativo com início manual | o negócio entra na etapa | um único `flow_run` começa para o contato; fluxo inativo ou contato com robô em andamento registra o motivo. |
| RF-KOM-007 | 1 | Aplicar aos que já estão | F03 borda / L29 | três negócios já na etapa | o admin salva o gatilho marcando "aplicar aos atuais" | os três recebem a execução uma vez; sem a marcação, nenhum recebe. |
| RF-KOM-008 | 1 | Rodízio real | F01 / L22 | três agentes ativos, um ausente da conta | chegam seis leads | a distribuição é 2-2-2 entre os ativos, persistida por conta, válida para conversa e negócio, sem repetir sob concorrência. |
| RF-KOM-009 | 1 | IA preenche campos | S12 F04 / L23 | agente com campos permitidos "cidade" e "orçamento" | o cliente informa os dois | os valores gravam uma vez, com tipo validado; campo fora da lista é ignorado. |
| RF-KOM-010 | 1 | IA move etapa | S12 F04 / L23 | regra "qualificado quando orçamento informado → etapa Qualificado" | a condição é atingida | o negócio vai para a etapa, uma só vez, e a ficha mostra que foi a IA. |
| RF-KOM-011 | 1 | IA cria tarefa | F04 / L23 | passagem para humano configurada com tarefa | a IA passa a conversa | uma tarefa com o resumo vai para o responsável do negócio (ou o agente de passagem), com prazo configurado. |
| RF-KOM-012 | 2 | Tipos de campo | S17 componente Campo / L28 | campos número, lista, data e moeda | valor inválido chega pela ficha, API ou automação | 422 sem gravação; válido grava normalizado. Campos `text` antigos continuam iguais. |
| RF-KOM-013 | 2 | Campos no negócio | S05 S17 / L28 | um campo com escopo "negócio" | o agente edita a ficha | o valor fica no negócio, aparece na lista e nos filtros e não vaza para outra conta. |
| RF-KOM-014 | 2 | Campo obrigatório por etapa | F02 / L11 | etapa Proposta exige "valor" | o cartão é arrastado sem valor, ou movido pela API ou automação | a mudança é recusada no banco, o kanban volta o cartão e pede o campo; a automação registra falha. |
| RF-KOM-015 | 2 | Empresas | S07 S08 / L14 | uma empresa com dois contatos | o agente abre a empresa | vê dados, contatos, negócios e histórico; excluir a empresa não exclui contatos. |
| RF-KOM-016 | 2 | Vários contatos por negócio | modelo / L15 | um negócio com contato principal | o agente liga um segundo contato | o negócio lista os dois, um principal; `deals.contact_id` continua sendo o principal para compatibilidade. |
| RF-KOM-017 | 2 | Ficha unificada | S05 / L12 | um negócio com conversa, notas, tarefas e mudanças de etapa | o agente abre o cartão | campos à esquerda; à direita um feed em ordem de tempo e a caixa de mensagem da conversa ligada, com envio e janela de 24 h. |
| RF-KOM-018 | 2 | Tipo e resultado da tarefa | S09 / L17 | tipos Ligação, Reunião, Follow-up e personalizados | o agente conclui a tarefa | o resultado é obrigatório e aparece no feed. |
| RF-KOM-019 | 2 | Indicador no cartão | componente Cartão / L18 | negócios com tarefa atrasada, com tarefa futura e sem tarefa | o quadro carrega | cada cartão mostra o estado e o filtro "sem tarefa" funciona. |
| RF-KOM-020 | 2 | Lista de negócios | S04 / L27 | 5.000 negócios | o agente filtra, seleciona 50 e muda etapa, responsável ou etiqueta | as ações respeitam RF-KOM-014 e permissões e reportam sucesso e falha por linha. |
| RF-KOM-021 | 3 | Ganho e perdido por vendedor | S15 F07 / L34 | ganhos e perdas de dois vendedores no mês | o gestor abre o relatório | vê quantidade, valor e conversão por vendedor, iguais à soma dos negócios. |
| RF-KOM-022 | 3 | Motivos de perda | S15 / L34 | perdas com três motivos | o gestor abre o relatório | vê contagem e valor por motivo no período. |
| RF-KOM-023 | 3 | Metas | S15 / L35 | meta mensal de R$ 50 mil por vendedor | negócios são ganhos | o progresso soma só ganhos do período, no fuso da conta. |
| RF-KOM-024 | 3 | Transmissão por etapa | S13 F05 / L32 | público "etapa Proposta do funil A" | o admin cria a transmissão | entram só contatos com negócio aberto na etapa, sem duplicar contato. |
| RF-KOM-025 | 3 | Onboarding guiado | S02 F06 / L4 | conta nova sem WhatsApp, funil nem equipe | o dono entra pela primeira vez | um passo a passo conecta o número, cria etapas e convida a equipe, pode ser pulado e retomado. |
| RF-KOM-026 | 3 | PWA | L46 | celular Android ou iPhone | o usuário abre o app | dá para instalar, abre em tela cheia e recebe notificação onde o navegador permitir. Sem cache de dados de outra conta. |
| RF-KOM-027 | 3 | Agendamento online | L45 | um vendedor com horários livres | o cliente marca pela página pública | cria contato, negócio na Entrada e tarefa Reunião; o mesmo horário não é vendido duas vezes. |
| RF-KOM-028 | 3 | Gatilho: enviar e-mail | fonte 5 / L29 | uma ação de e-mail na etapa | o negócio entra na etapa | usa o transporte do Marketing; com o envio desligado registra bloqueio e não envia. |

## Requisitos não funcionais

| ID | Contrato |
|---|---|
| RNF-KOM-001 | 5.000 negócios: primeira página da lista e quadro em menos de 2 s no p95 (RNF02 da v2). |
| RNF-KOM-002 | Cada efeito de gatilho, IA e rodízio é idempotente pela chave evento + ação; dois crons concorrentes não duplicam. |
| RNF-KOM-003 | RLS em toda tabela nova; teste com duas contas tentando ler, gravar e referenciar objetos uma da outra por SQL e HTTP. |
| RNF-KOM-004 | Permissões da v2: viewer só lê, agent opera negócios e tarefas, admin configura etapas, campos, gatilhos, metas e IA. Conta somente leitura não grava, nem por cron. |
| RNF-KOM-005 | Textos novos nas quatro línguas de `messages/` (pt, en, es, ko), com pt como referência. Tema e marca do Replika. |
| RNF-KOM-006 | Sem regressão: suites atuais de automations, flows, ai, channels e marketing passam sem alteração de comportamento. |
| RNF-KOM-007 | Logs sem telefone, e-mail, texto de mensagem ou token. |

## Integração e invariantes

- **Entrada (F01).** `pipeline_stages` ganha `kind` (`normal` ou `incoming`); um `incoming` por funil, sempre na posição 0, criado na migração para funis existentes. A configuração do canal (WhatsApp, Instagram, chat do site) guarda o funil de entrada; nulo usa o primeiro funil da conta. A criação acontece na mesma transação que resolve contato e conversa, trancada por conta + contato, reutilizando o único negócio aberto do contato. Formulário de Marketing continua com a regra própria (RF-MKT-009).
- **Ações novas.** Somar a `AutomationStepType`: `create_task`, `move_deal_stage`, `assign_deal`, `start_flow`, `send_email`. Validar em `validate.ts`, executar em `engine.ts`, editar no construtor existente. O contexto carrega `deal_id` quando o gatilho é `deal_stage_entered`; sem negócio, a ação falha com log, sem efeito. `move_deal_stage` passa pela mesma trava de RF-KOM-014. Bloquear ciclo: um gatilho não reentra na mesma etapa pela própria ação dentro da mesma cadeia.
- **Robô.** Expor em `src/lib/flows` uma função pública para iniciar fluxo manual para um contato, reaproveitando `startNewRun` e as regras de concorrência da 052/058.
- **Rodízio.** Tabela de cursor por conta e escopo, avançada com `FOR UPDATE`; elegíveis são membros `agent` ou acima, ativos. Substitui o comportamento atual de `round_robin` sem mudar o formato do passo.
- **IA.** O agente ganha ferramentas estruturadas (não texto livre): `set_field`, `move_stage`, `create_task`, limitadas à lista configurada pelo admin. Cada chamada passa pelos mesmos serviços das ações de automação, com autor "IA" no feed. Falha de validação não interrompe a resposta ao cliente. O marcador de passagem atual continua funcionando.
- **Campos.** `custom_fields` ganha `scope` (`contact` ou `deal`), tipos `text`, `number`, `select`, `date`, `currency` e `field_options` validado por tipo. Valores do negócio em tabela própria. Validação num serviço único usado por ficha, API v1, importação, automação e IA.
- **Obrigatório por etapa.** Lista de campos obrigatórios por etapa; trigger `BEFORE UPDATE OF stage_id` em `deals` recusa com código próprio, traduzido no kanban.
- **Feed.** Projeção somente leitura que une mensagens da conversa ligada, notas, tarefas, eventos de etapa (072) e mudanças de responsável, paginada por cursor de tempo.
- **Contatos e empresas.** `companies` por conta; `contacts.company_id` opcional (o texto `company` antigo é migrado para empresas por nome normalizado e mantido até a fase seguinte). `deal_contacts` n-n com um principal, sincronizado com `deals.contact_id`.
- **Relatórios e metas.** Agregações no servidor por período no fuso da conta, sem dados de outra conta; metas por vendedor e mês.
- **E-mail.** `send_email` usa o EmailTransport do Marketing e as mesmas chaves (`MARKETING_SEND_ENABLED`, `sending_enabled`). Enquanto desligado, só registra bloqueio.

## Arquitetura de dados

Modelo SQL de referência, sem migration executável. Toda tabela nova segue o fragmento comum da spec de Marketing: `id`, `account_id` com FK e `on delete cascade`, `created_at`, `updated_at`, `unique(account_id,id)`, RLS ligada, leitura por `is_account_member`, escrita pelo servidor ou por política explícita por papel, índices em FK compostas, grants no padrão da 064.

```sql
-- Alterações
alter table pipeline_stages add column kind text not null default 'normal'
  check (kind in ('normal','incoming'));
create unique index on pipeline_stages(pipeline_id) where kind = 'incoming';
alter table pipeline_stages add column required_field_ids uuid[] not null default '{}';
alter table custom_fields add column scope text not null default 'contact'
  check (scope in ('contact','deal'));
-- field_type passa a ter check em ('text','number','select','date','currency')
alter table contacts add column company_id uuid;           -- FK composta para companies
alter table tasks add column task_type text not null default 'follow_up',
                  add column result text;                  -- obrigatório quando done_at não é nulo
-- configuração de entrada por canal: incoming_pipeline_id em whatsapp_config,
-- instagram_config e site_channels (nulo = primeiro funil)

-- Novas
companies(name text not null, custom jsonb not null default '{}')
deal_contacts(deal_id uuid not null, contact_id uuid not null, is_primary bool not null,
  unique(account_id, deal_id, contact_id))  -- um principal por negócio
deal_custom_values(deal_id uuid not null, field_id uuid not null, value jsonb not null,
  unique(account_id, deal_id, field_id))
assignment_cursors(scope text not null check (scope in ('conversation','deal')),
  last_user_id uuid, unique(account_id, scope))
task_types(name text not null, is_system bool not null)   -- Ligação, Reunião, Follow-up
ai_agent_actions(allowed_field_ids uuid[], stage_rules jsonb, handoff_task jsonb)  -- 1 por conta
automation_effects(effect_key text not null, unique(account_id, effect_key))  -- idempotência
sales_goals(user_id uuid not null, period_month date not null, target_cents bigint not null,
  unique(account_id, user_id, period_month))
booking_pages(user_id uuid not null, slug text unique, timezone text not null,
  slots jsonb not null, pipeline_id uuid)
bookings(booking_page_id uuid not null, starts_at timestamptz not null, contact_id uuid,
  deal_id uuid, task_id uuid, unique(booking_page_id, starts_at))
onboarding_progress(step text not null, done_at timestamptz, unique(account_id, step))
```

## Contratos HTTP

Route Handlers, sessão por `getCurrentAccount` e `requireRole`, erros por `toErrorResponse` (401, 403, 404, 409, 422). Mutação do quadro que hoje vai direto ao Supabase continua permitida, protegida pelos triggers.

| Fase | Método e caminho | Papel | Entrada → saída |
|---|---|---|---|
| 1 | POST /api/deals/[id]/incoming | agent | aceitar ou recusar → negócio ou 204 |
| 1 | PUT /api/ai/agent-actions | admin | campos, regras de etapa, tarefa de passagem → configuração |
| 1 | POST /api/automations/[id]/apply-existing | admin | confirmação → quantidade enfileirada |
| 2 | GET /api/deals | viewer | filtros, cursor → página da lista |
| 2 | POST /api/deals/bulk | agent | IDs, ação → resultado por linha |
| 2 | GET /api/deals/[id]/feed | viewer | cursor → itens do feed |
| 2 | POST/PATCH /api/companies, /api/deals/[id]/contacts | agent | dados → objeto |
| 2 | PUT /api/pipelines/stages/[id]/required-fields | admin | IDs de campo → etapa |
| 3 | GET /api/reports/sales | viewer | período, funil → por vendedor e por motivo |
| 3 | PUT /api/goals | admin | vendedor, mês, valor → meta |
| 3 | GET /b/[slug], POST /api/public/bookings/[slug] | visitante | horário, nome, telefone → 201 ou 409 |
| 3 | GET /manifest.webmanifest, /sw.js | público | arquivos do PWA |
| 1–3 | GET /api/automations/cron | checkCronAuth | drena eventos de etapa, aplicar aos atuais e ações novas |

A API pública v1 ganha os campos de negócio e as novas validações nos endpoints existentes, sem rotas novas nesta revisão.

## Fases e plano de testes

Cada fase é um PR (ou uma sequência curta) e só começa depois do merge da anterior. Bloquear avanço com vazamento entre contas, regressão da v2 ou RF sem teste.

### Fase 1 — ciclo principal (P1): RF-KOM-001 a 011

- Migração de `kind` e funil de entrada, ações novas de automação, início de robô, rodízio real, ações da IA.
- Unidade: validação das cinco ações, cálculo de prazo, cursor de rodízio, ferramentas da IA. Integração: duas mensagens simultâneas do mesmo número, dois crons drenando o mesmo evento, gatilho que move para a própria etapa, membro removido, fluxo inativo, IA com campo proibido. E2E: mensagem nova → Entrada → aceitar → gatilho cria tarefa e inicia robô → IA preenche, move e passa para humano com tarefa.
- Pronto quando F01 e F04 do recon passam de ponta a ponta sem clique além do Aceitar.

### Fase 2 — ficha e dados: RF-KOM-012 a 020

- Campos tipados e do negócio, obrigatório por etapa, empresas, vários contatos, ficha unificada com feed, tipo e resultado de tarefa, indicador no cartão, lista com ações em massa.
- Unidade: validação por tipo, trigger de etapa, sincronização do principal. Integração: arrastar sem campo, mudança pela API e pela automação, migração do texto `company`. Carga de 5.000 negócios para RNF-KOM-001.
- Pronto quando F02 passa com campo obrigatório e a ficha mostra conversa, notas, tarefas e etapas num feed só.

### Fase 3 — gestão e alcance: RF-KOM-021 a 028

- Relatórios, metas, transmissão por etapa, onboarding, PWA, agendamento online, ação de e-mail bloqueada.
- Unidade: agregações por fuso, conflito de horário, montagem do público por etapa. Integração: virada de mês, agendamento simultâneo no mesmo horário, e-mail com envio desligado. E2E: conta nova faz o onboarding, recebe agendamento, ganha negócio e vê a meta subir.
- Pronto quando F05, F06 e F07 do recon passam.

### Teste transversal

Em cada fase, usuário admin da conta A e da conta B: B tenta listar, ler, criar, alterar, excluir e referenciar cada objeto novo de A por SQL sob RLS e por HTTP; espera zero linhas ou recusa. Repetir com viewer, agent e conta somente leitura. A RPC da 085 preserva uma conta que só tenha registros novos.

## Decisões registradas

| Tema | Decisão (fiel ao original) |
|---|---|
| Recusar na Entrada | Exclui o negócio e mantém contato e conversa, como o Kommo (decidido pela regra de réplica fiel). |
| Funil de entrada | Por canal; sem escolha, o primeiro funil da conta. |
| Ação de e-mail | Entra na spec, mas fica desligada até o Marketing liberar o envio. |
| Ordem | Fase 1 primeiro, por ser o ciclo de vender pelo WhatsApp. |

## Melhorias pós-paridade

Ficam fora: sugestões da IA além do que o Kommo faz, previsão de vendas, app nativo. Cada uma exige nova revisão SDD.

Aprovada em 20/12/2026. Fase 1 liberada; fases 2 e 3 seguem a ordem acima.
