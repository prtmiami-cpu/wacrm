# Replika CRM v2 — módulo de Marketing (SDD)

Especificação aprovada para a fase 1. A [especificação v2](../spec-v2.md) continua vigente. Este complemento detalha RF03, RF05–08, RF10, RF12, RF13 e RNF01–04. Mudança de escopo muda o documento primeiro. Implementação depende de aprovação escrita do responsável pelo produto.

## Revisão do canal de e-mail da fase 1

**Fase 1 em produção: PARCIAL**. Captura implantada. Canal de e-mail ausente.
Esta revisão substitui as instruções de SMTP próprio, IMAP, VERP e VPS para
RF-MKT-007/008/010/011. A operação usa a API transacional Brevo somente para
confirmação e boas-vindas. Campanhas em massa ficam fora deste transporte.
O transporte das campanhas da Fase 2 está proposto em [fase-2.md](fase-2.md), seção 2.

- RF-MKT-007 exige vínculo da conta ao domínio pelo operador, autenticação
  e verificação no Brevo, aprovações contratual e técnica,
  cota por conta e chave geral de envio desligada por padrão. O provedor
  gerencia o IP, o retorno e a assinatura. Nenhum fallback para SMTP.
  A proteção de reputação no Brevo consiste na verificação automática do domínio
  (`checked_at` com menos de 24 h) e na pausa por devoluções permanentes ou
  denúncias de RF-MKT-023. Não há controle manual diário do IP.
- RF-MKT-008 preserva EmailTransport, reserva exclusiva, consentimento,
  cotas e resultado incerto sem reenvio automático.
- RF-MKT-010/011 exigem Bearer, vínculo da entrega ao destinatário e
  deduplicação transacional. Descadastro, denúncia e bounce permanente
  suprimem imediatamente. Bounce temporário conserva a política da 086.
  Abertura e clique dependem do consentimento de análise da mesma captura.
  A recepção de eventos funciona mesmo com saídas desligadas.

## Base verificada em main, 7e6619f

| Leitura | Consequência para Marketing |
|---|---|
| README.md, AGENTS.md, CHANGELOG.md, CONTRIBUTING.md, docs/spec-v2.md, docs/docker.md e vercel.json | Next.js 16, App Router e TypeScript. Páginas em `src/app/(dashboard)`, handlers em `src/app/api/**/route.ts`, domínio em `src/lib`, testes Vitest junto do módulo. Vercel Pro, Node 22 conforme v2. |
| docs/auth-emails.md, docs/billing.md, src/lib/auth/{account,roles}.ts, migrations 017–020, 047, 055, 070 e 080 | Sessão Supabase, conta em profiles, hierarquia owner > admin > agent > viewer. Preservar e-mails de autenticação e cobrança. Respeitar somente leitura após carência. |
| docs/canais.md, src/lib/site/{http,public,service}.ts, 001, 022, 036, 063 e 075 | site_channels, form_submissions, contacts, conversations e messages já atendem captura. O formulário permite só e-mail. A coluna phone original é obrigatória. Usar o serviço de canais e excluir identidade sem número real do WhatsApp. |
| docs/multi-waba.md, docs/whatsapp-connection-troubleshooting.md, src/lib/whatsapp/{engine-send,meta-api}.ts, 013–015, 057 e 067 | whatsapp_config e message_templates são da conta. O número vem da configuração ativa. O webhook existente resolve o número receptor. |
| docs/public-api.md, docs/mcp.md, src/lib/auth/api-context.ts, 026 e 028 | A API v1 tem escopos próprios. Nenhuma chave de API ganha acesso implícito ao novo painel. Não expor novas ações MCP. |
| src/lib/automations/{engine,stage-events,validate}.ts, src/lib/flows/engine.ts, src/lib/cron/auth.ts, 006, 010, 045, 051, 052, 058, 065 e 072 | Automations já tem árvore e retomada. Flows é o motor conversacional. Cron de automations a cada minuto, flows a cada cinco. Integrar nutrição no primeiro. |
| src/lib/deals/lead-score.ts, 002, 068 e 071 | A nota de 0 a 100 do cartão considera etapa, atividade, valor e prazo. Manter essa nota separada dos dois eixos do contato. |
| Inventário de supabase/migrations, de 001_initial_schema.sql a 085_redeem_invitation_all_v2_tables.sql | Numeração com lacunas. Reservar o próximo prefixo livre em main somente na implementação. A verificação de conta vazia da 085 precisa contemplar os novos registros antes de aceitar convite. |

Não existe índice ou README dentro de docs na revisão analisada. A navegação parte deste documento, do [levantamento de telas e fluxos](recon.md) e da [matriz de escopo](features.csv).

## Objetivo e escopo

Anúncio → visita consentida → formulário → contato único → nutrição → oportunidade no funil → conversa e venda pelo WhatsApp. O vendedor vê qual oferta converteu e quem deve atender. O responsável de marketing consegue medir captação e entrega sem montar outra base de leads.

Entram os itens must e should da matriz, na ordem das quatro fases. Could e skip ficam fora. Não entram compra de mídia, redes sociais, autenticação paralela, cópia visual de terceiros, outro provedor de WhatsApp ou alterações de cobrança. Usar o tema e as traduções do Replika. Nenhuma chave real em documentação, cliente ou log.

## Requisitos (cada um precisa de teste automático)

L indica a linha física de features.csv, contando o cabeçalho como 1. No CSV, “no” indica paridade completa ainda não homologada no módulo, mesmo quando há infraestrutura reutilizável. Original “parcial” indica evidência da função geral, sem confirmação do comportamento específico. Os critérios são contratos do Replika.

| ID | Fase | Função | Tela / fluxo / CSV | Dado | Quando | Então |
|---|---|---|---|---|---|---|
| RF-MKT-001 | 1 | Formulário incorporável | S01 S02 / F01 / L2 | um canal com origem autorizada | o admin publica e incorpora a versão | a prévia coincide com os campos do iframe e outra origem recebe 403. |
| RF-MKT-002 | 1 | Campos personalizados | S01 S04 / F01 / L3 | um campo de seleção do CRM | chega opção válida | a ficha recebe o valor uma vez e uma opção desconhecida resulta em 422 sem gravação. |
| RF-MKT-003 | 1 | Conversão e UTM | S02 S04 / F01 / L4 | uma visita com medição permitida e utm_source=busca | o navegador repete o mesmo envio | há uma submissão, um evento de origem busca e uma conversa. |
| RF-MKT-004 | 1 | Identidade do lead | S02 S04 / F01 / L5 | um e-mail já cadastrado e nenhum telefone | chega nova conversão | o mesmo contato recebe o evento e nenhum número fictício é usado para envio. |
| RF-MKT-005 | 1 | Consentimento por finalidade | S02 S04 / F01 / L6 | caixas desmarcadas para e-mail e WhatsApp | o visitante recusa ambas e envia pedido comercial | a ficha registra versão, data e recusa e nenhuma comunicação promocional sai. |
| RF-MKT-006 | 1 | Double opt-in | S02 S17 / F01 / L7 | um aceite de e-mail pendente | o titular confirma em até 24 h e repete a ação | só a primeira confirmação habilita nutrição e link vencido não habilita. |
| RF-MKT-007 | 1 | Domínio de envio | S15 S07 / F10 / L8 | um domínio cadastrado | o admin solicita ativação ou o job diário verifica a conta | SPF, DKIM, DMARC, MX de retorno e PTR são verificados automaticamente e qualquer falha ou impedimento contratual bloqueia envios com motivo em S15. |
| RF-MKT-008 | 1 | Boas-vindas automáticas | S01 S17 S04 / F01 / L9 | uma conversão confirmada com modelo selecionado | dois workers recebem o evento | existe uma única entrega lógica e o resultado aparece na ficha. |
| RF-MKT-009 | 1 | Entrada no funil | S01 S11 / F01 / L10 | uma oferta com etapa definida | o servidor aceita duas conversões distintas do mesmo lead | um só negócio ativo para o destino é criado ou reutilizado mesmo sem aceite promocional. |
| RF-MKT-010 | 1 | Descadastro obrigatório | S07 S17 S08 / F10 / L11 | uma campanha na fila | o titular usa a ação de descadastro do e-mail | o endereço sai da fila antes do próximo envio e repetir devolve sucesso. |
| RF-MKT-011 | 1 | Bounces e denúncias | S15 S08 / F10 / L12 | uma mensagem aceita por SMTP | chega duas vezes o mesmo DSN permanente ou relatório individual de abuso válido | há uma supressão imediata e um evento por ocorrência. Descadastro em um clique é contabilizado separadamente. |
| RF-MKT-012 | 1 | Exclusão LGPD | S04 S15 S08 / F11 / L13 | um pedido de titular validado | o proprietário executa a exclusão | histórico identificável e filas somem, métricas agregadas permanecem e a outra empresa fica intacta. |
| RF-MKT-013 | 2 | Perfil e conversões | S03 S04 / F02 / L14 | duas ofertas convertidas em dias distintos | o agente abre a ficha | vê origem, horário e oferta em ordem decrescente com paginação estável. |
| RF-MKT-014 | 2 | Importação CSV | S03 S04 / F02 / L15 | um CSV com 3 válidos, 1 inválido e 1 repetido | o admin mapeia e confirma | a prévia e o resultado mostram 3 aceitos e 2 descartados com motivo sem presumir consentimento. Lote declarado como comprado é recusado integralmente. |
| RF-MKT-015 | 2 | Lista estática | S03 S05 / F02 / L16 | dois IDs selecionados | a lista é salva e o perfil de um muda | os dois continuam até remoção explícita ou exclusão. |
| RF-MKT-016 | 2 | Segmentos dinâmicos | S05 S04 / F03 / L17 | a regra cidade igual a Santos E (tag A OU tag B) | um contato de Santos perde a última tag elegível | sai do segmento em até cinco minutos e a prévia explica a regra. |
| RF-MKT-017 | 2 | Modelos reutilizáveis | S06 / F04 / L18 | um modelo salvo | o editor cria nova campanha e muda o título | o original permanece intacto e a prévia usa a cópia. |
| RF-MKT-018 | 2 | Editor de blocos | S06 / F04 / L19 | texto, imagem com alternativa e botão | o editor arrasta ou usa teclado e salva | a ordem persiste na prévia móvel e desktop e scripts são recusados. |
| RF-MKT-019 | 2 | Envio em massa | S07 S08 / F04 / L20 | duas listas de 100 com 20 endereços em comum e 5 únicos bloqueados | o admin confirma o envio imediato | 175 destinatários distintos entram na fila e o resumo explica as exclusões. |
| RF-MKT-020 | 2 | Agendar e cancelar | S07 / F04 / L21 | 10h em São Paulo com deslocamento de menos três horas | o admin agenda | o início é 13h UTC e cancelar antes do prazo impede qualquer envio. |
| RF-MKT-021 | 2 | A/B de assunto | S07 S08 / F04 / L22 | 100 elegíveis e dois assuntos | a audiência é congelada | 50 recebem A e 50 B com corpo idêntico, sem troca em nova tentativa. |
| RF-MKT-022 | 2 | Relatório de campanha | S08 / F04 / L23 | 100 aceites SMTP e 30 requisições de pixel em 20 entregas distintas | o admin consulta a variante | vê 20% de aberturas únicas sobre aceites e 30 brutas, com cliques, devoluções, denúncias e descadastros separados. Entrega final sem prova fica desconhecida. |
| RF-MKT-023 | 2 | Reputação | S15 S08 / F10 / L24 | 1.000 aceites em 24 h | a contagem chega a 50 devoluções permanentes ou uma denúncia individual confirmada | o domínio pausa e o admin recebe alerta. Sem retorno individual, exibir cobertura parcial e manter descadastros separados. |
| RF-MKT-024 | 3 | Gatilho de conversão | S09 S10 / F05 / L25 | um fluxo ativo para a oferta X | chegam X e Y | só X gera inscrição com versão publicada. |
| RF-MKT-025 | 3 | Entrada em segmento | S05 S09 S10 / F03 F05 / L26 | um contato antes fora do segmento | duas avaliações seguidas o incluem | apenas a transição de fora para dentro inicia jornada. |
| RF-MKT-026 | 3 | Mudança de etapa | S09 S11 S10 / F06 / L27 | um gatilho vinculado a um funil | o cartão entra na etapa alvo e depois muda só o título | uma única execução referencia o evento de etapa. |
| RF-MKT-027 | 3 | Data do contato | S09 S10 / F05 / L28 | um aniversário cadastrado e execução anual às 9h locais | o relógio cruza a data | roda uma vez por ano e datas ausentes são ignoradas. |
| RF-MKT-028 | 3 | Esperas persistentes | S09 S10 / F05 / L29 | uma espera de 30 dias | a função encerra e outra retoma após o prazo | a execução continua no próximo nó uma vez sem ficar em memória. |
| RF-MKT-029 | 3 | Condição se ou senão | S09 S10 / F05 / L30 | um teste de cidade igual a Santos | um contato sem cidade chega ao nó | somente o ramo negativo executa e o motivo fica registrado. |
| RF-MKT-030 | 3 | Nutrição por e-mail | S09 S10 / F05 / L31 | um inscrito revoga durante a espera | chega a ação de e-mail | a etapa registra bloqueio sem acionar o provedor. |
| RF-MKT-031 | 3 | Marcar lead | S09 S04 / F05 / L32 | um contato já marcado | a mesma ação de tag roda novamente | continua uma associação e o fluxo avança. |
| RF-MKT-032 | 3 | Alterar etapa | S09 S11 / F06 / L33 | um negócio ativo identificado | a ação move para etapa válida | há um evento de entrada e etapa de outro funil é rejeitada. |
| RF-MKT-033 | 3 | Mudar responsável | S09 S11 / F06 / L34 | um vendedor da conta | o fluxo atribui o negócio | o cartão mostra o novo responsável e um membro removido gera falha sem troca. |
| RF-MKT-034 | 3 | Enviar ao CRM | S09 S11 / F06 / L35 | um lead sem negócio | a ação de passagem roda duas vezes | um cartão ligado à ficha recebe a etapa escolhida e a segunda ação reutiliza o ID. |
| RF-MKT-035 | 3 | WhatsApp oficial | S09 S12 / F06 / L36 | opt-in válido, telefone real e modelo aprovado na conta | o nó envia fora da janela de 24 h | a caixa registra um ID Meta e nenhuma mensagem livre é enviada. |
| RF-MKT-036 | 3 | Saída e reentrada | S09 S10 / F05 / L37 | saída na compra e reentrada desativada | o lead compra durante espera e converte de novo | o próximo passo é cancelado e nenhuma segunda inscrição começa. |
| RF-MKT-037 | 3 | Relatório por etapa | S09 S10 / F05 / L38 | 10 entradas, 6 concluídas, 3 aguardando e 1 falha | o operador abre a versão | os quatro números fecham e a falha indica nó e motivo. |
| RF-MKT-038 | 4 | Editor e modelos de landing page | S13 S14 / F07 / L39 | um modelo com oferta | o admin reorganiza seções e publica | a versão pública permanece estável durante a edição seguinte. |
| RF-MKT-039 | 4 | Pop-up | S13 S14 / F07 / L40 | uma regra de 50% de rolagem | o visitante cruza o limite e fecha a oferta | há uma exibição na visita e o foco retorna ao conteúdo. |
| RF-MKT-040 | 4 | Domínio próprio | S15 S13 S14 / F07 / L41 | um host com prova DNS pendente | o admin tenta publicar | o host só serve a conta verificada após TLS e não admite segunda conta. |
| RF-MKT-041 | 4 | SEO e obrigado | S13 S14 S02 / F07 / L42 | título, descrição, canônica e página de obrigado | o visitante envia com sucesso | HTML inclui os metadados e a confirmação abre apenas o destino interno permitido. |
| RF-MKT-042 | 4 | Perfil | S16 S04 / F09 / L43 | uma regra de 40 pontos para setor e 20 para cargo | o contato atende ambas | perfil vale 60 e o detalhamento discrimina os pesos. |
| RF-MKT-043 | 4 | Interesse | S16 S04 / F09 / L44 | um clique válido de 10 pontos em janela de 30 dias | chega evento repetido | soma 10 uma vez e volta a zero após expirar. |
| RF-MKT-044 | 4 | Ciclo e passagem para vendas | S16 S04 S11 S12 / F09 / L45 | limiares 60 e 40 atingidos | a passagem é aceita e a venda é ganha | o histórico registra qualificado, oportunidade e cliente sem duplicar negócio. |
| RF-MKT-045 | 4 | Visitas no site | S15 S14 S04 / F08 / L46 | um site com script instalado | o visitante recusa medição | não se cria identificador de análise nem se envia visita e a captura continua. |
| RF-MKT-046 | 4 | Atribuição de origem | S14 S04 S08 / F08 / L47 | anúncio A, campanha B e retorno direto consentidos em 30 dias | o visitante converte | a ficha mostra A como primeira origem e B como última não direta. |
## Requisitos não funcionais

| ID | Contrato e verificação |
|---|---|
| RNF-MKT-001 | Em homologação com 5.000 contatos, primeira página de 50 e prévia de segmento em menos de 2 s no p95 de 100 consultas. Captura em menos de 1 s no p95, sem aguardar o provedor. |
| RNF-MKT-002 | Simular com relógio virtual, domínio aquecido e servidor de teste saudável. Para 10.000 destinatários exclusivos, enfileirar em até 5 min e obter 10.000 aceites SMTP em até 23 h a 450/h (cerca de 22 h 13 min de capacidade), inclusive após reinício curto, sem duplicações. Medir devoluções à parte. Durante aquecimento aplicar o teto diário menor. |
| RNF-MKT-003 | Verificar remetente próprio, SPF do MAIL FROM, DKIM e DMARC alinhado antes de liberar e diariamente. Começar com monitoramento DMARC, acompanhar relatórios e endurecer com o dono do DNS. Subdomínio por conta, aquecimento gradual e bloqueio por domínio. |
| RNF-MKT-004 | Reservar cota no banco por conta e domínio, compartilhada por todas as campanhas, confirmações, automações e retentativas. Padrão 450 tentativas por 60 minutos móveis, limitado também pelo contrato e aquecimento. Duas instâncias concorrentes não ultrapassam a cota. Divisão justa entre contas ativas. Preservar gateSite, Origin, isca e tamanho. Acrescentar teto distribuído de 10 capturas/min/IP/site e 60 visitas/min/sessão. Responder 429 com Retry-After. |
| RNF-MKT-005 | Mesma chave e mesmo corpo devolvem resultado anterior. Corpo diferente sob mesma chave dá 409. Dois consumidores simultâneos não podem reservar a mesma ação. Perda de confirmação externa exige conciliação. |
| RNF-MKT-006 | Termo versionado, finalidade, canal, data, fonte e prova mínima. Sem caixas pré-marcadas. Descadastro antes da próxima tentativa, inclusive durante envio em lote. Remover visitas brutas em 30 dias e eventos identificáveis em 180 dias, sujeitos à aprovação jurídica. Pedidos validados atendidos em até 15 dias, com registro das exceções legais. |
| RNF-MKT-007 | WCAG 2.2 AA. Teclado para ordenar blocos, foco visível e restaurado, alternativas de imagem, avisos anunciados, contraste de texto 4,5:1 e reflow a 320 px. Testar com leitor de tela e sem mouse. |
| RNF-MKT-008 | Correlacionar conta, campanha, versão, etapa, tentativa, tempo e código de erro. No cron de Marketing, registrar tarefa, código de erro e ID da conta quando conhecido. Nenhum endereço, corpo, parâmetro secreto ou token. Alerta se fila vencida há mais de 5 min, três ciclos sem pulso ou falhas acima de 2% em 15 min com pelo menos 100 tentativas. |
| RNF-MKT-009 | RLS e autorização no servidor. Testar duas contas com mesmos e-mails e IDs externos distintos, incluindo exportação, agregados, jobs e retornos IMAP e links. Zero leitura ou alteração cruzada. |
| RNF-MKT-010 | Salvar instante UTC e zona IANA. Agendamento em hora inexistente é recusado. Hora repetida exige escolha de deslocamento. Recalcular recorrência pelo calendário local. Em ano não bissexto, ignorar 29/02. |

## Integração e invariantes

- **Identidade.** Resolver site pela chave pública, validar origem e versão publicada antes de chamar a lógica de submitSiteForm. Um único limite transacional no Supabase para captura, valores, conversa, evento, negócio da fase 1 e intenção de envio. Trancar por conta e identificadores normalizados em ordem determinística. Telefone real normalizado tem prioridade, depois e-mail sem espaços nas pontas e em minúsculas. Se os dois apontarem para pessoas diferentes ou houver múltiplas correspondências, guardar submissão pendente de revisão, sem unir, enviar ou abrir negócio. Não reescrever consentimento anterior por ausência de campo.
- **Dados.** contacts é o lead. Usar custom_fields e contact_custom_values, tags e contact_tags. CSV UTF-8 até 5 MB e 10 mil linhas, prévia obrigatória, sem avaliar fórmulas, lotes de 250 com chave arquivo + linha. Mapear apenas campos cadastrados. Erros por linha, reprocessar só rejeitados. Listas congelam IDs. Segmentos usam árvore E/OU até três níveis com igualdade, presença, intervalo, tag e evento recente. Lista permitida de campos e operadores por tipo, sem SQL do usuário. Campo removido invalida a regra e pausa os dependentes.
- **Funil.** Validar conta, pipeline e etapa pelo padrão da 068. Serializar por conta, contato e pipeline. Usar negócio explícito válido, senão reutilizar o único negócio com status open, criar se nenhum, devolver conflito se vários. O título vem da oferta, moeda da conta, autoria preservada e vendedor em deals.assigned_to após conferir profiles da conta. Não reabrir ganho. A 072 registra entrada de etapa. O consumidor existente publica o gatilho de nutrição na mesma unidade de confirmação, sem segundo leitor concorrente.
- **Automação.** Estender runAutomationsForTrigger, validação, editor e retomada de automation_pending_executions. Tornar o contexto independente de conversa WhatsApp para gatilhos de marketing. Cada publicação congela árvore, referências de conteúdo e critério de saída. Validar DAG com máximo de 100 nós e dois ramos por condição. Reentrada padrão desligada, opcional após término com novo evento. Bloquear ciclos transitivos pela origem da cadeia. Pausa congela novos passos, retomada revalida prazo e saída. Conferir saída antes de cada nó, inclusive espera vencida. Manter flows e automações antigas compatíveis.
- **WhatsApp.** Resolver destinatário pelo serviço do canal, verificar opt-in específico, configuração da conta, idioma, parâmetros e status aprovado na Meta no momento do envio. Usar modelo de marketing aprovado mesmo dentro da janela. Reusar engine-send, persistir em conversations/messages com ID Meta e consumir status no webhook existente. Sem telefone real, autorização ou modelo, registrar bloqueio por nó. Nunca converter em texto livre para contornar rejeição.
- **Ciclo.** Visitante é anônimo. Conversão cria lead. Perfil e interesse são somas independentes limitadas a 0–100. Perfil usa atributos vigentes. Interesse soma eventos únicos de 30 dias, ignora aberturas e cliques classificados como automáticos. Regras versionadas. Ao alcançar ambos os limiares registrar qualificado, encaminhar uma vez e registrar oportunidade ao obter negócio ativo. Negócio já aberto na fase 1 aparece imediatamente como oportunidade, sem criar outro na qualificação. Vitória torna cliente. Não rebaixar cliente por expiração de score ou perda posterior.
- **Medição.** Script próprio assíncrono, restrito a sites autorizados. Após permissão, identificador aleatório primário por site, hash no servidor, sem fingerprint. Vincular visitas somente na conversão do mesmo navegador. Aceitar apenas caminho sem consulta, host de referência e utm_source, medium, campaign, term e content sanitizados. Usar primeira visita e última não direta nos 30 dias anteriores. Ausência de prova vira desconhecida. Revogar apaga o vínculo e interrompe coleta.
- **Publicação.** Blocos tipados compartilhados entre página, pop-up e e-mail, com lista de elementos permitidos por canal. Renderizar e-mail HTML e texto simples, links HTTPS, sem script arbitrário. Páginas com canônica por host, prévia privada noindex e cache por host, slug e revisão. Resolver DNS e TLS pela API oficial de domínios Vercel. Sem prova de posse ou após desvinculação não servir conteúdo. Pop-up com atraso ou rolagem, limite por visita, Escape e alternativa inline.

## Arquitetura de dados

Modelo SQL de referência, sem migration executável. A chave única de isolamento é account_id, conforme as migrations 017 e 035. Derivar a conta da sessão, do site publicado ou de uma correlação de entrega verificada. Nunca confiar na conta enviada pelo cliente.

Cada bloco abaixo descreve as colunas específicas de uma relação. O contrato comum a seguir faz parte de **todas** as definições. T representa o nome da tabela. Ações de escrita passam pelo servidor. Leituras de configurações e evidências exigem admin. Projeções de ficha e métricas para papéis inferiores só retornam dados permitidos.

```sql
-- Fragmento comum T
id uuid primary key default gen_random_uuid(),
account_id uuid not null references public.accounts(id) on delete cascade,
created_at timestamptz not null default now(),
updated_at timestamptz not null default now(),
unique (account_id, id)

-- Políticas e índices por relação
alter table public.T enable row level security;
create policy T_read on public.T for select to authenticated
  using (public.is_account_member(account_id, 'admin'));
create index T_account_created on public.T (account_id, created_at desc);
```

Sem grants para anon. Só SELECT para authenticated nas tabelas de configuração. Nas tabelas operacionais de eventos, consentimentos, inscrições e envios, revogar inclusive SELECT direto e servir projeções autorizadas. Sem política de escrita para cliente. O servidor privilegiado valida papel, plano e conta em cada consulta. Usar o padrão de grants da 064 e atualizar updated_at no banco em toda alteração. Sessão do banco em UTC.

Para cada FK composta criar índice B-tree na origem na ordem da FK salvo se já coberta por prefixo de índice. Nas tabelas antigas referenciadas garantir UNIQUE(account_id,id) antes de criar a FK. SET NULL restrito à coluna opcional mantém account_id. Campos JSONB têm esquema fechado por tipo e versão. Referências de configuração dentro de blocos são validadas na publicação e na execução, sempre na conta. Não guardar segredos nesses campos.

```sql
-- mkt_domains · identidade de envio ou publicação
host text not null, purpose text not null check (purpose in ('email','page')),
status text not null check (status in ('pending','verified','paused','failed')),
checked_at timestamptz, diagnostics jsonb not null, unique(host,purpose)

-- mkt_assets · versões imutáveis de conteúdo
family_id uuid not null, revision int not null check (revision > 0),
kind text not null check (kind in ('form','email','page','popup','thanks')),
status text not null check (status in ('draft','published','archived')),
domain_id uuid, site_channel_id uuid, slug text, blocks jsonb not null, settings jsonb not null,
unique(account_id,family_id,revision),
foreign key(account_id,domain_id) references mkt_domains(account_id,id) on delete no action,
foreign key(account_id,site_channel_id) references site_channels(account_id,id) on delete no action

-- mkt_permissions · prova de finalidade e supressão
contact_id uuid, address_hmac text not null, channel text not null check(channel in ('email','whatsapp','analytics')),
purpose text not null, policy_version text not null, source text not null,
status text not null check(status in ('pending','granted','revoked','hard_bounce','complaint','expired')),
token_hash text unique, expires_at timestamptz, proof jsonb not null,
foreign key(account_id,contact_id) references contacts(account_id,id) on delete set null (contact_id)

-- mkt_events · fatos de conversão, entrega, visita, mudança de ciclo e execução
event_key text not null, kind text not null, occurred_at timestamptz not null,
contact_id uuid, submission_id uuid, delivery_id uuid, visitor_hash text, attributes jsonb not null,
unique(account_id,event_key),
foreign key(account_id,contact_id) references contacts(account_id,id) on delete cascade,
foreign key(account_id,submission_id) references form_submissions(account_id,id) on delete cascade,
foreign key(account_id,delivery_id) references mkt_deliveries(account_id,id) on delete cascade

-- mkt_campaigns · envio único ou recorrente por evento
asset_id uuid not null, domain_id uuid not null, subjects text[] not null check(cardinality(subjects) between 1 and 2),
status text not null check(status in ('draft','scheduled','sending','paused','done','canceled','failed')),
send_at timestamptz, zone text not null, audience_snapshot jsonb not null,
foreign key(account_id,asset_id) references mkt_assets(account_id,id) on delete no action,
foreign key(account_id,domain_id) references mkt_domains(account_id,id) on delete no action

-- mkt_deliveries · fila individual, inclusive confirmação
campaign_id uuid not null, contact_id uuid not null, dedup_key text not null,
variant text not null check(variant in ('A','B')), recipient_hmac text not null,
status text not null check(status in ('queued','leased','accepted','unknown','blocked','failed','canceled')),
due_at timestamptz not null, lease_until timestamptz, attempts int not null check(attempts>=0),
smtp_message_id text unique, verp_hash text unique, dispatch_started_at timestamptz,
error_code text, unique(account_id,dedup_key),
foreign key(account_id,campaign_id) references mkt_campaigns(account_id,id) on delete no action,
foreign key(account_id,contact_id) references contacts(account_id,id) on delete cascade

-- mkt_counters · cotas distribuídas e agregados diários sem PII
bucket text not null, period_start timestamptz not null, total bigint not null check(total>=0),
hourly_limit integer not null default 450 check(hourly_limit > 0),
unique(account_id,bucket,period_start)

-- mkt_audiences · definição dos públicos
name text not null, mode text not null check(mode in ('static','dynamic')),
rules jsonb not null, revision int not null check(revision>0), unique(account_id,name)

-- mkt_members · associação atual e transição de entrada
audience_id uuid not null, contact_id uuid not null, entered_at timestamptz not null,
unique(account_id,audience_id,contact_id),
foreign key(account_id,audience_id) references mkt_audiences(account_id,id) on delete cascade,
foreign key(account_id,contact_id) references contacts(account_id,id) on delete cascade

-- mkt_journey_versions · publicação de uma automação existente
automation_id uuid not null, revision int not null check(revision>0), graph jsonb not null,
unique(account_id,automation_id,revision),
foreign key(account_id,automation_id) references automations(account_id,id) on delete cascade

-- mkt_enrollments · cursor e resultado da jornada
version_id uuid not null, contact_id uuid not null, entry_key text not null,
status text not null check(status in ('active','paused','completed','exited','failed')),
cursor_key text, ended_at timestamptz, unique(account_id,version_id,contact_id,entry_key),
foreign key(account_id,version_id) references mkt_journey_versions(account_id,id) on delete cascade,
foreign key(account_id,contact_id) references contacts(account_id,id) on delete cascade

-- mkt_score_rules · critérios por versão
revision int not null check(revision>0), rules jsonb not null,
status text not null check(status in ('draft','active','archived')), unique(account_id,revision)
```

**Índices adicionais e integridade.** Em cada linha abaixo, índices separados por vírgula fora dos parênteses. U indica unicidade. Normalizar host em minúsculas. Para slugs globais reservar o namespace por tipo quando domain_id é nulo.

| Relação | Índices de consulta |
|---|---|
| mkt_domains, mkt_assets | domains(status,checked_at), assets(account_id,kind,status), U assets(domain_id,kind,slug) publicado com domínio e U assets(kind,slug) publicado sem domínio |
| mkt_permissions | (account_id,address_hmac,channel,purpose,created_at desc), (expires_at) pendentes |
| mkt_events | (account_id,contact_id,occurred_at desc,id), (account_id,kind,occurred_at), (account_id,visitor_hash,occurred_at) |
| mkt_campaigns, mkt_deliveries | campaigns(status,send_at), deliveries(status,due_at,account_id), deliveries(lease_until) reservadas, deliveries(account_id,campaign_id,variant,status) |
| mkt_counters, mkt_members, mkt_audiences | counters(period_start), members(account_id,contact_id,audience_id), audiences(account_id,mode) |
| mkt_enrollments, mkt_journey_versions, mkt_score_rules | enrollments(account_id,contact_id,status), versions por chave única, U score_rules(account_id) onde active |

### Alterações nas existentes

- contacts recebe marketing_stage com CHECK em lead, qualified, opportunity e customer, profile_score e interest_score inteiros com CHECK 0–100, score_revision e scored_at timestamptz. Todos opcionais para quem nunca entrou no módulo. Índices (account_id,lower(trim(email))) e (account_id,marketing_stage,interest_score). Não atualizar a nota comercial.
- form_submissions recebe asset_id opcional com FK composta para mkt_assets e ON DELETE NO ACTION, request_id e digest, UNIQUE(account_id,request_id) para a extensão. Preservar envios legados. Suportar estado de revisão sem conversa.
- automation_pending_executions recebe enrollment_id opcional com FK composta para mkt_enrollments ON DELETE CASCADE e índice correspondente. Acrescentar identificador determinístico do nó, prazo de reserva e tentativas, com uma espera por inscrição e nó. A versão publicada é a fonte de retomada. Não depender de posições editáveis na árvore atual.
- Aplicar também às extensões a regra de índice em FK. Rever integridade das RPCs de convite e saída e impedir remoção de conta pessoal com qualquer uma das 12 tabelas preenchida. Para tabelas protegidas por NO ACTION preferir arquivamento. Criar dependências antes das referências e testar exclusão integral da conta em banco descartável.

## Contratos HTTP por fluxo

M representa `/api/marketing`. Usar Route Handlers e serviços compartilhados, sem duplicar mutações em Server Actions. Sessão por getCurrentAccount e requireRole, com papel mínimo indicado. Viewer consulta resumos, agent opera fichas e vendas, admin publica, owner autoriza exclusão. Preservar restrições mais fortes da v2. Validar origem das escritas de painel e versão otimista. Erros pelo padrão toErrorResponse, 401 sem sessão, 403 papel insuficiente, 404 objeto externo, 409 conflito, 422 dados inválidos. Em somente leitura impedir publicação e disparo inclusive em cron. Continuar processando rejeições, descadastros e direitos do titular.

| Fase / fluxo | Método e caminho | Quem | Entrada → saída |
|---|---|---|---|
| 1 F01, 4 F07 | POST M/assets | admin | tipo, blocos, versão base, destino → ID de revisão e prévia |
| 1 F01, 4 F07 | POST M/assets/[id]/publish | admin | revisão, canal, slug, domínio opcional → URL e trecho de incorporação |
| 1 F01 | GET /f/[slug] | visitante | slug público → formulário ativo sem dados de outros leads |
| 1 F01 | POST /api/public/site/[key]/form | visitante autorizado pelo canal | ID de envio, versão, campos, aceites e origem → 202 genérico sem revelar cadastro |
| 1 F01, F10 | POST M/preferences/[token] | titular com prova válida | ação confirmar ou revogar → 200 genérico ou 410 expirado |
| 1 F10, 4 F07 | POST M/domains | admin | host, finalidade, ação registrar ou verificar → registros DNS e estado |
| 1 F10, 2 F04 | GET /t/o/[token] | visitante, token opaco | referência de entrega → pixel transparente mesmo se inválida, sem registrar token inválido |
| 1 F10, 2 F04 | GET /t/c/[token] | visitante, assinatura válida | entrega e ID de destino permitido → 302 para URL verificada ou 404 |
| 2 F04, F10 | POST M/campaigns/[id]/resume | admin ou owner | revisão, motivo e revalidação → agendada ou 409 com bloqueio |
| 1 F11 | POST M/privacy/requests | owner | contato, protocolo verificado, ação exportar ou excluir → recibo e prazo |
| 1 F01, 2 F02 | GET M/contacts/[id]/events | viewer | cursor e filtros → eventos permitidos e cursor seguinte |
| 2 F02 | POST M/imports | admin | arquivo, mapeamento, prévia ou confirmação com digest → contagens e linhas inválidas |
| 2 F02, F03 | POST M/audiences | admin | IDs ou árvore, modo simular ou salvar → tamanho, amostra e revisão |
| 2 F04 | POST M/campaigns | admin | conteúdo, remetente, assuntos e públicos → rascunho e elegíveis |
| 2 F04 | POST M/campaigns/[id]/schedule | admin | versão, instante, zona, motivo, ação enviar, agendar ou cancelar → estado e contagens |
| 2 F04, F10, F11, 3 F05, F06, 4 F08 | GET M/reports | viewer | intervalo, campanha, variante ou jornada → agregados sem destinatários |
| 3 F05, F06 | POST /api/automations | admin para nutrição | gatilho, árvore e saída → ID validado |
| 3 F05, F06 | POST /api/automations/[id]/publish | admin | revisão, política de reentrada → versão ativa |
| 3 F06, 4 F09 | POST M/handoffs | agent | contato, negócio opcional, funil, etapa, vendedor → ID e ação realizada |
| 4 F07 | GET /p/[slug] | visitante | host e slug → HTML da revisão publicada |
| 4 F08 | GET /marketing.js | público | sem identificador pessoal → script versionado |
| 4 F08 | POST /api/public/site/[key]/visits | visitante com aceite | ID opaco, evento, caminho e UTM → 202 sem perfil |
| 4 F09 | POST M/scoring | admin | pesos, limites, destino, simular ou ativar → amostra ou revisão |
| 1–4 F01–F11 | GET /api/automations/cron | checkCronAuth | hora do servidor → contagens por tarefa sem PII |

Os caminhos de painel de S01 a S17 são GET. A página de preferência não altera estado no GET. Em mensagens comerciais incluir link visível e cabeçalhos List-Unsubscribe e List-Unsubscribe-Post para POST de um clique. Separar token de confirmação de token de revogação. Token aleatório de 256 bits com hash no banco, fim específico, sem log, sem terceiros e com Referrer-Policy no-referrer. O link de saída continua utilizável após a campanha.

## Envio SMTP e execução assíncrona

| Escolha | Justificativa e ordem de custo |
|---|---|
| SMTP próprio na VPS, condicionado à liberação | Reutiliza infraestrutura existente sem contratar serviço de envio. Administração, reputação e eventual licença dependem de validação prévia. Sem autorização para contratar. |
| [Vercel Cron Pro](https://vercel.com/docs/cron-jobs/usage-and-pricing) e fila Postgres no Supabase | Reutiliza o disparo por minuto e o banco existente, sem assinatura adicional de broker. Custo incremental de assinatura de fila US$ 0. Funções, armazenamento, I/O e tráfego consomem franquias e podem gerar excedentes. |

Replika mantém a marca, o tema e as traduções do software. Os dados da primeira empresa cliente ficam restritos à configuração da conta. Os domínios abaixo usam example.com como exemplo reservado. Resolver cada host por mkt_domains verificado e account_id, sem valores fixos no código ou compartilhamento com outras empresas.

### Pré-requisitos da fase 1

**Estado inicial bloqueado para campanhas reais.** A [política da HostGator](https://suporte.hostgator.com.br/hc/pt-br/articles/30822248903827-Quais-s%C3%A3o-as-regras-para-envio-de-e-mails) proíbe marketing em massa. Os 500 e-mails/hora por domínio são um teto operacional. Aumento via chamado não libera essa finalidade. Exigir autorização contratual expressa aplicável ao plano e à prática antes de habilitá-la. Sem ela, testar somente com transporte simulado e impedir disparos de marketing inclusive em cron. Exigir double opt-in e proibir listas compradas pelo risco de suspensão (RF-MKT-006 e 014).

A contratação de VPS não comprova a presença de Exim, cPanel/WHM, SMTP e IMAP. A [VPS simples](https://suporte.hostgator.com.br/hc/pt-br/articles/45911662214419-Como-funciona-a-VPS-simples) pode vir sem painel. Verificar serviço instalado, licença se aplicável, autenticação SMTP na porta 587 com STARTTLS obrigatório, certificado válido e caixa IMAP com TLS e suporte a VERP. Falha em qualquer requisito técnico mantém o transporte bloqueado. O painel cPanel é dispensável se os serviços forem comprovados de outra forma.

| Verificação automática de RF-MKT-007 | Resultado exigido antes do piloto e diariamente |
|---|---|
| SPF e DKIM | Em news.example.com autorizar apenas o IPv4 de saída confirmado da VPS. Validar seletor DKIM próprio e assinatura alinhada em mensagem controlada após liberação. |
| DMARC | Publicar em _dmarc.news.example.com com p=none e relatórios agregados para caixa monitorada. Revisar alinhamento antes de avançar para quarantine e reject. |
| Retorno | MAIL FROM com VERP exclusivo por entrega em news.example.com. Validar MX do subdomínio e recebimento de DSN. Manter intactos os MX do domínio principal. |
| PTR | Confirmar reverso do IP de saída para host da empresa e resolução direta de volta ao mesmo IP. |
| Reputação | Somente para SMTP próprio. Consultar listas antes do primeiro envio e diariamente. Distinguir listagem da rede de listagem específica do endereço e timeout de consulta. Registrar data e cobertura. Exigir análise das ocorrências antes de avançar. |

**Contrato do transporte.** EmailTransport.send() recebe uma entrega com chave estável e devolve o Message-ID e o resultado do aceite. O adaptador SMTP atribui e persiste smtp_message_id antes da rede, reutiliza-o na reconciliação e isola a configuração do servidor. Message-ID sozinho não garante deduplicação remota. Filas, jobs e esquema permanecem independentes da troca de servidor. Somente na implementação listar SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASS e BOUNCE_IMAP_* em .env.example sem valores reais. Credenciais exclusivamente no ambiente do servidor, sem exposição em logs ou navegador.

**Publicação.** Em lp.example.com usar o CNAME indicado pelo projeto Vercel, validar propriedade na API oficial de domínios e exigir TLS. Landing pages, pop-ups, pixel, redirecionador e /marketing.js são servidos pelo aplicativo na Vercel. A VPS fica restrita ao transporte de e-mail proposto.

### Eventos e reputação

1. **Resposta SMTP.** Registrar aceite apenas após confirmação final positiva. Em 4xx, reagendar. Em 5xx permanente, interromper e classificar a causa. Rejeição por cota reconhecida exige aguardar pelo menos uma hora e recalcular saldo, sem suprimir o contato. Erro de autenticação ou política pausa o domínio. Timeout após envio do corpo deixa estado unknown até conciliação.
2. **Retornos.** A cada minuto, ler caixa por IMAP seguro, validar estrutura DSN ([RFC 3464](https://www.rfc-editor.org/rfc/rfc3464)), destinatário VERP e correlação da entrega na mesma conta. Deduplicar pelo Message-ID do DSN via mkt_events.event_key, preservando ocorrências distintas. Gravar evento e supressão antes de mover para Processados. Se a movimentação falhar, repetir apenas essa operação. Isolar mensagens sem prova suficiente para revisão. Falha permanente de destinatário bloqueia imediatamente. Três falhas transitórias em sete dias suspendem por sete dias. Não reenviar uma mensagem aceita apenas por aviso de atraso.
3. **Medição própria.** Quando autorizada, usar pixel com token opaco por entrega e cache desativado. Reescrever links de conteúdo com token assinado vinculado a conta, entrega, destino e validade. Resolver o destino salvo na revisão e validar HTTPS e host permitido a cada acesso. Recusar URL passada pelo visitante, assinatura inválida ou referência cruzada. Excluir links de preferências da reescrita. Não guardar tokens em logs. Filtrar scanners e proxies identificáveis. Aberturas são estimativas.
4. **Reclamações.** Para SMTP próprio, cadastrar o IP e domínio nos programas gratuitos elegíveis da Microsoft (JMRP para denúncias e SNDS para reputação) e Yahoo CFL. Direcionar relatórios individuais à caixa de retorno, validar origem e correlação antes de suprimir. Gmail não oferece identificação individual nesse fluxo. Priorizar descadastro em um clique como sinal de oposição, sem classificá-lo como denúncia. Não apresentar ausência de cobertura como zero reclamações.
5. **Indicadores.** Dividir aberturas, cliques, devoluções, denúncias e descadastros únicos pelos aceites SMTP únicos da variante. Mostrar também eventos brutos e cobertura. Denominador zero mostra “sem base”. Registrar entrega confirmada somente com prova positiva. Em 24 h com ao menos 1.000 aceites, pausar automaticamente por domínio se devoluções permanentes ≥5% ou denúncias confirmadas ≥0,1%. Abaixo da amostra, alertar a cada denúncia. Não desfazer bloqueios por eventos atrasados.
6. Na revogação gravar supressão pelo HMAC do endereço normalizado com chave por conta, encerrar finalidade e cancelar pendentes atomicamente. Na exclusão anonimizar provas sujeitas a retenção, expurgar vínculos, submissões, tokens, visitas, filas e PII em histórico e exportações. Tratar conversas e negócios pela política de retenção da v2 e justificar eventual bloqueio legal ao titular. Preservar apenas agregados não identificáveis e a evidência mínima de oposição com base legal documentada. Reaplicar exclusões ao restaurar backup.

### Jobs e riscos operacionais

| Tarefa | Agenda e limite | Consistência e recuperação |
|---|---|---|
| Agendador | A cada minuto, páginas de 250 IDs | No vencimento congelar elegíveis em transação consistente, deduplicar por endereço normalizado. Ordenar por hash de campanha e contato, alternar A/B, ímpar extra para A. Uma entrega por campanha e endereço, ou por evento e nó nas recorrentes. |
| Envio | A cada minuto, até 45 s por ciclo, até 7 ou 8 reservas por minuto no piloto aquecido, limitadas pelo saldo | Reservar com FOR UPDATE SKIP LOCKED e prazo de 90 s. Confirmar reserva antes da rede. Revalidar e-mail, versão, consentimento, supressão, domínio, cancelamento e plano imediatamente antes de enviar. Se mudou o endereço, exigir nova prova. |
| Retornos | IMAP a cada minuto, lotes de até 50 | Processar DSN e denúncias com cursor por caixa e UIDVALIDITY. Retomar por Message-ID após falha. Alertar se a leitura atrasar mais de 5 minutos e pausar novos envios até recuperar a cobertura. |
| Jornada | A cada minuto, até 100 eventos por lote | Reservar inscrição e nó. Uma ação por cadeia, inscrição e chave de nó. Espera usa run_at UTC. Alteração do desenho vale para novas inscrições. Saída ou cancelamento vence retomada concorrente antes do efeito externo. |
| Segmento e score | Incremental a cada minuto, varredura por cursor a cada 5 min, expiração diária à meia-noite da conta | Recalcular por versão e contato, registrar transições na mesma transação. Evitar evento de entrada repetido. Datas locais usam chave contato, regra e ocorrência. |
| Higiene e DNS | Diariamente às 03h UTC, em páginas de 250 | Expirar provas pendentes e eventos, validar domínios, consolidar totais sem PII e registrar posição do último lote. |

Em mkt_counters reservar uma linha de configuração por conta e domínio (bucket de política com period_start fixo na época Unix) e linhas de consumo por segundo. Trancar a política e reservar a tentativa na mesma transação, somando a janela móvel de 3.600 segundos e a cota diária local. Aplicar divisão justa entre contas e validar também a saída compartilhada quando houver teto global. A 450/h alternar lotes de 7 e 8 por minuto, sem compensar atrasos em rajadas. No limite, adiar até a primeira vaga. Respeitar os 45 s de trabalho e reservar orçamento para o cron legado. Nenhuma função dorme esperando a data.

No cenário de SMTP próprio, IPs de hospedagem podem apresentar pior reputação em Gmail e Outlook. Após liberação, aquecer em etapas de 50, 100, 250 e 500 por dia nas primeiras semanas. Revisar diariamente antes de subir o patamar, depois ampliar gradualmente até o teto horário. Bloquear progressão com incidentes, rever lista e DNS e aplicar pausa de RF-MKT-023 desde a fase 1.

Para falhas transitórias anteriores ao aceite sem espera específica de cota, repetir após 1, 5, 15 e 60 minutos com dispersão e respeito a Retry-After. Depois marcar failed e registrar falha terminal em mkt_events ou automation_logs com código, tentativa e referência. Permitir reprocessamento administrativo auditado pela mesma chave. Erro permanente não repete. Sem confirmação após tentativa externa, marcar unknown, reconciliar por evento e encaminhar para análise se inconclusivo. Nunca reenviar às cegas. A reserva expirada só volta à fila automaticamente se não iniciou efeito externo. Registrar esse marco antes da chamada. Uma mensagem já aceita não pode ser recolhida.

## Fases e plano de testes

Cada fase inclui as dependências anteriores. Bloquear avanço em caso de vazamento, envio indevido, regressão da v2 ou RF sem teste. Testar em ambiente isolado com provedores simulados e caixas controladas no teste de entrega.

### Fase 1 — formulário → CRM → boas-vindas → funil

- RF-MKT-001 a 012. S01, S02, S04, S11, S15 e S17, com confirmação de envio e contagens mínimas de S07 e S08. Rotas F01, F10, F11 da fase 1 e cron. Tabelas mkt_domains, mkt_assets, mkt_permissions, mkt_events, mkt_campaigns, mkt_deliveries e mkt_counters. Reusar contatos, submissões e negócios. O conteúdo inicial usa uma revisão de e-mail selecionada no formulário.
- Unidade verifica regras de DNS, VERP, DSN, assinatura de links e deduplicação. Integração simula proibição contratual, STARTTLS indisponível, PTR inválido, 4xx, 5xx, perda da resposta final, IMAP indisponível, DSN repetido, falha ao mover e denúncia tardia. Verificar rollback, exclusão, convites e RLS. E2E com caixa simulada publica, captura, confirma, recebe uma mensagem e localiza um único cartão. Repetir sem aceite e com formulário legado.
- Pronto quando o fluxo passa com e sem telefone, sem disparo promocional indevido, sem erro nos crons existentes e com trilha até o negócio. Homologação com simulador não libera produção. Exigir os pré-requisitos contratuais, técnicos e de reputação para o piloto real.

### Fase 2 — públicos e campanhas

- RF-MKT-013 a 023. S03–S08 e S15. Rotas F02–F04 e relatórios F10–F11. Somar mkt_audiences e mkt_members e habilitar editor, agendamento e análise nas tabelas da fase 1.
- Unidade verifica CSV, predicados, sanitização, distribuição A/B, fusos e taxas. Integração simula cota, atraso, queda após aceite, supressão durante lote e isolamento de segmentos. E2E importa, segmenta, compõe por teclado, agenda, cancela e compara variantes. Testar pixel sem consentimento, redirecionamento externo injetado, CSV comprado, retomada sem motivo e cota móvel em virada de hora.
- Pronto quando a carga de 10 mil satisfaz RNF-MKT-002, totais reconciliam por endereço e domínio suspenso bloqueia novas tentativas.

### Fase 3 — jornadas

- RF-MKT-024 a 037. S04, S05, S09–S12. Rotas F03, F05 e F06. Somar mkt_journey_versions e mkt_enrollments e estender automations, automation_steps e automation_pending_executions no motor existente.
- Unidade cobre quatro gatilhos, ramos, saída e rejeição de ciclos. Integração usa relógio virtual por 30 dias, dois consumidores, publicação de nova versão, vendedor removido e revogação de modelo. E2E converte, espera, marca, atribui, move, envia modelo e ganha. Rodar regressão separada de flows.
- Pronto quando a jornada retoma no nó correto após reinício, cada efeito tem uma referência única e o relatório fecha por versão.

### Fase 4 — aquisição e qualificação

- RF-MKT-038 a 046. S02, S04, S08, S11–S16. Rotas F07–F09. Somar mkt_score_rules, ampliar contacts e usar mkt_assets, mkt_domains e mkt_events para páginas e visitas.
- Unidade cobre SEO, sanitização de origem, janela, score e estados do ciclo. Integração verifica host errado, TLS pendente, expiração e dois cálculos simultâneos. E2E visita pelo anúncio, aceita ou rejeita medição, converte no pop-up, qualifica e ganha pelo WhatsApp.
- Pronto quando a atribuição é reproduzível, o caminho sem rastreamento funciona e a nota original do cartão permanece inalterada.

### Teste transversal obrigatório

Criar usuário A da conta A e usuário B da conta B, ambos admin. Com sessão de B tentar listar, ler por ID, inserir, atualizar, excluir e referenciar cada objeto de A por SQL sob RLS e por HTTP. Esperar zero linhas ou recusa e confirmar o estado original com A. Repetir por site, slug, canal, retorno IMAP, pixel, relatório e job privilegiado com referência trocada. Testar viewer, agent, owner e assinatura somente leitura. Testar que a RPC da 085 preserva uma conta contendo apenas registros de Marketing. Repetir em cada fase com as novas relações.

## Melhorias pós-paridade

Fora das quatro fases ficam otimização de horário por aprendizado, A/B de página, atribuição multitoque ponderada e recomendações de conteúdo. Cada inclusão exige nova revisão SDD. Avaliar futuramente outro transporte por meio do mesmo contrato de envio, mediante nova decisão. Nenhuma contratação ou troca nesta revisão.

## Decisões registradas para o módulo

| Tema | Decisão |
|---|---|
| Remetente e volume | Para a primeira conta, SMTP próprio condicionado às verificações acima, com remetente de campanha em news.example.com, por exemplo contato@news.example.com. Aquecimento gradual até 450/h. Preservar o e-mail principal da conta e manter separados os e-mails de autenticação e cobrança. |
| Funil | Exigir funil e etapa ao publicar cada formulário ou oferta. Vendedor opcional. Mais de um negócio ativo exige revisão humana. |
| Privacidade | Double opt-in de e-mail e autorização independente de WhatsApp. Visitas por 30 dias e eventos identificáveis por 180 dias. Validação jurídica pendente. |
| Passagem | Perfil ≥60 e interesse ≥40. Exigir simulação antes da ativação. Cliente não regride automaticamente. |
| Publicação e retomada | Apenas admin ou owner, com nova verificação de domínio e motivo auditado em cada publicação ou retomada de campanha. Registrar a revisão e o motivo em mkt_events. |
| Páginas e fuso | lp.example.com e America/Sao_Paulo na primeira conta. Domínio e fuso editáveis por conta. |

## Pendências para liberar o piloto

1. A HostGator aceita formalmente campanhas neste contrato? Recomenda-se manter o bloqueio até obter autorização expressa. Se a negativa persistir, voltar ao responsável pelo produto para decisão sobre o transporte.
2. A VPS tem SMTP e IMAP seguros, retorno VERP e controle de PTR? Recomenda-se comprovar esses recursos e avaliar a listagem de rede antes de qualquer piloto. Não presumir Exim ou licença cPanel.

Aguardar nova aprovação escrita do responsável pelo produto antes da fase 1.
