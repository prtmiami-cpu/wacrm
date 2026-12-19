# Marketing — Fase 1

Escopo de [RF-MKT-001 a RF-MKT-012](spec.md). A publicação do formulário permite capturar pedidos com o transporte bloqueado. A confirmação por e-mail e as boas-vindas dependem da liberação do transporte. O número da fila não comprova entrega final.

## Homologação

1. Em banco isolado com o esquema até 085, aplicar 086_marketing_capture.sql antes da versão de aplicação. No projeto existente, verificar o histórico primeiro. Não repetir a migration em um banco já atualizado.
2. Configurar uma conta de teste com plano válido, um canal do site habilitado para formulário, origem HTTPS explícita e um funil com etapa. A incorporação é restrita pelo navegador via frame-ancestors. Lista vazia só permite o próprio aplicativo. Passar os parâmetros UTM na URL do iframe quando houver consentimento para medição.
3. Definir o segredo estável de Marketing antes da primeira captura. A ausência dele usa a chave de criptografia da instalação como base de derivação. Não trocar a base sem planejar a preservação dos bloqueios e dos links existentes.
4. Em Marketing, verificar o subdomínio, selecionar canal, funil, etapa e campos, preencher aviso e boas-vindas, revisar o rascunho e publicar. O remetente de Marketing é separado de autenticação e cobrança. Não alterar os MX da raiz.
5. Enviar com e sem telefone, com e sem opt-in, e repetir o mesmo requestId. Conferir a ficha, a caixa de entrada, um único cartão aberto e a origem apenas com consentimento. Conflitos de identidade ou vários negócios ativos entram em revisão. Consultar form_submissions com review_needed na conta correspondente. Não unir registros automaticamente.
6. Rodar os testes em src/lib/marketing. O teste de banco usa PGlite com os papéis e esquemas auxiliares do Supabase simulados, aplica as migrations existentes, verifica RLS e testa o fluxo com caixa em memória. A suíte não envia e-mail real.
7. Testar os direitos do titular apenas em contatos sintéticos. A exclusão do proprietário exige protocolo, identidade verificada e liberação de retenção. Ela remove o contato e suas conversas pelo relacionamento do CRM, mantém os negócios anonimizados e os contadores. Examinar separadamente referências externas, anexos e obrigações legais antes de atender um pedido real.

## Limites operacionais

- O piloto suporta um par conta/remetente por implantação. As demais contas mantêm dados independentes e não usam as credenciais do piloto. O cron de automações usa a etapa posterior à resposta para Marketing. Informar a conta e o host para processar a fila e a manutenção desse piloto.
- O transporte fica desabilitado por padrão. A proibição contratual de marketing em massa continua válida. Manter as autorizações desativadas até comprovação contratual e técnica. A cota de 450 por hora não é autorização. Não há inscrição automática em programas de denúncia nem contratação de serviços.
- Usar os nomes de configuração de .env.example somente no servidor. Conferir SPF, DKIM, DMARC com relatórios, retorno VERP, PTR, TLS, credenciais SMTP na porta 587, IMAP seguro na 993 e pastas Processados e Revisar. Validar assinatura DKIM efetiva no servidor. STARTTLS obrigatório. Caixa de retorno exclusiva com mensagens de teste e verificação de origem dos relatórios pelo servidor de correio.
- A checagem de reputação é externa. Registrar o instante ISO 8601 em MARKETING_REPUTATION_CHECKED_AT apenas após avaliação favorável. Sem confirmação recente o transporte bloqueia. Escalonar a cota diária de 50 para 100, 250 e 500 depois de avaliar os indicadores. O sistema aplica o menor teto disponível. Não liberar mensagens antigas sem revisar consentimentos e pendências.
- Conferir falhas e itens sem confirmação por domínio. Um aceite SMTP não garante entrega. Se a resposta se perder, conciliar pelo identificador sem repetir o envio. Se a política mudar, desativar o transporte imediatamente. Manter a migration e os registros para preservar supressões. Não fazer rollback destrutivo.
