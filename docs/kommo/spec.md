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
| RF-KOM-001 | 1 | Lead automático | F01 / L8 | canal configurado, Entrada ativa e contato novo | duas entregas simultâneas da primeira mensagem | um único negócio em Entrada, com origem, contato pendente e conversa. Reentrega técnica não gera `duplicate`. |
| RF-KOM-001a | 1 | Duplicidade comercial | F01 / L8 | um único negócio aberto do contato | chega um novo chat elegível | marcar a entrada como `duplicate`, referenciar o negócio existente e preservar sua etapa, sem criar outro negócio. |
| RF-KOM-001b | 1 | Entrada desativada | F01 / L8 | Entrada inativa e nenhum negócio aberto | chega mensagem elegível | criar o negócio na primeira etapa normal e mostrar o contato na lista de Contatos sem exigir aceite. |
| RF-KOM-001c | 1 | Vários negócios | F01 / L8 | vários negócios abertos do contato | chega novo chat elegível | marcar `duplicate` e apresentar os negócios para seleção manual, sem criar outro nem escolher automaticamente. |
| RF-KOM-001d | 1 | Conta sem funil | F01 / L8 | conta sem funil | chegam mensagens simultâneas | inicializar uma única vez o funil padrão da conta e aplicar as regras de Entrada. |
| RF-KOM-001e | 1 | Precedência | F01 / L8 | criação automática concluída | a automação executaria `create_deal` para o mesmo evento | ignorar essa ação, inclusive em reprocessamentos, sem bloquear ações de outros eventos. |
| RF-KOM-002 | 1 | Decisão na Entrada | S03 / L8 | negócio pendente | agente aceita ou recusa | aceitar move à primeira etapa normal e libera o contato. Recusar exclui só o negócio pendente e preserva contato, conversa e mensagens. |
| RF-KOM-002a | 1 | Etapa do sistema | S03 / L8 | funil com Entrada | admin desativa e reativa | a mesma etapa permanece na posição zero. Renomear, excluir, duplicar ou reordenar é proibido mesmo desativada. |
| RF-KOM-002b | 1 | Vínculo manual | F01 / L8 | chat em análise | agente escolhe Vincular a negócio existente | associar o chat ao negócio escolhido da conta, manter seu histórico e liberar o contato sem deixar outro negócio aberto pelo mesmo ingresso. |
| RF-KOM-002c | 1 | Visibilidade | S07 / L8 | contato novo pendente na Entrada | antes da aceitação ou vinculação, inclusive após recusa | ocultar na lista de Contatos e nas consultas que a alimentam. Manter o chat acessível à equipe autorizada e os contatos preexistentes visíveis. |
| RF-KOM-002d | 1 | Retorno após recusa | F01 / L8 | última decisão foi recusa | chega a primeira mensagem elegível posterior à recusa | permitir uma única nova análise, inclusive no mesmo chat. Reentregas, mensagens anteriores e as demais mensagens do ciclo não reabrem a análise. |
| RF-KOM-002e | 1 | Contatos distintos | F01 / L8 | o chat e o destino pertencem a contatos diferentes da mesma conta | agente solicita o vínculo | sem confirmação explícita, não alterar nada. Com confirmação, vincular o chat sem mesclar nem substituir as identidades. |
| RF-KOM-003 | 1 | Gatilho: criar tarefa | S10 F03 / L29 | um gatilho de etapa com tarefa "Ligar em 1 dia útil" para o responsável | o negócio entra na etapa duas vezes pelo mesmo evento | uma única tarefa ligada ao negócio, com prazo calculado e responsável válido. |
| RF-KOM-004 | 1 | Gatilho: mudar etapa | S10 / L29 | uma ação para etapa do mesmo funil | a ação roda | o negócio muda, a 072 registra uma entrada e etapa de outro funil ou de outra conta é rejeitada com log. |
| RF-KOM-005 | 1 | Gatilho: mudar responsável | S10 / L29 | modo fixo ou rodízio | a ação roda | `deals.assigned_to` recebe um membro ativo da conta; membro removido ou leitor gera falha sem troca. |
| RF-KOM-006 | 1 | Gatilho: iniciar robô | S10 S11 / L29 | um fluxo ativo com início manual | o negócio entra na etapa | um único `flow_run` começa para o contato; fluxo inativo ou contato com robô em andamento registra o motivo. |
| RF-KOM-007 | 1 | Aplicar aos que já estão | F03 borda / L29 | três negócios já na etapa | o admin salva o gatilho marcando "aplicar aos atuais" | os três recebem a execução uma vez; sem a marcação, nenhum recebe. |
| RF-KOM-008 | 1 | Round Robin do Salesbot (tarefa separada) | S11 / L22 | três opções ativas | seis execuções | duas por opção, sem avanço duplo. Após 30 dias sem uso ou ao adicionar ou remover opções, recomeçar pela primeira. |
| RF-KOM-009 | 1 | IA preenche campos | S12 F04 / L23 | agente com campos permitidos "cidade" e "orçamento" | o cliente informa os dois | os valores gravam uma vez, com tipo validado; campo fora da lista é ignorado. |
| RF-KOM-010 | 1 | IA move etapa | S12 F04 / L23 | regra "qualificado quando orçamento informado → etapa Qualificado" | a condição é atingida | o negócio vai para a etapa, uma só vez, e a ficha mostra que foi a IA. |
| RF-KOM-011 | 1 | IA cria tarefa | F04 / L23 | passagem para humano configurada com tarefa | a IA passa a conversa | uma tarefa com o resumo vai para o responsável do negócio (ou o agente de passagem), com prazo configurado. |
| RF-KOM-012 | 2 | Tipos de campo | S17 componente Campo / L28 | campos número, lista, data e moeda | valor inválido chega pela ficha, API ou automação | 422 sem gravação; válido grava normalizado. Campos `text` antigos continuam iguais. |
| RF-KOM-013 | 2 | Campos no negócio | S05 S17 / L28 | um campo com escopo "negócio" | o agente edita a ficha | o valor fica no negócio, aparece na lista e nos filtros e não vaza para outra conta. |
| RF-KOM-014 | 2 | Obrigatoriedade por etapa (tarefa separada) | F02 / L11 | campo personalizado com Proposta em `required_statuses` | mudança sem valor pelo quadro, API ou automação | banco rejeita a mudança, quadro solicita o campo e automação registra falha. Não exigir em etapas fora da lista. |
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

- **Entrada (F01).** Uma etapa de sistema `incoming` na posição zero de cada funil existente ou novo. WhatsApp, Instagram e chat do site usam o funil configurado ou o primeiro da conta. Desativar suspende novas entradas sem apagar as pendentes. Marketing mantém RF-MKT-009.
- **Primeira mensagem.** Resolver contato, conversa e negócio na mesma transação, com bloqueio por conta e contato. Separar repetição do mesmo evento, continuação do chat e nova análise elegível (inclusive após recusa). Se houver negócio aberto, exibir `duplicate` e a referência única ou a seleção manual no chat.
- **Decisão única.** Validar conta, permissão e estado no servidor e no banco. Ao vincular, preservar etapa, responsável, valor e conversas do destino. Remover somente o negócio provisório criado para esta entrada, se houver. Recusar uma duplicata jamais exclui o negócio referenciado. Impedir que o arraste contorne a decisão.
- **Visibilidade.** Apenas cadastros novos da Entrada ficam pendentes até aceitar ou vincular. Aplicar a mesma regra a empresas novas quando RF-KOM-015 estiver disponível, sem antecipar o cadastro de empresas.
- **Ações novas.** Somar a `AutomationStepType`: `create_task`, `move_deal_stage`, `assign_deal`, `start_flow`, `send_email`. Validar em `validate.ts`, executar em `engine.ts`, editar no construtor existente. O contexto carrega `deal_id` quando o gatilho é `deal_stage_entered`; sem negócio, a ação falha com log, sem efeito. `move_deal_stage` passa pela mesma trava de RF-KOM-014. Bloquear ciclo: um gatilho não reentra na mesma etapa pela própria ação dentro da mesma cadeia.
- **Robô.** Expor em `src/lib/flows` uma função pública para iniciar fluxo manual para um contato, reaproveitando `startNewRun` e as regras de concorrência da 052/058.
- **Rodízio (RF-KOM-008, separado).** Bloco do Salesbot com cursor persistente por conta, fluxo e bloco. Atualização atômica, reinício após 30 dias sem uso ou inclusão ou remoção de opção. Na distribuição a vendedores, considerar apenas membros ativos com papel agent ou superior e manter conversa e negócio alinhados.
- **IA.** O agente ganha ferramentas estruturadas (não texto livre): `set_field`, `move_stage`, `create_task`, limitadas à lista configurada pelo admin. Cada chamada passa pelos mesmos serviços das ações de automação, com autor "IA" no feed. Falha de validação não interrompe a resposta ao cliente. O marcador de passagem atual continua funcionando.
- **Campos.** `custom_fields` ganha `scope` (`contact` ou `deal`), tipos `text`, `number`, `select`, `date`, `currency` e `field_options` validado por tipo. Valores do negócio em tabela própria. Validação num serviço único usado por ficha, API v1, importação, automação e IA.
- **Obrigatório por etapa (RF-KOM-014, separado).** Cada campo personalizado declara em `required_statuses` os pares de funil e etapa. Validar no banco a etapa de destino para interface, API e automações.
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
-- RF-KOM-001/002: ativação por funil, visibilidade pendente por contato e decisão por chat.
-- Registrar a recusa e a primeira mensagem elegível do ciclo seguinte, além do evento que criou o negócio.
-- Guardar separadamente origem, negócio provisório, marca duplicate e referência ao destino na mesma conta.
-- RF-KOM-014 (separado): custom_fields.required_statuses contém pares de funil e etapa.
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
-- RF-KOM-008 (separado): cursor por conta, fluxo e bloco, com último uso e versão das opções.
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
| 1 | POST /api/deals/[id]/incoming | agent | aceitar ou recusar negócio provisório → negócio ou 204 |
| 1 | POST /api/conversations/[id]/incoming | agent | vincular chat com ID do destino e confirmação explícita se os contatos diferirem ou recusar duplicata sem negócio provisório → negócio ou 204 |
| 1 | PATCH /api/pipelines/[id]/incoming | admin | ativar ou desativar Entrada → estado do funil |
| 1 | PUT /api/ai/agent-actions | admin | campos, regras de etapa, tarefa de passagem → configuração |
| 1 | POST /api/automations/[id]/apply-existing | admin | confirmação → quantidade enfileirada |
| 2 | GET /api/deals | viewer | filtros, cursor → página da lista |
| 2 | POST /api/deals/bulk | agent | IDs, ação → resultado por linha |
| 2 | GET /api/deals/[id]/feed | viewer | cursor → itens do feed |
| 2 | POST/PATCH /api/companies, /api/deals/[id]/contacts | agent | dados → objeto |
| 2 | PUT /api/custom-fields/[id]/required-statuses | admin | pares de funil e etapa → campo atualizado (RF-KOM-014, separado) |
| 3 | GET /api/reports/sales | viewer | período, funil → por vendedor e por motivo |
| 3 | PUT /api/goals | admin | vendedor, mês, valor → meta |
| 3 | GET /b/[slug], POST /api/public/bookings/[slug] | visitante | horário, nome, telefone → 201 ou 409 |
| 3 | GET /manifest.webmanifest, /sw.js | público | arquivos do PWA |
| 1–3 | GET /api/automations/cron | checkCronAuth | drena eventos de etapa, aplicar aos atuais e ações novas |

A API pública v1 ganha os campos de negócio e as novas validações nos endpoints existentes, sem rotas novas nesta revisão.

## Fases e plano de testes

Cada fase é um PR (ou uma sequência curta) e só começa depois do merge da anterior. Bloquear avanço com vazamento entre contas, regressão da v2 ou RF sem teste.

### Fase 1 — ciclo principal (P1): RF-KOM-001 a 011

**Tarefa atual: somente RF-KOM-001 e RF-KOM-002 e seus subitens.** O restante da fase segue em tarefas próprias. RF-KOM-008 e RF-KOM-014 ficam fora desta entrega.

**Estado de RF-KOM-001.** A migration 089 resolve o negócio na primeira mensagem de WhatsApp, Instagram ou webchat. O canal usa `incoming_pipeline_id` ou o primeiro funil da conta, inicializado se necessário. Evidências em `src/lib/deals/incoming.test.ts` (RF-KOM-001-T01 a T13) e `supabase/ci/incoming-concurrency.sh`. A visibilidade pendente segue fora deste recorte.

**RF-KOM-001a — duplicidade comercial (D3 e D4).** Dado um único negócio aberto do contato, quando chegar o primeiro ingresso ainda não processado da conversa, então exibir no chat `duplicate`, o título e uma referência abreviada ao negócio, sem criar outro ou alterar sua etapa, responsável, valor, identidade e histórico. O identificador completo permanece na referência. Não aplicar a restrição de destino do vínculo manual.

**Modelo e limites.** Na migration 092, `resolve_first_inbound_deal` mantém a marca condicional `lead_inbound_at` e os bloqueios da 089 na transação de `ingest_chat_message`. A tabela `incoming_analyses` distingue a origem (canal e ID da mensagem), o negócio provisório de Entrada, a marca comercial e o destino. A combinação conta, conversa e ciclo é única. A conta também compõe as referências à conversa e aos negócios. Apenas o ciclo inicial é gravado. A referência pode ficar nula se o negócio for excluído. O papel autenticado pode somente ler análises da própria conta sob RLS. O resgate de convites considera a nova tabela. Não há classificação retroativa, seleção de múltiplos candidatos, vínculo manual, mudança de identidade ou novo ciclo após recusa no RF-KOM-001a.

**RF-KOM-001a — histórico de recusa.** Dada uma análise com negócio provisório, quando o agente recusar, então excluir o negócio, preservar contato, conversa e mensagens e recuperar a decisão pelo mesmo negócio original, conta, conversa e ciclo. A migration 093 grava `rejected_deal_id` na análise antes da exclusão, na mesma transação de `decide_incoming`. A referência histórica é única por conta e aponta para a decisão permanente da 090. A referência operacional `provisional_deal_id` continua sendo anulada pela 092. Não inferir vínculos já perdidos nem iniciar ciclos após recusa (RF-KOM-002d pendente).

**Verificação local do RF-KOM-001a.** Em `src/lib/deals/incoming.test.ts`, T01–T07 cobrem os sete cenários de D3. T01 e T08–T11 cobrem etapa normal, Entrada ativa e desativada, ganho e perda. T12 induz falha e repete a gravação. T13 verifica permissões, isolamento e integridade referencial. Em `supabase/ci/incoming-concurrency.sh`, T14 usa sessões PostgreSQL independentes para duas mensagens e uma reentrega. Em `incoming.test.ts`, T15 verifica exclusão, preservação e repetição, T16 distingue duas recusas da mesma conta, T17 verifica isolamento, T18 protege a identidade e a decisão, T19 simula dois ciclos apenas nos dados de teste e T20 força falha na exclusão para verificar reversão e nova tentativa. A homologação local de `MessageThread` e `IncomingDuplicate` usa dados fictícios, identidade simulada e PostgREST local. Não valida a produção.

**RF-KOM-001c — seleção pendente (D5 e D6).** Dado um contato com vários negócios abertos, quando ocorrer o primeiro ingresso elegível, então registrar uma análise com `duplicate` e `multiple_open`, sem criar negócio, escolher candidato ou preencher destino. Dada essa análise, quando o usuário abrir ou atualizar a conversa, então listar os negócios atualmente abertos da conta e contato em qualquer etapa. Mesmo com um único candidato, exigir escolha explícita. Sem candidatos, preservar a análise e o histórico.

Dado um candidato, quando o agente salvar sua escolha, então revalidar a elegibilidade no servidor e persistir a seleção pendente com autor e instante, recuperável após recarregar, sem efeitos comerciais. Se o negócio ficar inelegível ou outra escolha tornar a versão obsoleta, retornar HTTP 409 sem substituição automática. Repetir a mesma escolha vigente não cria nova versão.

A migration 094 distingue a multiplicidade original de um destino único excluído. A RPC `incoming_candidates` lê a lista e a versão sob RLS. A RPC `select_incoming_candidate` serializa escolhas por análise. A tabela `incoming_selections` referencia a análise por conta e ID, herdando conversa e ciclo. Cada versão preserva `selected_by`, `created_at` e `original_deal_id`. A exclusão do negócio anula apenas `live_deal_id`. O destino definitivo continua reservado ao vínculo manual. Não inferir multiplicidade para ingressos anteriores à 094.

**Verificação local do RF-KOM-001c.** Em `src/lib/deals/incoming.test.ts`, T01 cobre ingresso e repetição, T02 rastreabilidade e ausência de efeitos comerciais, T03 lista dinâmica e conflito, T04 versões e exclusão, T05 isolamento e permissões, T06 rollback e nova tentativa, T07 separação de ciclos simulados e T08 exclusão de destino único. Em `supabase/ci/incoming-concurrency.sh`, T09 verifica ingressos e escolhas concorrentes em sessões PostgreSQL independentes. Homologação de `MessageThread` em Chromium com dados fictícios, PostgREST local, autenticação e tempo real simulados, sem validação de produção.

**RF-KOM-002b — vínculo manual (D1 e D2).** Dado um chat em análise, com ou sem negócio provisório, quando um agente escolher um negócio aberto em etapa normal da mesma conta e confirmar o vínculo, então associar a conversa ao destino, registrar a liberação do contato de origem e remover somente o provisório desse ingresso, se existir. Preservar mensagens, identidades, conversas, etapa, valor e responsável. Permitir outros funis. Revalidar no banco o papel, a conta, o ciclo, a versão da seleção, as identidades e a elegibilidade. Repetir o mesmo vínculo vigente não cria nova decisão. Uma decisão concorrente incompatível retorna 409.

**RF-KOM-002e — confirmação.** Dado um destino elegível de outro contato da conta, com ou sem provisório no ingresso, quando o agente tentar vincular sem confirmação explícita, então não alterar nenhum registro. Com confirmação explícita, vincular preservando ambos os contatos. Se uma identidade mudar entre a exibição e a gravação, exigir nova revisão.

**Contrato e persistência.** A ação `link` de `POST /api/conversations/[id]/incoming` recebe `analysisId`, `dealId`, `version`, `sourceContactId`, `destinationContactId` e `confirmDistinct` (booleano, obrigatório e verdadeiro se os contatos diferirem). Retorna 200 com o negócio, 409 em conflito, 422 para dados inválidos, 404 para análise alheia ou inexistente e 403 por falta de permissão. A migration 095 mantém a busca de destinos (`incoming_link_options`) separada da seleção pendente da 094. A RPC `link_incoming` registra na análise a referência ativa `target_deal_id`, o destino histórico `linked_deal_id`, a referência detectada, o provisório removido, a versão da seleção, o autor, o instante, a confirmação e os IDs dos dois contatos. `released_contact_id` registra a liberação no instante `linked_at`. O vínculo por análise preserva a conversa preexistente de `deals.conversation_id`. A decisão `link` em `incoming_decisions` impede reutilizar o provisório. A exclusão posterior do destino não reabre a seleção. As regras de listagem de contatos e de novo ciclo continuam fora deste recorte.

**RF-KOM-002b/002e — leitura comercial e reprocessamento.** Dado um vínculo definitivo ativo, quando a equipe abrir o chat ou o negócio, então permitir navegar nos dois sentidos pelo ID exato, mantendo a conversa original e as demais vinculadas. Distinguir negócios próprios dos associados à conversa. Dado um provisório removido por vínculo, quando `create_deal` retomar ou repetir o evento de origem, então consultar a análise resolvida e impedir a recriação. Eventos independentes continuam elegíveis.

**Verificação local.** Em `src/lib/deals/incoming.test.ts`, RF-KOM-002b-T01/T02 cobrem os dois cenários de mesmo contato, T03 elegibilidade e aceite anterior, T04 isolamento e permissões, T05 rollback e repetição, T06 seleção e histórico, T09 recusa e ciclo anterior. RF-KOM-002e-T01/T02 cobrem os dois vínculos entre contatos distintos, T03 ausência de confirmação e T04 alteração da identidade. Em `supabase/ci/incoming-concurrency.sh`, RF-KOM-002b-T07 e RF-KOM-002e-T05 disputam dois destinos em sessões independentes e T08 do 002b disputa vínculo e recusa. Chromium local com dados fictícios, rota, PostgREST e PostgreSQL locais, autenticação e tempo real simulados. Os quatro vínculos persistiram após recarregar a conversa.

**Contraprovas da leitura e da automação.** Em `src/lib/deals/incoming-links.test.ts`, RF-KOM-002b-T10 verifica o destino ativo do chat na conta, T11 verifica as conversas distintas do negócio sem repetir pares por ciclo e RF-KOM-002e-T06 verifica a consulta pelo contato de origem. Em `src/lib/automations/engine.test.ts`, RF-KOM-002b-T12 e RF-KOM-002e-T07 exercitam retomada, repetição e evento independente após a remoção do provisório, respectivamente para contatos iguais e distintos. A leitura em `incomingLinks` exige `linked_at` e destino ativo. A proteção de `create_deal` usa conta, mensagem de origem, contato liberado, vínculo resolvido e identificação do provisório removido, independentemente da existência atual do destino.

**Evidência isolada da correção.** Chromium com páginas de Inbox e Funis em Vite, links HTML, autenticação e tempo real simulados, PostgreSQL e PostgREST locais. Nos quatro cenários, o chat abriu o negócio pelo ID. A ficha de um destino manteve a conversa original e duas vinculadas de contatos diferentes. O motor executou somente `create_deal` com dados fictícios. Para contatos iguais e distintos, a base `39ede71` criou um negócio na retomada e outro na repetição após o vínculo. Com a proteção, nenhuma das tentativas criou negócio e uma mensagem independente criou um em cada cenário. Sem disparos ou homologação de produção.

**RF-KOM-002c — visibilidade (D7).** Dado um contato novo pendente, quando a equipe listar, buscar, filtrar por país ou etiquetas, paginar ou contar Contatos, então excluir o pendente antes da contagem e da paginação, inclusive após seleção ou recusa, mantendo o chat autorizado acessível. Dado um aceite ou vínculo definitivo, quando a transação confirmar, então a origem fica visível permanentemente, preservando identidades e históricos. Dada uma falha, quando a transação reverter, então manter a visibilidade anterior. Contatos preexistentes, históricos sem origem comprovada e novos encaminhados diretamente à etapa normal continuam visíveis.

**RF-KOM-002c — integridade do aceite (D8).** Dadas duas pendências, quando um agente alterar o contato da conversa e aceitar o negócio original, então liberar somente a identidade registrada no ingresso. Dada uma pendência cuja análise ou associação necessária foi perdida, inclusive por exclusão em cascata da conversa, quando houver tentativa de aceite, então retornar 409 e preservar etapa, decisões, pendências e históricos.

**Implementação de D7.** A migration 096 mantém em `incoming_pending_contacts` somente pendências ativas, com RLS, chave única e FK composta por conta e contato. Não há carga retroativa. `ingest_chat_message` usa o resultado do INSERT de contato e a análise da mensagem gravada na mesma transação. Só marca o cadastro novo se houver provisório. A migration 097 substitui a identificação por conversa no gatilho de aceite em `incoming_decisions`. O gatilho de vínculo em `incoming_analyses` usa `released_contact_id` quando `linked_at` é preenchido. Ambos removem apenas a pendência. A liberação não depende da sobrevivência do negócio. A proteção de `redeem_invitation` inclui a nova tabela.

**Implementação de D8.** A migration 097 grava `origin_analysis_id` na pendência com FK por conta e preserva `origin_pending_id` e `origin_contact_id` na análise, inclusive após a liberação. O aceite bloqueia o negócio e a análise, confere mensagem, conversa e identidade original e exige a remoção da pendência correspondente. A exclusão da análise em cascata anula a referência ativa e mantém a pendência. Conflitos revertem a transação de aceite e retornam 409. Não há reconstrução de origem para pendências da 096. Enquanto houver pendência sem prova na conta, análises anteriores à 097 sem origem verificável retornam 409 mesmo se o contato do negócio tiver mudado. O marcador de versão separa essas análises das novas. Contatos visíveis sem pendência não precisam de liberação.

**Consultas.** `fetchContacts` em `src/app/(dashboard)/contacts/page.tsx` e a RPC `filter_contacts_by_tags` usam `visible_contacts` com as permissões do chamador. Aplicar visibilidade antes de contar e paginar, com desempate por ID. Manter a leitura autorizada de `contacts` no Inbox. A regra se limita à lista de Contatos e às consultas que a alimentam.

**Testes RF-KOM-002c.** Em `src/lib/deals/incoming.test.ts`, T01 histórico anterior à 096, T02 preexistente, T03 novo e reentrega, T04 aceite, T05 recusa, T06 seleção, T07 vínculo no mesmo contato, T08 vínculo entre contatos distintos, T09 Entrada desativada, T10 liberação permanente, T11 busca, país, etiquetas, páginas e total, T12 acesso ao chat, T13 rollback e nova tentativa, T14 isolamento, FK e permissões. Ciclos posteriores são apenas dados de teste. Em `supabase/ci/incoming-concurrency.sh`, T15 verifica uma só pendência sob concorrência e sua liberação somente após o commit do vínculo.

**Testes RF-KOM-002c de D8.** Em `src/lib/deals/incoming.test.ts`, T16 troca do contato por agente e preservação do ID original após aceite, T17 exclusão da conversa em cascata e 409 sem mudanças em nove tabelas, T18 imutabilidade e isolamento por conta, T19 prova incompleta ou divergente e nova tentativa, T20 pendência da 096 sem comprovação retroativa, inclusive após troca do contato do negócio e com aceite independente de ingresso novo.

**Homologação local.** Chromium com páginas de Contatos e Inbox em Vite, autenticação e tempo real simulados, PostgreSQL e PostgREST locais. Decisões pelas RPCs. Com dados fictícios, dois contatos visíveis antes e após recusa, três após aceite e quatro após vínculo definitivo. Chat preservado após recusa. Em outra conta, 27 registros visíveis e um pendente produziram os mesmos IDs em páginas de 25 e 2 com e sem etiquetas. Sem homologação de produção.

**RF-KOM-002a e encaminhamento RF-KOM-001b.** Dado um funil, quando um administrador enviar `PATCH /api/pipelines/[id]/incoming` com `{"enabled":false}`, então manter a Entrada na posição zero e seus cartões disponíveis para decisão. Dada a Entrada desativada, quando chegar uma primeira mensagem elegível sem negócio aberto, então criar o negócio na primeira etapa normal por posição e ID, com contato visível. Quando o administrador reativar com `{"enabled":true}`, então reutilizar a mesma etapa e encaminhar apenas novos ingressos para ela. A chave altera o estado imediatamente. Sem etapa normal, recusar a desativação com 409 e impedir a remoção do último destino enquanto desativada. Em ambos os estados, impedir renomear, excluir, duplicar, trocar de funil ou reordenar a Entrada, inclusive por SQL. A exclusão do funil inteiro mantém a cascata existente.

**Verificação do RF-KOM-002a.** A migration 091 usa `pipeline_stages.incoming_enabled` na própria Entrada. Em `src/lib/deals/incoming.test.ts`, T01 cobre a proteção nos dois estados e a atualização de funil existente, T02 verifica permissões, T03 valida o destino e a visibilidade nos três canais, T04 confere identidade e posição, T05 preserva os cartões e T06 cobre isolamento e ausência de destino. Os testes de `pipeline-settings` e `pipeline-board` verificam os controles disponíveis.

**Recorte autorizado RF-KOM-002.** Dado um negócio aberto em Entrada, quando um agente da conta enviar `{"action":"accept"}` pelo cartão ou pela API, então retornar 200 com o mesmo negócio na primeira etapa normal do funil, preservando vínculos e histórico. Para `reject`, excluir apenas o negócio e retornar 204. Dadas duas decisões concorrentes, uma decisão repetida ou um negócio fora da Entrada, quando o estado já não permitir a ação, então retornar 409. Outra conta recebe 404 e viewer recebe 403. Sem etapa normal, manter o negócio e retornar 409. Registrar a decisão por conta e negócio mesmo após a exclusão. RF-KOM-002a a 002e, 008 e 014 ficam fora deste recorte.

**Atomicidade (RF-KOM-001/002).** Dada a primeira mensagem de WhatsApp, Instagram ou webchat, quando a gravação falhar, então reverter contato, conversa, mensagem e negócio novos, sem alterar registros anteriores. A abertura do widget reserva apenas a sessão. Eventos externos só saem após a confirmação do banco.

**Pendência de atomicidade do RF-KOM-001 resolvida na implementação do RF-KOM-002 (SDD-48).** A migration 090 inclui a resolução de contato e conversa em `ingest_chat_message`. O INSERT da mensagem dispara a 089 na mesma transação. A sessão do widget preexiste e o vínculo com o contato e a conversa reverte em caso de erro. A função `decide_incoming` bloqueia o negócio e grava o resultado em `incoming_decisions` na mesma transação da mudança ou exclusão.

**Verificação local.** Em `src/lib/deals/incoming.test.ts`, RF-KOM-002-T01 e T02 verificam aceite e recusa, T03 e T04 cobrem conflitos, T05 a T07 verificam conta, papel e entrada inválida, T08 e T09 injetam falha no negócio e T10 verifica reentrega e resposta. O script `supabase/ci/incoming-concurrency.sh` verifica T03 e T10 em conexões PostgreSQL independentes. O teste de renderização do quadro verifica os botões para T01 e T06.

- Testar mensagens simultâneas, reentrega, novo chat duplicado, vínculo manual, recusa sem perda de histórico, decisões concorrentes e visibilidade antes e depois de cada ação. Verificar isolamento por conta e permissões via SQL e HTTP.
- Testar ativação, desativação e reativação sem perda de cartões, proteção da etapa em funis novos e existentes e ausência de regressão no Marketing.
- Testar RF-KOM-001b a 001e e RF-KOM-002d a 002e, incluindo retorno concorrente após recusa, vínculo com e sem confirmação e `create_deal` com e sem criação automática prévia no mesmo evento.

**Plano completo da fase:**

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
| Funil de entrada | Usar o configurado ou o primeiro da conta. Se não houver funil, inicializar o padrão. |
| RF-KOM-001a — D3, primeiro ingresso elegível | Apenas o primeiro ingresso ainda não processado da conversa, inclusive se ela já existir, permite análise. Com um único negócio aberto do contato, marcar `duplicate` e referenciá-lo. Reentrega, continuação, mudança de canal e reabertura da mesma conversa processada não geram nova análise. Retorno após recusa fica reservado ao RF-KOM-002d. Aprovação explícita do responsável pelo produto em 20/12/2026 sobre a base `7256939`, conforme SDD-05 e SDD-16 do `AGENTS.md`. |
| RF-KOM-001a — D4, detecção comercial | Considerar `status='open'` em qualquer etapa, inclusive Entrada ativa ou desativada. Ganhos e perdidos não contam. A elegibilidade para vínculo manual não filtra a detecção. Interpretação confirmada pelo responsável pelo produto em 20/12/2026. |
| RF-KOM-001c — D5, seleção manual pendente | A escolha explícita do usuário persiste por conta, conversa e ciclo de análise, com autor e instante recuperáveis após recarregar. Preservar a identidade histórica do candidato. Não vincular, alterar etapa, responsável ou valor, excluir provisório, liberar contato ou escolher automaticamente. O vínculo definitivo pertence ao RF-KOM-002b. Aprovação explícita do responsável pelo produto em 20/12/2026 sobre a base `dfae29a`, conforme SDD-05 e SDD-16 do `AGENTS.md`. |
| RF-KOM-001c — D6, candidatos dinâmicos | Registrar `duplicate` no ingresso com vários negócios abertos. Consultar os abertos atuais da mesma conta e contato em qualquer etapa, inclusive Entrada ativa ou desativada. Excluir ganhos e perdidos. Revalidar no servidor e retornar conflito se o candidato perder a elegibilidade. Não substituir nem selecionar automaticamente, mesmo com um único candidato. Sem candidatos, manter a análise original sem inventar destino. Aprovação explícita do responsável pelo produto em 20/12/2026 sobre a base `dfae29a`, conforme SDD-05 e SDD-16 do `AGENTS.md`. |
| Entrada desativada | Encaminhar novos negócios à primeira etapa normal, com contato visível. |
| RF-KOM-002a — desativação sem destino | Se o funil não tiver etapa normal, impedir a desativação da Entrada e retornar HTTP 409. Aprovação explícita do responsável pelo produto em 20/12/2026, conforme SDD-16 do `AGENTS.md`. |
| RF-KOM-002a — preservação do último destino | Enquanto a Entrada estiver desativada, impedir a exclusão da última etapa normal do funil. Aprovação explícita do responsável pelo produto em 20/12/2026, conforme SDD-16 do `AGENTS.md`. |
| Vários negócios abertos | Apresentar os candidatos para seleção manual. |
| RF-KOM-002b — D1, destino do vínculo manual | Permitir somente negócios abertos em etapas normais da mesma conta, inclusive de outros funis. Excluir ganhos, perdidos e provisórios na Entrada. Aprovação explícita do responsável pelo produto em 20/12/2026 sobre a base `7256939`, conforme SDD-05 e SDD-16 do `AGENTS.md`. |
| RF-KOM-002b — D2, análise com e sem provisório | O responsável pelo produto rejeitou expressamente a redução de escopo em 20/12/2026 sobre a base `7256939`, conforme SDD-05 e SDD-16 do `AGENTS.md`. O vínculo exige identificar a análise pendente por chat e ciclo, com ou sem negócio provisório. Sem provisório, depende da marca `duplicate` com referência única (RF-KOM-001a) ou candidatos para seleção manual (RF-KOM-001c). Se os contatos diferirem, aplicar RF-KOM-002e no vínculo. Não considerar RF-KOM-002b concluído sem cobrir ambos os cenários de análise. |
| RF-KOM-002b + RF-KOM-002e — autorização conjunta | Aprovação explícita do responsável pelo produto em 20/12/2026 sobre a base `39ede71`, conforme SDD-05 e SDD-16 do `AGENTS.md`. Vincular com e sem provisório, no mesmo contato ou entre contatos distintos da mesma conta. Se forem distintos, exigir confirmação explícita antes de qualquer alteração e preservar ambas as identidades. Registrar a liberação do contato sem antecipar RF-KOM-002c. Manter seleção e vínculo separados. |
| RF-KOM-002c — D7, visibilidade prospectiva por contato | Aprovação explícita do responsável pelo produto em 20/12/2026 sobre a base `7c3ae1a`, conforme SDD-05 e SDD-16 do `AGENTS.md`. Preservar a visibilidade dos preexistentes e dos históricos sem origem comprovada, sem inferir pendência por datas, mensagens ou negócios. Registrar a pendência somente para contato novo criado por ingresso em Entrada ativa, na mesma transação. Recusa e seleção pendente não liberam. Aceite ou vínculo definitivo libera permanentemente a origem, inclusive entre contatos distintos. Análises posteriores não voltam a ocultar o contato liberado. Novo contato encaminhado à etapa normal com Entrada desativada permanece visível. |
| RF-KOM-002c — D8, identidade original no aceite | Aprovação explícita do responsável pelo produto em 20/12/2026 sobre a base `7c3ae1a`, conforme SDD-05 e SDD-16 do `AGENTS.md`. Registrar a origem imutável na criação da pendência. O aceite libera exclusivamente o contato original comprovado na mesma transação. Alterar o contato atual da conversa não transfere a pendência. Na ausência da análise ou da associação histórica necessária, ou se a identidade não puder ser comprovada, retornar HTTP 409 sem alterações. Nunca inferir outro contato. |
| Retorno após recusa | Só a primeira mensagem elegível após cada recusa permite nova análise. |
| Contatos distintos | Exigir confirmação explícita e preservar ambas as identidades. |
| Precedência de criação | A criação automática tem precedência. Ignorar `create_deal` se ela já criou o negócio para o mesmo evento. |
| Ação de e-mail | Entra na spec, mas fica desligada até o Marketing liberar o envio. |
| Ordem | Fase 1 primeiro, por ser o ciclo de vender pelo WhatsApp. |

## Melhorias pós-paridade

Ficam fora: sugestões da IA além do que o Kommo faz, previsão de vendas, app nativo. Cada uma exige nova revisão SDD.

Aprovada em 20/12/2026. Fase 1 liberada; fases 2 e 3 seguem a ordem acima.

## RF-KOM-002d — ratificação de D17–D20 (22/12/2026)

Aprovação explícita do responsável pelo produto, no Passo 0-B, sobre a base
`35fc64b8494858527649db64ff613eaa14900e61`. Os contratos abaixo são
normativos. O registro não significa que estejam implementados ou homologados.
Preservar os contratos anteriores, migrations 089–097 e as regressões. As
definições formais ainda ausentes ou ambíguas de D9–D16 dependem de ratificação
antes de implementar qualquer comportamento que dependa delas (SDD-16).

### D17 — Reserva expirada não finaliza.
`finish_meta()` valida identidade do evento, identidade da reserva, validade
temporal da reserva e estado atual do evento. Reserva vencida não confirma,
mesmo sem nova reserva. Trabalhador substituído não confirma. Rollback e
idempotência garantidos.

**Aceite:** dado um evento reservado, quando houver finalização, então somente
uma reserva vigente e legítima pode produzi-la; reserva vencida, substituída
ou estado incompatível não confirma. Concorrência, rollback e reentrega devem
preservar a recuperação e não produzir efeito comercial duplicado.

### D18 — Falhas permanentes.
Limite configurável e documentado de tentativas. Ao atingir: estado `blocked`
persistente, evento preservado, alerta consultável (não `console.error`), próximos
eventos do mesmo fluxo aguardam, outros fluxos continuam. Retomada exige
autorização auditada. Descarte exige autorização humana explícita e trilha.
Sem ultrapassagem automática.

**Aceite:** dado um fluxo que atinja o limite, quando o evento for bloqueado,
então o evento e o alerta persistem e o fluxo não ultrapassa automaticamente
o bloqueio. Fluxos independentes continuam. A intervenção deve ser explícita,
autorizada e auditada, preservando o isolamento por conta.

### D19 — Plausibilidade temporal.
Três canais (WhatsApp, Instagram, chat do site). Timestamp parcialmente
numérico, negativo, fora do intervalo ou futuro > 5 min é inválido. Ausente
→ recebimento do servidor. Presente mas inválido → SEM fallback silencioso.
Limite inferior por ativação comprovada somente com registro confiável; não
inventar data. Evitar `RangeError`. Registrar fonte temporal.

**Aceite:** dada uma mensagem em qualquer canal, quando classificar a origem
temporal, então distinguir timestamp válido, ausente e presente inválido;
somente ausente utiliza recebimento do servidor. Rejeitar o futuro acima da
tolerância de cinco minutos e não inferir data de ativação. Um timestamp
presente inválido não inicia ciclo. A classificação temporal não decide,
isoladamente, a elegibilidade comercial ou a associação histórica.

### D20 — Ordenação da recusa.
Serializar ingestão e decisão de recusa pelo mesmo bloqueio transacional da
conversa/fluxo. Registrar a decisão efetiva na operação. Mensagens
concorrentes aguardam. Mensagem anterior ou simultânea à recusa não abre
ciclo; só posteriores. Não depender exclusivamente de constraint trigger
diferido. Commit timestamp é corroboração, não dependência única (VACUUM
remove; track_commit_timestamp exige reinício).

**Aceite:** dada uma recusa e uma mensagem concorrentes, quando as operações
forem ordenadas, então não pode abrir ciclo com mensagem anterior ou
simultânea à decisão efetiva. Testar rollback, igualdade, recuperação e o
comportamento com track_commit_timestamp desligado em ambiente descartável.
A implementação do corte e da relação entre ciclos depende das definições
ratificadas de D9 e D14.

## RF-KOM-002d — ratificação de D9–D16 (22/12/2026)

O responsável pelo produto ratificou expressamente D9–D16 conforme o checkpoint
privado G0B-D19-PARCIAL (SHA-256
`371df0fd82f2e56b8603eba49df10936e1edcad45bbe66cc2b8232b3c944882b`).
As regras D1–D8 e as quatro situações comerciais de D10 permanecem preservadas.
Estas definições não pretendem reproduzir documentos históricos indisponíveis.

- **D9:** após recusa confirmada, exclusivamente a primeira mensagem elegível e
  estritamente posterior abre uma nova análise associada; repetição,
  continuação, mensagens anteriores ou simultâneas à decisão não iniciam novo
  ciclo. Sem associação comprovável, não inferir origem.
- **D10:** ratifica-se a identidade do ID com os quatro cenários já estipulados:
  nenhum negócio/Entrada ativa, um aberto, múltiplos abertos, nenhum
  negócio/Entrada desativada. Nenhuma alteração de regra.
- **D11:** a precedência da criação automática para o evento de origem impede
  recriação ou duplicidade pelo mesmo evento na retomada/reentrega de
  `create_deal`; eventos independentes mantêm elegibilidade.
- **D12:** reconhecer o webhook recebido somente após gravação durável.
  Diferenciar recebimento, processamento comercial e confirmação externa;
  processar a sequência por fluxo da mesma conta/canal/conversa ou identidade
  externa canônica comprovada; reentrega é idempotente; falhas preservam a
  recuperação. Não inferir identidades históricas; quando identidade de fluxo
  ainda não estiver comprovada, não agrupar arbitrariamente eventos de contas
  ou conversas diferentes. Reservas e tratamento de falha seguem D17/D18.
- **D13:** estender a política D19 ao corte temporal de retorno depois de
  recusa; ausência utiliza recebimento real do servidor e nunca o horário do
  trabalhador; inválido não inicia novo ciclo. Preservar a fonte temporal sem
  inferência de ativação.
- **D14:** o ponto de ordenação é o instante efetivo gravado na operação após
  obter o bloqueio transacional comum; só uma decisão confirmada é eficaz.
  Mensagem anterior/igual fica excluída, mensagem confiável posterior pode ser
  elegível mesmo se entregue com atraso; não confundir instante efetivo com
  início da transação ou horário exato do commit. No intervalo entre operação
  e commit, vale o instante efetivo após obtenção do bloqueio, condicionado à
  confirmação da decisão, conforme a definição ratificada do checkpoint.
- **D15:** preservar análises, recusas e associação histórica comprovada após
  exclusão operacional; não reconstruir relações ausentes por inferência.
- **D16:** novo ciclo exige predecessor/associação válida, imutável e da mesma
  conta, com integridade no próprio banco, preservação histórica e rollback.

### Aceite da execução
Dado um webhook autenticado com eventos elegíveis, quando o lote for recebido,
então seu aceite HTTP sucede a persistência atômica dos eventos. Reentrega
não cria uma segunda identidade de evento. Fluxos independentes avançam
separadamente. Reserva de trabalho impede que outro trabalhador reserve o
mesmo item enquanto válida; expiração ou substituição invalida a confirmação.
A idempotência da confirmação da fila não prova, por si só, exatamente uma
execução de efeitos externos. A persistência da mensagem e o processamento
comercial são validados separadamente do reconhecimento do transporte.

### Operação local da fila (D12, D17 e D18)

- Limite padrão de 5 tentativas, configurável de 1 a 20 por administrador da
  conta via `configure_meta_attempts`. O limite é capturado ao admitir cada
  evento; mudança de configuração não reinicia eventos existentes.
- Reserva de 120 segundos, trabalhador identificado e token de reserva
  exclusivo; o cron solicita um item por vez e tem limite de execução de 60
  segundos. Nova tentativa não terminal aguarda 30 segundos.
- Para intervenção, o administrador autenticado consulta os incidentes
  não resolvidos de sua conta em `meta_inbound_alerts`. Após diagnosticar
  a causa, chama `resolve_meta_block` com o ID do evento, ação `resume` e
  justificativa; apenas se houver decisão humana explícita, ação `discard`
  com confirmação verdadeira e justificativa. A trilha preserva o ator,
  ação, motivo, horário e tentativas acumuladas. O service role não decide
  em nome do administrador. O alerta é resolvido na mesma transação da ação.
- Não publicar o cron nesta etapa. O agendamento local é de um minuto e
  a autenticação usa CRON_SECRET ou AUTOMATION_CRON_SECRET conforme o contrato
  de cron existente. A disponibilidade real da frequência depende do plano
  de hospedagem; exige verificação antes de publicação.
- O armazenamento durável da entrega não constitui promessa de execução
  exatamente uma vez de efeitos externos não transacionais. O ingresso da
  mensagem e a criação comercial são protegidos pela transação de banco;
  integrações secundárias legadas têm seus próprios contratos.

### Auditoria de fechamento local — 23/12/2026 (RF-KOM-002d)

A candidata CP02 (2.274 testes informados) foi recuperada integralmente, com
manifesto validado e restauração sobre `35fc64b8494858527649db64ff613eaa14900e61`.
As bancas reproduziram e corrigiram problemas de escopo da conta em eventos
Instagram/template/status/campanha, confirmação indevida após falha de
gravação, comprovação da identidade original no vínculo e inversão de
bloqueios entre vínculo, recusa e ingresso. A consulta do chat utiliza a
referência operacional da conversa e revisita a análise quando muda a
sequência de mensagens recebidas. Nenhuma alteração nas migrations 089–097.

Evidências: 2.290/2.290 testes em 219 arquivos; lint sem erros e 39 avisos;
typecheck e build aprovados; contraprova concorrente nativa PostgreSQL 16.16
retornou vínculo 200, recusa 409 e mensagem preservada, sem deadlock. O build
foi iniciado localmente e exercitado em Chromium, PostgREST 14.2 e PostgreSQL
16.16 com `track_commit_timestamp=off`: entrada, recusa (204), histórico,
reentrega, mensagem elegível no mesmo chat, novo provisório, aceite (200),
visibilidade permanente e isolamento da segunda conta. Autenticação por
fixture, sem transporte Realtime real; migrations vetoriais 030/032/053
não aplicadas no ensaio visual (a suíte Vitest completa incluiu os testes
existentes de IA). Não houve envio externo, merge ou deploy.

A ordenação efetiva ratificada em D14 não depende de
`track_commit_timestamp` (migration 098). A configuração do Supabase e
a frequência/autorização do cron no ambiente de destino não foram
verificadas. Homologação operacional publicada permanece pendente.
