# Prompt para o Codex — implementar a Fase 2 do Marketing

> Usar somente depois que o Rogerio aprovar por escrito `docs/marketing/fase-2.md`
> e escolher o transporte da seção 2. Se ele escolher a opção B, ajustar as
> seções 4 e 7.2 da spec primeiro, em PR próprio, e só então usar este prompt.

---

Você vai trabalhar no repositório github.com/prtmiami-cpu/wacrm (Next.js 16 App Router, TypeScript, Supabase, Vercel Pro). A tarefa é IMPLEMENTAR a Fase 2 do módulo de Marketing (públicos e campanhas de e-mail) exatamente como está em `docs/marketing/fase-2.md`, já aprovada. Siga SDD: a especificação manda. Se encontrar algo na spec que não fecha com o código, pare e descreva a divergência no PR em vez de improvisar.

REGRAS
- Leia antes de escrever: `AGENTS.md` (esta versão do Next.js tem mudanças; leia o guia em `node_modules/next/dist/docs/` antes de criar rotas), `docs/marketing/spec.md`, `docs/marketing/fase-1.md`, `docs/marketing/fase-2.md`, as migrations 086, 087 e 088, todo `src/lib/marketing/`, `src/app/api/marketing/` e `src/app/(dashboard)/marketing/`.
- Siga o padrão existente: `account_id` em toda tabela, FK compostas `(account_id, id)`, RLS ligada, grants como na 086, trigger `mkt_stamp`, funções com `set search_path=public`, `revoke` de todos e `grant execute` a `service_role`.
- Uma migration nova: `supabase/migrations/089_marketing_campaigns.sql` (confirme que 089 está livre em `main`). Não edite migrations antigas.
- Um `route.ts` por recurso, exatamente os caminhos e métodos da seção 6. Escritas por `writeDashboard`, leituras por `readDashboard`. Nada de rota catch-all.
- Nomes descritivos em TypeScript. Sem abreviações de uma letra fora de laços curtos.
- Nenhuma chamada real à Brevo em teste. Nenhuma chave, e-mail real ou token em código, teste, log ou documentação.
- Não altere o comportamento da Fase 1 (confirmação, boas-vindas, captura, preferências, webhook transacional). `MARKETING_SEND_ENABLED` continua false.
- Não aplique migration em produção. Não faça deploy. Não faça merge.

ETAPAS (um commit por etapa, testes verdes em cada uma)
1. Migration 089 (seção 5): novas tabelas, alterações em `mkt_deliveries` e `mkt_campaigns`, funções `mkt_freeze_campaign`, `mkt_reserve_batch`, `mkt_audience_refresh`, atualização de `redeem_invitation` e `mkt_forget`. Teste em PGlite no padrão de `src/lib/marketing/database.test.ts`: RLS, congelamento (RF-019), A/B (RF-021), reserva concorrente, pausa (RF-023), exclusão de conta e de titular.
2. Domínio puro em `src/lib/marketing/`: `audiences.ts` (compilador de regras com lista fechada de campos e operadores), `imports.ts` (CSV reaproveitando `src/lib/broadcast-csv.ts`, limites e fórmulas), `blocks.ts` (esquema, sanitização, render HTML e texto), `schedule.ts` (fuso, hora inexistente e repetida), `metrics.ts` (taxas e “sem base”). Testes unitários de cada RF da seção 3.
3. Transporte: `campaign-transport.ts` (interface) e `brevo-campaigns.ts` (adaptador). Antes de codificar, confira na referência oficial da Brevo cada endpoint e campo usado e cite os links no PR. Testes com `fetch` simulado: 429, 401/403, 4xx, resposta ambígua.
4. Credencial por conta: leitura de `mkt_provider_accounts` com `decrypt()` de `src/lib/whatsapp/encryption.ts`, só no servidor.
5. Jobs dentro de `marketingCron` (seção 7), respeitando o prazo atual e sem novo cron na Vercel.
6. Receptor `src/app/api/marketing/brevo/campaigns/route.ts` (seção 4, Eventos), com testes de correlação, outra conta, repetição (204) e banco indisponível (503).
7. Rotas da seção 6 com testes de método, caminho, papel (viewer, agent, admin, owner), somente leitura, origem, versão otimista e 404 cruzado.
8. Telas em `src/app/(dashboard)/marketing/`: públicos, importação, campanhas e campanha (editor de blocos com teclado, prévia móvel e desktop, públicos, agendamento, relatório). Textos em `messages/{pt,en,es,ko}.json`. WCAG 2.2 AA.
9. Teste transversal obrigatório de `spec.md` para todas as novas relações e rotas.
10. Atualize `docs/marketing/fase-2.md` só na seção de homologação (crie-a no fim, no formato da `fase-1.md`), com a ordem de aplicação 086 → 087 → 088 → 089.

ENTREGA
- Um PR em rascunho contra `main`, com a tabela RF → arquivo de teste, a lista de links oficiais da Brevo conferidos e qualquer divergência encontrada com a spec.
- CI verde: “Lint, typecheck, test, build” e “Apply to a clean database”.
- Pare e aguarde revisão.
