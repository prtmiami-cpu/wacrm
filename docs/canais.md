# Canais: Instagram Direct, formulário e chat do site (Fase 5, RF11 e RF12)

Cada canal cria ou reaproveita o lead e abre a conversa na caixa de entrada,
como o WhatsApp. A conversa guarda o canal em `conversations.channel`
(`whatsapp`, `instagram`, `webchat`, `form`) e a lista mostra um selo.

## Instagram Direct (RF11)

API oficial da Meta: API do Instagram com login do Instagram (`graph.instagram.com`).

1. No app da Meta, produto Instagram, configure o webhook:
   - URL: `https://SEU-APP/api/instagram/webhook`
   - Token de verificação: o valor de `INSTAGRAM_VERIFY_TOKEN`
   - Campo assinado: `messages`
2. Variáveis na Vercel: `INSTAGRAM_VERIFY_TOKEN` e, se o app do Instagram não
   for o mesmo do WhatsApp, `INSTAGRAM_APP_SECRET` (senão vale `META_APP_SECRET`).
   Opcional: `INSTAGRAM_API_VERSION` (padrão `v24.0`).
3. Em Configurações → Canais, cole o token da conta profissional (permissão
   `instagram_business_manage_messages`). O servidor confere o token, guarda
   criptografado e assina a conta no webhook.

Regras:
- Lead pelo IGSID (`contacts.instagram_user_id`, único por empresa). Mensagem
  repetida pela Meta não duplica (`message_id` = `mid`).
- Ecos (mensagens enviadas pela própria empresa) e mensagens apagadas são ignorados.
- Resposta pela caixa de entrada: texto, ou imagem com link público `https`,
  até 24 h depois da última mensagem do cliente (fora disso volta 422).
- Fotos recebidas ficam com o link da CDN do Instagram, que expira.

## Formulário do site (RF12)

Em Configurações → Canais, cadastre o site e copie o código do formulário.
Aceita JSON ou formulário HTML comum em
`POST /api/public/site/<chave>/form`, com os campos `nome`/`name`,
`email`, `telefone`/`phone`/`whatsapp`, `mensagem`/`message`; outros campos
viram linhas extras. Exige e-mail ou telefone.

- Lead: reaproveita pelo telefone (mesma regra do WhatsApp) e depois pelo
  e-mail; senão cria. Lead novo abre conversa no canal `form`; lead conhecido
  recebe o envio na conversa que já tem. Responder um lead de formulário sai
  pelo WhatsApp, quando há telefone.
- Proteções: domínios autorizados (cabeçalho Origin), campo-isca `website`,
  limite por IP e tamanho máximo. Cada envio fica em `form_submissions`.

## Chat do site (RF12)

Cole antes do fim do `body`:

```html
<script src="https://SEU-APP/widget.js" data-key="site_xxx" async></script>
```

Opcional: `data-color`, `data-title`, `data-position="left"`.

- Cada visitante vira um lead próprio no canal `webchat`. O navegador guarda
  um token; o banco guarda só o hash (`webchat_sessions`).
- A equipe responde pela caixa de entrada, sem janela de 24 h; o widget busca
  as respostas a cada 4 s enquanto está aberto.

## Limites conhecidos

- Robôs, fluxos e o agente de IA continuam só no WhatsApp: as mensagens dos
  canais novos não disparam esses gatilhos.
- O limite por IP é em memória (como o resto do app); com várias instâncias
  na Vercel ele vale por instância.
