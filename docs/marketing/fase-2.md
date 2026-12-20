# Marketing — Fase 2: públicos e campanhas de e-mail (SDD)

**Estado: APROVADA pelo responsável pelo produto em 20/12/2026.**
Transporte escolhido: **opção A** (API de Campanhas da Brevo, em lotes, atrás de
`CampaignTransport`), a recomendação da seção 2. Mudança de escopo muda este
documento primeiro.

Escopo: RF-MKT-013 a RF-MKT-023 e RNF-MKT-001, 002, 004 a 010 de
[spec.md](spec.md), aplicados sobre a [Fase 1](fase-1.md) já em `main`
(migrations 086, 087 e 088, rotas de `src/app/api/marketing`, `src/lib/marketing`).
Telas S03–S08 e S15 e fluxos F02–F04 e F10–F11 do [levantamento](recon.md).

## 1. Base verificada em main (após o PR #11)

| Leitura | Consequência para a Fase 2 |
|---|---|
| `086_marketing_capture.sql` | `mkt_campaigns`, `mkt_deliveries`, `mkt_events`, `mkt_counters`, `mkt_permissions` já existem com RLS, grants só para `service_role` nas operacionais e FK compostas por `account_id`. `mkt_deliveries.mail_kind` aceita só `confirm` e `welcome` e `permission_id` é obrigatório. `mkt_reserve` aplica cota diária, 450/h, 7–8 por minuto e bloqueios. `mkt_feedback` suprime e pausa o domínio (≥5% hard bounce ou ≥0,1% denúncia com ≥1.000 aceites em 24 h). `mkt_forget` atende exclusão. |
| `087` e `088` | `mkt_domains` ganhou `email_provider='brevo'`, `sender_local`, `sending_enabled`, `contract_approved`, `technical_approved` e `daily_limit` (1–10.800). Um remetente por conta. `mkt_brevo_event` correlaciona eventos sem confiar em conta declarada. |
| `src/lib/marketing/{brevo,mail,jobs,dashboard,core}.ts` | `EmailTransport.send()` envia uma mensagem pela API transacional (`POST /v3/smtp/email`). `marketingCron` roda dentro de `/api/automations/cron` (a cada minuto) com prazo de 37 s. `readDashboard`/`writeDashboard` concentram sessão, papel, origem, JSON e somente leitura. |
| `src/lib/broadcast-csv.ts`, `broadcast-audience.ts` | Parser CSV e seleção de público do disparo de WhatsApp. Reaproveitar o parser com limites próprios. Não acoplar campanhas de e-mail às tabelas de broadcast. |
| `src/lib/whatsapp/encryption.ts` | `encrypt`/`decrypt` com a chave da instalação. Usar para a credencial Brevo por conta (seção 4). |
| `.github/workflows/migrations.yml` | O CI aplica todas as migrations num Postgres limpo. **Não existe deploy automático de migrations para produção**: cada arquivo novo é aplicado manualmente pelo operador, na ordem, depois de conferir o histórico do banco. A 088 segue esse fluxo e ainda não foi aplicada por este trabalho. |

Próximo prefixo livre: **089**. Confirmar em `main` no início da implementação.

## 2. Decisão de transporte (precisa de aprovação)

A [Central de Ajuda da Brevo](https://help.brevo.com/hc/en-us/articles/360021196220)
diz que e-mails transacionais (SMTP ou API transacional) são estritamente
informativos e não devem conter conteúdo de marketing. Campanhas devem sair
pela plataforma de Marketing (Campaigns), inclusive por API. Por isso a
spec.md da Fase 1 já registrou: “Campanhas em massa ficam fora deste transporte”.

| Opção | Ganho | Custo |
|---|---|---|
| **A — API de Campanhas da Brevo, em lotes, atrás de `CampaignTransport` (recomendada)** | Segue a regra da Brevo. Não arrisca a conta que também envia confirmação e boas-vindas da Fase 1. Descadastro, bounce e denúncia nativos da Brevo, sincronizados com o CRM. | Os destinatários de cada lote são copiados para uma lista temporária na Brevo (suboperador LGPD). Cada conta do CRM precisa da própria conta Brevo, para que o bloqueio de um contato numa empresa não afete outra. |
| B — API transacional em lotes atrás do `EmailTransport` atual | Reaproveita toda a fila por destinatário da Fase 1. | Contraria a regra da Brevo. Uma suspensão derruba também a Fase 1, porque a chave é compartilhada. |

O restante deste documento descreve a **opção A**. O núcleo (públicos,
editor, congelamento, supressão, A/B, métricas e pausa) não depende do
transporte e vale para as duas. Se B for escolhida, só as seções 4 e 7.2 mudam.

## 3. Requisitos da Fase 2 (cada um com teste automático)

Os critérios de aceite são os de spec.md. Esta tabela fixa como cada um é atendido.

| ID | Implementação | Teste mínimo |
|---|---|---|
| RF-MKT-013 Perfil e conversões | Já servido por `GET M/contacts/[contactId]/events`. Acrescentar filtro por `kind` de campanha e paginação por cursor `(occurred_at desc, id)`. | Duas conversões em dias distintos aparecem em ordem decrescente; página 2 estável após inserção nova. |
| RF-MKT-014 Importação CSV | `POST M/imports` com `mode: 'preview' \| 'confirm'`. UTF-8, até 5 MB e 10.000 linhas, sem avaliar fórmulas (prefixos `= + - @` tratados como texto), lotes de 250 com chave `import_id + linha`. Só campos cadastrados. Consentimento nunca presumido: importados entram sem permissão de e-mail, a menos que a linha traga prova (`policy_version`, data, fonte) e o admin declare a origem. Declaração `purchased` recusa o arquivo inteiro. | 3 válidos, 1 inválido, 1 repetido → 3 aceitos, 2 descartados com motivo; reconfirmar com o mesmo digest não duplica; lista comprada → 422 sem gravação. |
| RF-MKT-015 Lista estática | `mkt_audiences.mode='static'` com membros explícitos em `mkt_members`. | Membros permanecem após mudança de perfil; saem só por remoção ou exclusão do contato. |
| RF-MKT-016 Segmento dinâmico | `mode='dynamic'`, árvore E/OU até 3 níveis, operadores por tipo em lista fechada (igual, diferente, contém, presente, ausente, intervalo, tem tag, evento recente). Compilada para consulta parametrizada no servidor, nunca SQL do usuário. Reavaliação incremental pelo cron e varredura por cursor a cada 5 min. Campo removido invalida a regra e pausa campanhas agendadas que dependem dela. | Santos E (tag A OU B): ao perder a última tag, sai em até 5 min; prévia descreve a regra em texto. |
| RF-MKT-017 Modelos | `mkt_assets.kind='email'` com `settings.template=true`. Criar campanha copia para nova família; o modelo nunca é alterado pela campanha. | Mudar o título da cópia não altera o modelo. |
| RF-MKT-018 Editor de blocos | Blocos tipados `text`, `heading`, `image` (com `alt` obrigatório), `button`, `divider`, `spacer`. JSON com esquema fechado e versão. Renderização HTML e texto simples no servidor; links só HTTPS sem credenciais nem porta; nenhum `script`, `on*`, `style` livre ou `iframe`. Ordenação por arrastar e por teclado (Alt+↑/↓). Prévias móvel (360 px) e desktop (600 px). | Ordem persiste; bloco com script → 422; imagem sem `alt` → 422; navegação só por teclado. |
| RF-MKT-019 Envio em massa | No disparo, congelar elegíveis em uma transação: união dos públicos, deduplicação por `recipient_hmac`, exclusão de supressões, permissões não concedidas, domínio pausado e contatos sem e-mail. Resumo com contagem por motivo. | Duas listas de 100 com 20 em comum e 5 bloqueados → 175 na fila e resumo explica 25. |
| RF-MKT-020 Agendar e cancelar | `send_at` em UTC e `zone` IANA. Hora inexistente recusada; hora repetida exige `offset`. Cancelar antes do início cancela todas as entregas e lotes não enviados. | 10h America/Sao_Paulo (−03) → 13:00Z; cancelar antes → zero chamadas ao provedor. |
| RF-MKT-021 A/B de assunto | Atribuição feita pelo CRM ao congelar: ordenar por hash `(campaign_id, contact_id)`, alternar A/B, ímpar extra para A. Cada variante vira uma lista e uma campanha Brevo própria, com corpo idêntico. Sem A/B nativo da Brevo. Nova tentativa mantém a variante. | 100 elegíveis → 50 A e 50 B; reprocessar o lote não troca ninguém. |
| RF-MKT-022 Relatório | `GET M/reports?campaign=&variant=`: enviados (destinatários de lotes aceitos pelo provedor), entregues, aberturas únicas e brutas, cliques únicos e brutos, bounces permanentes e temporários, denúncias e descadastros, todos separados. Taxas sobre enviados únicos da variante. Denominador zero → “sem base”. Aberturas e cliques só contam com consentimento de análise (regra da 087). Entrega sem evento fica “desconhecida”. | 100 enviados, 30 aberturas em 20 entregas → 20% únicas e 30 brutas. |
| RF-MKT-023 Reputação | Reusar `mkt_feedback`: eventos de campanha alimentam o mesmo cálculo por domínio. Ao pausar, cancelar lotes não enviados, registrar `mkt_events.kind='domain_paused'` e notificar admins pelo sistema de notificações existente. Retomada só por `POST M/campaigns/[campaignId]/resume` com motivo auditado. | 1.000 enviados e 50 hard bounces → domínio pausado, lotes seguintes cancelados, alerta criado. |

## 4. Transporte de campanhas (opção A)

Novo contrato em `src/lib/marketing/campaign-transport.ts`, separado do `EmailTransport` da Fase 1:

```ts
export interface CampaignBatch {
  batchId: string            // mkt_campaign_batches.id
  variant: 'A' | 'B'
  subject: string
  html: string
  text: string
  sender: { email: string; name?: string }
  recipients: { email: string; deliveryId: string }[]   // até 1.000 por lote
}
export interface CampaignTransport {
  prepare(batch: CampaignBatch): Promise<{ providerListId: string; providerCampaignId: string }>
  send(providerCampaignId: string): Promise<'accepted'>   // 2xx; ambíguo lança erro
  cleanup(providerListId: string): Promise<void>          // remove a lista temporária
  forget(email: string): Promise<void>                    // exclusão LGPD no provedor
}
```

Adaptador `brevoCampaignTransport(credential)` em `src/lib/marketing/brevo-campaigns.ts`,
usando a [API oficial](https://developers.brevo.com/reference) (conferir cada
endpoint e campo na implementação): criar lista, importar contatos na lista,
criar campanha de e-mail com `recipients.listIds`, enviar agora, consultar
estado, excluir lista e excluir contato. Mesmo padrão de `brevo.ts`: `redirect: 'error'`,
`cache: 'no-store'`, timeout de 5 s, erros classificados (429 cota, 401/403
pausa a conta, 4xx inválido, resposta ambígua → `unknown` sem reenvio).

**Credencial por conta.** Nova tabela `mkt_provider_accounts` guarda a chave
da conta Brevo de cada conta do CRM cifrada com `encrypt()`. Só o operador
grava, como na Fase 1. A chave nunca volta ao navegador, a log ou a JSONB.
Sem credencial própria, campanhas ficam bloqueadas com motivo em S15.
A chave de plataforma (`BREVO_API_KEY`) continua só para a Fase 1.

**Lotes.** O CRM continua dono do ritmo. A cada ciclo, o job forma lotes de
até 1.000 entregas `queued` da mesma variante, limitados pelo saldo de
`daily_limit` e da cota móvel (reserva em `mkt_counters`, mesma lógica de
`mkt_reserve` aplicada ao lote inteiro). Aquecimento: 50, 100, 250, 500 por dia
via `daily_limit`, alterado só pelo operador. Antes de `send`, revalidar no
banco cada destinatário (consentimento, supressão, contato existente, campanha
e domínio ativos) e retirar da lista quem mudou. Depois de `send` não há
recolhimento: o descadastro ocorrido durante o envio é honrado pela própria
Brevo e sincronizado de volta.

**Eventos.** Novo receptor `POST /api/marketing/brevo/campaigns` para
[webhooks de marketing](https://developers.brevo.com/docs/marketing-webhooks)
(delivered, opened, click, hard_bounce, soft_bounce, spam, unsubscribe).
Autenticação com segredo por conta (mesmo formato Bearer da Fase 1, conferir
suporte na Brevo; se não houver, token aleatório de 256 bits no caminho com hash
no banco). Correlação: `camp_id` → `mkt_campaign_batches.provider_campaign_id`
→ conta → HMAC do e-mail → `mkt_deliveries` do lote. Nunca confiar em conta
declarada. Deduplicação por `event_key`. Repetições 204, falha de banco 503.

**Supressão bidirecional.** Descadastro, denúncia e hard bounce vindos da
Brevo chamam `mkt_preference`/`mkt_feedback`. Supressões do CRM nunca entram
em lote, porque o congelamento e a revalidação as excluem.

## 5. Dados — migration 089 (somente na implementação)

Seguir o fragmento comum de spec.md (id, `account_id` com FK para accounts,
`created_at`, `updated_at` com trigger `mkt_stamp`, `unique(account_id,id)`,
RLS ligada, `revoke all` de `public, anon, authenticated`, `grant all` a
`service_role`, índice `(account_id, created_at desc)`, índice em cada FK composta).

```sql
-- mkt_audiences · listas estáticas e segmentos (configuração: SELECT admin por RLS)
name text not null, mode text not null check(mode in ('static','dynamic')),
rules jsonb not null, revision int not null check(revision>0),
status text not null default 'active' check(status in ('active','invalid','archived')),
unique(account_id,name)

-- mkt_members · associação atual (operacional: sem SELECT direto)
audience_id uuid not null, contact_id uuid not null, entered_at timestamptz not null,
unique(account_id,audience_id,contact_id),
foreign key(account_id,audience_id) references mkt_audiences(account_id,id) on delete cascade,
foreign key(account_id,contact_id) references contacts(account_id,id) on delete cascade

-- mkt_imports · uma importação CSV (operacional)
digest text not null, rows_total int not null, rows_accepted int not null, rows_rejected int not null,
origin text not null check(origin in ('own_form','event','customer_base','other')),
status text not null check(status in ('preview','confirmed','failed')),
errors jsonb not null,                      -- linha e motivo, sem conteúdo pessoal
audience_id uuid, unique(account_id,digest),
foreign key(account_id,audience_id) references mkt_audiences(account_id,id) on delete set null (audience_id)

-- mkt_campaign_audiences · públicos de uma campanha
campaign_id uuid not null, audience_id uuid not null, unique(account_id,campaign_id,audience_id),
foreign key(account_id,campaign_id) references mkt_campaigns(account_id,id) on delete cascade,
foreign key(account_id,audience_id) references mkt_audiences(account_id,id) on delete no action

-- mkt_campaign_batches · um lote enviado ao provedor
campaign_id uuid not null, variant text not null check(variant in ('A','B')),
size int not null check(size between 1 and 1000),
status text not null check(status in ('forming','prepared','accepted','unknown','failed','canceled')),
provider_list_id text, provider_campaign_id text unique, sent_at timestamptz, cleaned_at timestamptz,
foreign key(account_id,campaign_id) references mkt_campaigns(account_id,id) on delete no action

-- mkt_provider_accounts · credencial Brevo por conta (sem SELECT para authenticated)
provider text not null check(provider='brevo'), api_key_encrypted text not null,
webhook_secret_hash text not null, enabled boolean not null default false,
unique(account_id,provider)
```

Alterações nas existentes:

- `mkt_deliveries`: `mail_kind` passa a aceitar `campaign`; `permission_id` continua obrigatório (a permissão de e-mail concedida que autorizou a entrega); nova coluna `batch_id uuid` com FK composta para `mkt_campaign_batches` e índice; índice `(account_id, campaign_id, variant, status)`.
- `mkt_campaigns`: `name text not null default ''`, `kind text not null default 'transactional' check(kind in ('transactional','marketing'))` para separar as campanhas internas da Fase 1, `version int not null default 1` para controle otimista, `summary jsonb not null default '{}'` com contagens de exclusão.
- `mkt_reserve` e `mkt_feedback` não mudam de contrato; nova função `mkt_reserve_batch(a, domain, campaign, variant, size)` reserva cota e marca as entregas do lote em uma transação com `for update skip locked`.
- Novas funções `mkt_freeze_campaign(a, campaign, actor)` (congela, deduplica, distribui A/B, grava resumo) e `mkt_audience_refresh(a, audience)`, `security definer` só se necessário, sempre com `set search_path=public`, `revoke` de todos e `grant execute` a `service_role`.
- `redeem_invitation` (guarda de conta vazia da 085/086) e `mkt_forget` passam a considerar as novas tabelas. Testar exclusão integral da conta em banco descartável.

## 6. Contratos HTTP — um `route.ts` por recurso

M = `/api/marketing`. Escritas por `writeDashboard` (origem local, JSON, papel,
somente leitura); leituras por `readDashboard`. Erros: 401, 403, 404 para objeto
de outra conta, 409 conflito ou versão desatualizada, 422 dados inválidos.
Cada rota aceita só o método e o caminho listados.

| Arquivo | Método | Papel | Entrada → saída |
|---|---|---|---|
| `imports/route.ts` | POST | admin | CSV (base64 no JSON), mapeamento, origem, `mode` preview ou confirm com digest → contagens, erros por linha, `audience_id` opcional |
| `audiences/route.ts` | GET | viewer | cursor → nome, modo, tamanho, estado |
| `audiences/route.ts` | POST | admin | nome, modo, IDs ou regras, `mode` simulate ou save → tamanho, amostra de até 10 (nome e e-mail mascarado), revisão |
| `audiences/[audienceId]/route.ts` | PATCH | admin | versão, nome, regras, IDs a incluir ou remover → nova revisão |
| `templates/route.ts` | GET, POST | viewer / admin | blocos → ID do modelo e prévia |
| `campaigns/route.ts` | GET | viewer | cursor e estado → lista com contagens |
| `campaigns/route.ts` | POST | admin | nome, modelo ou blocos, assuntos (1–2), públicos, domínio → rascunho e elegíveis estimados |
| `campaigns/[campaignId]/route.ts` | GET, PATCH | viewer / admin | versão e campos de rascunho → campanha |
| `campaigns/[campaignId]/preview/route.ts` | POST | admin | variante, contato de teste interno → HTML e texto renderizados (sem envio) |
| `campaigns/[campaignId]/schedule/route.ts` | POST | admin | versão, `action` send_now, schedule ou cancel, instante, zona, offset → estado e resumo |
| `campaigns/[campaignId]/resume/route.ts` | POST | admin | versão e motivo → agendada ou 409 com bloqueio |
| `reports/route.ts` (existente) | GET | viewer | acrescentar `campaign` e `variant` → agregados sem destinatários |
| `brevo/campaigns/route.ts` | POST | Brevo, segredo por conta | evento de marketing → 204 / 401 / 503 |

Envio de teste para endereço externo fica fora desta fase.

Páginas em `src/app/(dashboard)/marketing/`: `audiences`, `imports`, `campaigns`,
`campaigns/[campaignId]` (editor, públicos, agendamento, relatório). Textos
nas quatro línguas de `messages/`. WCAG 2.2 AA conforme RNF-MKT-007.

## 7. Execução assíncrona

Tudo dentro de `marketingCron` (sem novo cron na Vercel), respeitando o prazo de 37 s
e reservando orçamento para as tarefas da Fase 1.

1. **Agendador.** Campanhas `scheduled` vencidas → `mkt_freeze_campaign` → `sending`. Páginas de 250.
2. **Lotes.** Por conta com credencial ativa e domínio liberado: `mkt_reserve_batch` → `prepare` → revalidação → `send` → `accepted`. Falha antes do `send`: lote volta a `forming` com retentativa em 1, 5, 15 e 60 min. Resposta ambígua do `send`: `unknown`, sem reenvio, conciliação pela consulta de estado da campanha no provedor.
3. **Limpeza.** Lote `accepted` há mais de 72 h: `cleanup` da lista e `cleaned_at`.
4. **Segmentos.** Reavaliação incremental por contato alterado e varredura por cursor a cada 5 min.
5. **Fechamento.** Campanha sem entregas `queued` nem lotes pendentes → `done`.

Logs por `logMarketingFailure` com tarefa, código e conta. Nenhum e-mail, corpo, token ou chave.

## 8. LGPD

- Só entra em lote quem tem permissão de e-mail `granted` com prova (double opt-in da Fase 1 ou prova declarada na importação). Importação sem prova cria contato sem permissão.
- Todo e-mail de campanha tem descadastro visível e `List-Unsubscribe` / `List-Unsubscribe-Post` (os da Brevo, que sincronizam de volta). O link de preferências da Fase 1 continua válido.
- A Brevo é suboperadora: só recebe e-mail e o necessário para o envio, em lista temporária removida em até 72 h após o envio. Registrar isso no aviso de privacidade da conta (pendência jurídica).
- `mkt_forget` passa a chamar `CampaignTransport.forget()` e apagar `mkt_members` e entregas do contato. Métricas agregadas permanecem.
- Retenção: eventos identificáveis 180 dias (já no cron); erros de importação sem PII.

## 9. Plano de testes

- **Unidade (Vitest, junto do módulo):** parser CSV e fórmulas, compilador de regras, sanitização de blocos e render, distribuição A/B, fuso e horário de verão, taxas e “sem base”, classificação de erros do adaptador.
- **Banco (PGlite, padrão de `database.test.ts`):** migration 089 sobre 086–088, RLS das novas tabelas, congelamento com sobreposição e bloqueados, reserva de lote concorrente, pausa por bounce/denúncia cancelando lotes, exclusão de conta e de titular.
- **Rotas:** método e caminho exatos, papéis viewer/agent/admin/owner, somente leitura, origem, versão otimista, 404 cruzado.
- **Transporte simulado:** nenhum teste chama a Brevo real. Simular 429, 401, resposta ambígua, webhook repetido, webhook de outra conta, `camp_id` desconhecido.
- **Teste transversal obrigatório** de spec.md repetido para todas as novas relações e rotas.
- **Carga (RNF-MKT-002):** 10.000 destinatários com relógio virtual; enfileirar em até 5 min, sem duplicação após reinício.

## 10. Pronto quando

Todos os RF acima com teste verde no CI (lint, typecheck, test, build e
“Apply to a clean database”), totais reconciliam por endereço e variante, domínio
pausado bloqueia novos lotes, cancelamento impede qualquer chamada ao provedor,
e homologação com transporte simulado passa. Homologação não libera produção:
liberar exige credencial Brevo própria da conta, domínio autenticado,
`sending_enabled`, aprovações do operador e `MARKETING_SEND_ENABLED=true`.

## 11. Fora desta fase

Jornadas (Fase 3), landing pages, pop-ups e score (Fase 4), envio de teste
para endereço externo, otimização de horário, A/B de conteúdo, envio por
WhatsApp em campanha.

## 12. Pendências para aprovação

1. ~~Escolher o transporte (seção 2).~~ Decidido: opção A.
2. Confirmar conta Brevo própria por empresa cliente (plano Marketing da Brevo
   compatível com o volume). Sem ela, campanhas ficam bloqueadas.
3. Validação jurídica do texto sobre a Brevo como suboperadora.
