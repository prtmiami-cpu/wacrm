# Replika CRM v2: especificação (SDD)

Fonte da verdade: o documento "Replika CRM v2: especificação (SDD)", aprovado em 19/12/2026.
Este arquivo resume o que o código deve cumprir. Mudança de escopo muda o documento primeiro.

## Base
- Código: este repositório (fork do WACRM, licença MIT; LICENSE e créditos ao autor original mantidos).
- Hospedagem: Vercel, time Prosperity, plano Pro. Node 22.
- Banco e login: Supabase. Isolamento por `account_id` com RLS.
- WhatsApp: Cloud API oficial da Meta, pelas rotas `/api/whatsapp/*`.
- IA: a plataforma fornece a chave e a IA entra no preço do plano.
- Cobrança: Asaas (Pix e cartão).

## Requisitos (cada um precisa de teste automático)
| ID | Requisito |
| --- | --- |
| RF01 | Cadastro e login (e-mail e Google); cadastro cria empresa com teste de 14 dias |
| RF02 | Convite de equipe |
| RF03 | Multiempresa: empresa A nunca lê nem altera dados da B |
| RF04 | Conectar WhatsApp oficial |
| RF05 | Receber mensagem: cria ou reaproveita lead, sem duplicar |
| RF06 | Enviar texto, foto, documento e modelos; janela de 24 h |
| RF07 | Funil, ficha do lead e telas da v1, ao vivo |
| RF08 | Robôs e gatilhos rodando no servidor (cron da Vercel) |
| RF09 | Agente de IA no servidor |
| RF10 | Permissões aplicadas também na API |
| RF11 | Instagram Direct |
| RF12 | Formulário e chat do site |
| RF13 | Assinatura; conta só leitura 7 dias após falta de pagamento |
| RNF01-04 | Segurança, desempenho (5.000 leads < 2 s), LGPD, testes obrigatórios |

## A construir sobre o WACRM
Tarefas com prazo, calendário, motivo de perda, pontuação de lead, chat da equipe, Instagram,
formulário e chat do site, cobrança, gatilho "lead entrou na etapa", resumo da conversa com IA,
chave de IA da plataforma, identidade visual da v1.

## Fases
0. Fundação: auditoria, cron na Vercel, dependências sem vulnerabilidade, deploy confirmado.
1. Conta e login. 2. CRM no servidor. 3. WhatsApp oficial. 4. Robôs e IA. 5. Canais e cobrança.
