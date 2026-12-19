# Cobrança do SaaS (Asaas) e chat da equipe

Fase 5 da spec v2 (RF13). Builds on phase 1 (migration 070 and `src/lib/billing/access.ts`).

## Planos

Definidos em `src/lib/billing/plans.ts`. A IA está incluída em todos (a plataforma fornece a chave).

| Plano | Preço/mês | Usuários | Respostas de IA/mês |
| --- | --- | --- | --- |
| Essencial | R$ 97 | 3 | 1.000 |
| Profissional | R$ 197 | 10 | 5.000 |

Os valores são provisórios até a confirmação comercial. Mudar o preço é mudar uma linha nesse arquivo.

## Fluxo

1. Um admin abre **Plano e cobrança** (`/billing`), escolhe plano, Pix ou cartão, e informa CPF/CNPJ.
2. `POST /api/billing/checkout` cria (ou reaproveita) o cliente e a assinatura mensal no Asaas e devolve o
   link da fatura. O pagamento (Pix ou cartão) acontece na página do Asaas; dados de cartão não passam pelo CRM.
   Trocar de plano atualiza a assinatura existente em vez de abrir outra.
3. O Asaas chama `POST /api/billing/webhook` (cabeçalho `asaas-access-token`):

| Evento | Efeito na conta |
| --- | --- |
| `PAYMENT_RECEIVED`, `PAYMENT_CONFIRMED` | `active`, limpa `past_due_since` |
| `PAYMENT_OVERDUE` | `past_due`; guarda a data da primeira falha |
| `SUBSCRIPTION_DELETED`, `SUBSCRIPTION_INACTIVATED` | `canceled` (só a assinatura atual) |

Cada evento é gravado em `billing_events` pelo id do Asaas, então uma reentrega não é aplicada duas vezes.
`access.ts` transforma o estado em acesso total ou só leitura (7 dias após a falha).

## Configuração

Variáveis em `.env.example`: `ASAAS_API_KEY`, `ASAAS_API_URL` (padrão: sandbox) e `ASAAS_WEBHOOK_TOKEN`.

## Chat da equipe

`/team-chat`: uma sala por empresa, ao vivo (Supabase Realtime). Tabela `team_messages` (migration 081) com RLS:
só membros da empresa leem e escrevem, cada um posta como si mesmo, autor apaga a própria mensagem e admin
apaga qualquer uma. Mensagens não são editadas.
