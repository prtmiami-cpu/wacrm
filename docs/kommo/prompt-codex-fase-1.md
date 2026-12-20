# Prompt para o Codex — Paridade Kommo, Fase 1

Usar somente depois que o Rogerio aprovar `docs/kommo/spec.md` por escrito. Copiar o bloco abaixo inteiro.

```text
Você vai trabalhar no repositório github.com/prtmiami-cpu/wacrm (Next.js 16 App Router + TypeScript, Supabase com RLS por account_id, Vercel Pro, no ar em https://replika-crm.vercel.app). A tarefa é IMPLEMENTAR a Fase 1 da especificação aprovada docs/kommo/spec.md: requisitos RF-KOM-001 a RF-KOM-011. Nada além disso.

REGRAS
- A spec é a fonte da verdade. Leia docs/kommo/spec.md, docs/kommo/recon.md, docs/kommo/features.csv, docs/spec-v2.md e AGENTS.md antes de tudo. Este Next.js tem mudanças: leia o guia em node_modules/next/dist/docs/ antes de escrever código.
- Réplica fiel ao Kommo, sem melhorias. Se algo da spec não couber no código, PARE e descreva o conflito no PR em vez de improvisar.
- Siga os padrões existentes: migrations numeradas (use o próximo prefixo livre em main, hoje depois da 088), Route Handlers com getCurrentAccount, requireRole e toErrorResponse, serviços em src/lib, testes Vitest ao lado do módulo, textos novos em messages/pt.json, en.json, es.json e ko.json.
- Sem chaves no código, sem PII em logs, sem dependência nova sem justificativa no commit.
- Não mexa no módulo de Marketing nem nos fluxos de cobrança.

O QUE FAZER
1. Etapa Entrada (RF-KOM-001, 002)
   - Migration: pipeline_stages.kind ('normal' | 'incoming'), um incoming por funil na posição 0, criado para funis existentes; incoming_pipeline_id opcional em whatsapp_config, instagram_config e site_channels.
   - Na entrada de mensagem (src/app/api/whatsapp/webhook/route.ts e src/lib/channels/inbound.ts), na mesma transação que resolve contato e conversa, com trava por conta + contato: reutilizar o único negócio aberto do contato; se não houver, criar na etapa incoming do funil do canal (nulo = primeiro funil). Duas mensagens simultâneas = um negócio.
   - POST /api/deals/[id]/incoming {action: 'accept' | 'reject'}, papel agent: aceitar move para a primeira etapa normal; recusar exclui o negócio e mantém contato e conversa.
   - Kanban: coluna Entrada com botões Aceitar e Recusar.
2. Ações novas de automação (RF-KOM-003 a 007)
   - Somar a AutomationStepType: create_task, move_deal_stage, assign_deal, start_flow (send_email fica para a Fase 3).
   - validate.ts, engine.ts, construtor visual e trigger-meta. O contexto do gatilho deal_stage_entered passa deal_id. Sem negócio = falha com log e sem efeito.
   - Idempotência por tabela automation_effects(account_id, effect_key único) com chave evento + passo.
   - move_deal_stage só para etapa do mesmo funil e conta; impedir laço na mesma cadeia.
   - start_flow: exportar de src/lib/flows uma função para iniciar fluxo manual para um contato, reaproveitando startNewRun e as travas das migrations 052/058.
   - POST /api/automations/[id]/apply-existing (admin): enfileira a execução para os negócios abertos que já estão na etapa, uma vez cada.
3. Rodízio real (RF-KOM-008)
   - Tabela assignment_cursors(account_id, scope 'conversation' | 'deal', last_user_id) avançada com FOR UPDATE; elegíveis: membros agent ou acima ativos na conta.
   - Substituir o comportamento atual de round_robin em assign_conversation (hoje sempre o primeiro perfil) e usar o mesmo serviço em assign_deal.
4. Agente de IA qualifica (RF-KOM-009 a 011)
   - Tabela ai_agent_actions (1 por conta): allowed_field_ids, stage_rules, handoff_task. PUT /api/ai/agent-actions (admin) e tela na página do agente.
   - Em src/lib/ai, ferramentas estruturadas set_field, move_stage e create_task para os provedores suportados, executadas pelos mesmos serviços das ações de automação, com autor "IA" no histórico. Campo fora da lista é ignorado. Falha nunca bloqueia a resposta ao cliente. O HANDOFF_SENTINEL atual continua funcionando; na passagem, criar a tarefa configurada para o responsável do negócio ou o agente de passagem.

TESTES (obrigatórios, cada RF com pelo menos um)
- Unidade: validação das quatro ações, prazo da tarefa, cursor de rodízio, ferramentas da IA.
- Integração (padrão de test-db existente): duas mensagens simultâneas do mesmo número, dois crons no mesmo evento, gatilho que move para a própria etapa, membro removido, fluxo inativo, IA tentando campo proibido.
- RLS: usuário da conta B não lê, cria, altera nem referencia objetos novos da conta A, por SQL e HTTP. Repetir com viewer e conta somente leitura.
- Regressão: suites atuais de automations, flows, ai, channels e marketing passam.
- Rodar npm run typecheck, npm run lint e npm run build.

ENTREGA
- Branch feat/kommo-fase-1, um PR em rascunho "Kommo • Fase 1 — Entrada, gatilhos, rodízio e IA que qualifica", seguindo .github/pull_request_template.md.
- No PR: tabela RF → arquivos → testes, migrations criadas, e os passos de homologação (aplicar migration em banco isolado, mandar mensagem nova, aceitar, ver tarefa e robô, conversar com a IA até qualificar).
- Atualizar docs/kommo/features.csv mudando para "sim" só as linhas cujos RF passaram.
- Depois PARE. A Fase 2 só começa com nova aprovação do Rogerio.
```
