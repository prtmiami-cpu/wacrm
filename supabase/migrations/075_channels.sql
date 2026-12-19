-- ============================================================
-- 075_channels.sql — Fase 5: canais (RF11 Instagram Direct, RF12 formulário e chat do site)
--
-- O WACRM nasceu só com WhatsApp. Esta migration acrescenta:
--   1. `conversations.channel`: por qual canal a conversa chegou
--      ('whatsapp' | 'instagram' | 'webchat' | 'form'). Tudo que já
--      existe vira 'whatsapp' (o default), então nada muda para o
--      código atual.
--   2. `contacts.instagram_user_id` / `instagram_username`: o IGSID é a
--      chave estável de quem escreve no Direct (o Instagram não revela
--      telefone). Índice único parcial por empresa, igual ao BSUID do
--      WhatsApp (040), para o lead nunca duplicar.
--   3. `instagram_config`: a conta profissional do Instagram ligada à
--      empresa (token criptografado com AES-256-GCM, como o WhatsApp).
--      O token nunca sai do servidor: o cliente só lê as colunas de
--      identidade.
--   4. `site_channels`: um site da empresa, com a chave pública usada no
--      formulário e no widget de chat e a lista de origens permitidas.
--   5. `webchat_sessions`: o visitante do chat do site. O navegador
--      guarda um token aleatório; aqui só fica o hash SHA-256.
--   6. `form_submissions`: cópia crua de cada envio de formulário.
--
-- A regra de 1 conversa por (empresa, contato) da 036 continua valendo:
-- um contato do Instagram ou do chat do site é um contato próprio (não
-- há telefone para ligá-lo ao do WhatsApp), e um formulário com
-- telefone ou e-mail já conhecidos reaproveita o lead e a conversa.
--
-- Idempotente.
-- ============================================================

-- 1) Canal da conversa ------------------------------------------------
ALTER TABLE conversations
  ADD COLUMN IF NOT EXISTS channel TEXT NOT NULL DEFAULT 'whatsapp';

ALTER TABLE conversations DROP CONSTRAINT IF EXISTS conversations_channel_check;
ALTER TABLE conversations
  ADD CONSTRAINT conversations_channel_check
  CHECK (channel IN ('whatsapp', 'instagram', 'webchat', 'form'));

CREATE INDEX IF NOT EXISTS idx_conversations_account_channel
  ON conversations (account_id, channel);

-- 2) Identidade do Instagram no contato --------------------------------
ALTER TABLE contacts
  ADD COLUMN IF NOT EXISTS instagram_user_id TEXT,
  ADD COLUMN IF NOT EXISTS instagram_username TEXT;

COMMENT ON COLUMN contacts.instagram_user_id IS
  'Instagram-scoped user ID (IGSID) de quem escreveu no Direct. Chave de identidade do canal Instagram.';
COMMENT ON COLUMN contacts.instagram_username IS
  'Usuário do Instagram sem @. Só para exibição: pode mudar, nunca é chave.';

CREATE UNIQUE INDEX IF NOT EXISTS idx_contacts_account_instagram_user_id
  ON contacts (account_id, instagram_user_id)
  WHERE instagram_user_id IS NOT NULL;

-- Formulário e chat do site procuram lead por e-mail.
CREATE INDEX IF NOT EXISTS idx_contacts_account_email_lower
  ON contacts (account_id, lower(email))
  WHERE email IS NOT NULL AND email <> '';

-- 3) Instagram ----------------------------------------------------------
CREATE TABLE IF NOT EXISTS instagram_config (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id    UUID NOT NULL UNIQUE REFERENCES accounts(id) ON DELETE CASCADE,
  created_by    UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  -- ID da conta profissional (o `entry[].id` / `recipient.id` do webhook).
  ig_user_id    TEXT NOT NULL UNIQUE,
  username      TEXT,
  access_token  TEXT NOT NULL,   -- AES-256-GCM (src/lib/whatsapp/encryption.ts)
  is_active     BOOLEAN NOT NULL DEFAULT TRUE,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE instagram_config ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS instagram_config_select ON instagram_config;
CREATE POLICY instagram_config_select ON instagram_config FOR SELECT
  USING (is_account_member(account_id));

-- Escrita só pelo servidor (rota /api/instagram/config, admin+), que
-- criptografa o token. O cliente lê apenas as colunas sem segredo.
REVOKE ALL ON TABLE instagram_config FROM anon, authenticated;
GRANT SELECT (id, account_id, ig_user_id, username, is_active, created_at, updated_at)
  ON instagram_config TO authenticated;

-- 4) Sites (formulário + chat) ----------------------------------------
CREATE TABLE IF NOT EXISTS site_channels (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id       UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  created_by       UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  name             TEXT NOT NULL,
  -- Vai no HTML do site. Não é segredo: identifica o site; a proteção é
  -- a lista de origens, o limite de envios e o honeypot.
  public_key       TEXT NOT NULL UNIQUE,
  allowed_origins  TEXT[] NOT NULL DEFAULT '{}',
  form_enabled     BOOLEAN NOT NULL DEFAULT TRUE,
  chat_enabled     BOOLEAN NOT NULL DEFAULT TRUE,
  welcome_message  TEXT,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at       TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_site_channels_account ON site_channels (account_id);

ALTER TABLE site_channels ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS site_channels_select ON site_channels;
CREATE POLICY site_channels_select ON site_channels FOR SELECT
  USING (is_account_member(account_id));
DROP POLICY IF EXISTS site_channels_insert ON site_channels;
CREATE POLICY site_channels_insert ON site_channels FOR INSERT
  WITH CHECK (is_account_member(account_id, 'admin'));
DROP POLICY IF EXISTS site_channels_update ON site_channels;
CREATE POLICY site_channels_update ON site_channels FOR UPDATE
  USING (is_account_member(account_id, 'admin'));
DROP POLICY IF EXISTS site_channels_delete ON site_channels;
CREATE POLICY site_channels_delete ON site_channels FOR DELETE
  USING (is_account_member(account_id, 'admin'));

REVOKE ALL ON TABLE site_channels FROM anon;

-- 5) Sessões do chat do site -------------------------------------------
CREATE TABLE IF NOT EXISTS webchat_sessions (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id       UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  site_channel_id  UUID NOT NULL REFERENCES site_channels(id) ON DELETE CASCADE,
  contact_id       UUID NOT NULL REFERENCES contacts(id) ON DELETE CASCADE,
  conversation_id  UUID NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  token_hash       TEXT NOT NULL UNIQUE,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_seen_at     TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_webchat_sessions_conversation
  ON webchat_sessions (conversation_id);

ALTER TABLE webchat_sessions ENABLE ROW LEVEL SECURITY;
-- Só o servidor (service role) lê e escreve: o hash do token não deve
-- chegar a nenhum navegador, nem ao da equipe.
REVOKE ALL ON TABLE webchat_sessions FROM anon, authenticated;

-- 6) Envios de formulário -----------------------------------------------
CREATE TABLE IF NOT EXISTS form_submissions (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id       UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  site_channel_id  UUID REFERENCES site_channels(id) ON DELETE SET NULL,
  contact_id       UUID REFERENCES contacts(id) ON DELETE SET NULL,
  conversation_id  UUID REFERENCES conversations(id) ON DELETE SET NULL,
  payload          JSONB NOT NULL DEFAULT '{}'::jsonb,
  page_url         TEXT,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_form_submissions_account_created
  ON form_submissions (account_id, created_at DESC);

ALTER TABLE form_submissions ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS form_submissions_select ON form_submissions;
CREATE POLICY form_submissions_select ON form_submissions FOR SELECT
  USING (is_account_member(account_id));

REVOKE ALL ON TABLE form_submissions FROM anon;
REVOKE INSERT, UPDATE, DELETE ON TABLE form_submissions FROM authenticated;
