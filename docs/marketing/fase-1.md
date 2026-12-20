# Marketing — Fase 1

Escopo de [RF-MKT-001 a RF-MKT-012](spec.md). A publicação do formulário permite capturar pedidos com o transporte bloqueado. A confirmação por e-mail e as boas-vindas dependem da liberação do transporte. O número da fila não comprova entrega final.

**Fase 1 em produção: PARCIAL**. Canal de e-mail ausente. A publicação
do PR não autoriza envio. O procedimento abaixo é para a versão com a 088.

## Homologação

1. Em banco isolado com o esquema até 085, aplicar 086_marketing_capture.sql, 087_marketing_brevo.sql e 088_brevo_domain_verification.sql, nessa ordem, antes da versão de aplicação. No projeto existente, verificar o histórico primeiro. Não repetir a migration em um banco já atualizado.
2. Configurar uma conta de teste com plano válido, um canal do site habilitado para formulário, origem HTTPS explícita e um funil com etapa. A incorporação é restrita pelo navegador via frame-ancestors. Lista vazia só permite o próprio aplicativo. Passar os parâmetros UTM na URL do iframe quando houver consentimento para medição.
3. Definir o segredo estável de Marketing antes da primeira captura. A ausência dele usa a chave de criptografia da instalação como base de derivação. Não trocar a base sem planejar a preservação dos bloqueios e dos links existentes.
4. Em Marketing, verificar o subdomínio, selecionar canal, funil, etapa e campos, preencher aviso e boas-vindas, revisar o rascunho e publicar. O remetente de Marketing é separado de autenticação e cobrança. Não alterar os MX da raiz.
5. Enviar com e sem telefone, com e sem opt-in, e repetir o mesmo requestId. Conferir a ficha, a caixa de entrada, um único cartão aberto e a origem apenas com consentimento. Conflitos de identidade ou vários negócios ativos entram em revisão. Consultar form_submissions com review_needed na conta correspondente. Não unir registros automaticamente.
6. Rodar os testes em src/lib/marketing. O teste de banco usa PGlite com os papéis e esquemas auxiliares do Supabase simulados, aplica as migrations existentes, verifica RLS e testa o fluxo com caixa em memória. A suíte não envia e-mail real.
7. Testar os direitos do titular apenas em contatos sintéticos. A exclusão do proprietário exige protocolo, identidade verificada e liberação de retenção. Ela remove o contato e suas conversas pelo relacionamento do CRM, mantém os negócios anonimizados e os contadores. Examinar separadamente referências externas, anexos e obrigações legais antes de atender um pedido real.

## Contrato HTTP e manutenção da fase 1

A refatoração mantém os endereços e formatos usados no painel. Cada rota aceita
apenas o método e o caminho documentados. Sufixos extras deixam de ser aceitos.
Usar nomes descritivos no TypeScript e manter as chaves dos contratos SQL,
os identificadores dos links assinados e as colunas existentes.

| Caminho relativo a /api/marketing | Método | Papel mínimo |
|---|---|---|
| reports | GET | viewer |
| contacts/[contactId]/events | GET | viewer |
| domains | POST | admin |
| assets | POST | admin |
| assets/[assetId]/publish | POST | admin |
| privacy/requests | POST | owner |

Os POST do painel exigem origem local e JSON. Consultar a permissão de escrita
da conta antes de editar domínio, criar formulário ou publicar. O exercício
de direitos de privacidade continua disponível durante a suspensão do plano.
Manter os fluxos públicos de preferências e do webhook separados da sessão do painel.
Validar esses limites, os parâmetros e o isolamento por conta com testes de rota.

## Canal Brevo

1. Registrar o domínio de envio em Marketing. O operador vincula a conta ao
   domínio por identificadores conferidos, com acesso administrativo ao banco.
   A aprovação é exclusiva do operador, inclusive quando o usuário do CRM
   é admin. A migration preserva RLS e não habilita nenhuma conta.

   ```sql
   update public.mkt_domains
   set email_provider='brevo', sender_local='contato', daily_limit=50,
       sending_enabled=false, technical_approved=false, contract_approved=false
   where account_id=:account_id and id=:domain_id and purpose='email'
     and host='news.example.com' and email_provider is null;
   ```

2. Autenticar o domínio no Brevo. Copiar do painel o TXT de verificação e
   os seletores DKIM exatos. Manter um único DMARC. Não duplicar SPF nem
   alterar MX da raiz. Verificar o remetente e a política de rastreamento.
   Impedir rastreamento automático sem consentimento no provedor antes da
   aprovação técnica. O CRM descarta aberturas e cliques sem consentimento.
3. A credencial de plataforma é compartilhada entre domínios provisionados
   pelo operador. Na Vercel, usar Sensitive em Production para BREVO_API_KEY
   e BREVO_WEBHOOK_SECRET (aleatório independente, pelo menos 32 bytes).
   MARKETING_SEND_ENABLED permanece false. Configurações da conta pertencem
   a mkt_domains. O cron confere domínio autenticado e verificado via
   [API oficial](https://developers.brevo.com/reference/get-domains).
4. Após o deploy, registrar um [webhook transacional](https://developers.brevo.com/docs/transactional-webhooks)
   sem lote em https://example.com/api/marketing/brevo com
   [autenticação Bearer](https://developers.brevo.com/docs/secured-webhooks)
   usando BREVO_WEBHOOK_SECRET. Selecionar entrega, abertura, clique,
   bounce permanente e temporário, endereço inválido, spam e descadastro.
   O receptor cruza message-id ou X-Mailin-custom assinado com o HMAC
   do destinatário da reserva. Não usa conta declarada pelo evento.
   Repetições retornam 204. Falha temporária do banco retorna 503.
5. Antes de qualquer liberação, exigir autorização explícita, revisão de
   consentimento e fila antiga, homologação, limites do plano e domínio verificado.
   O bloqueio global e sending_enabled são independentes de contract_approved,
   technical_approved e da verificação automática do domínio no Brevo
   (`checked_at` com menos de 24 h). A 088 remove a data manual de reputação
   do IP, gerenciado pelo provedor. Manter a pausa automática por devoluções
   permanentes e denúncias (RF-MKT-023).
   HTTP 201 indica aceite. Resultado ambíguo exige conciliação manual.
   Os limites móveis da 086 continuam em vigor.
6. Para suspender, desligar sending_enabled por conta e manter a recepção de
   eventos. Preservar a migration e as supressões. Não ativar SMTP na VPS.

### Confirmação em navegadores com política no-referrer

O GET nunca confirma a inscrição. Somente o botão de confirmação inicia um
POST para o mesmo site. Manter no-referrer sem divulgar o caminho assinado,
sem redirecionar e sem relaxar a validação de Origin. Um formulário HTML
nativo pode enviar Origin nulo com essa política. Usar Fetch em modo cors
com URL relativa fixa para a confirmação e mostrar o resultado na página.
Falhas não devem mostrar sucesso nem repetir o envio automaticamente.
O descadastro continua disponível sem JavaScript.
