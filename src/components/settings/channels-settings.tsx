'use client';

// ============================================================
// ChannelsSettings — Configurações → Canais (RF11, RF12)
//
// Instagram Direct: cola o token da conta profissional; o servidor confere
// na API do Instagram, criptografa e assina o webhook.
// Sites: cada site tem uma chave pública usada no widget de chat e no
// formulário, e uma lista de domínios autorizados.
// ============================================================

import { useCallback, useEffect, useState } from 'react';
import { toast } from 'sonner';
import { Camera, Copy, Globe, Loader2, Plus, RefreshCw, Trash2 } from 'lucide-react';
import { useTranslations } from 'next-intl';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { Textarea } from '@/components/ui/textarea';
import { RequireRole } from '@/components/auth/require-role';
import { SettingsPanelHead } from './settings-panel-head';

interface InstagramStatus {
  connected: boolean;
  config: { ig_user_id: string; username: string | null; is_active: boolean } | null;
}

interface SiteChannel {
  id: string;
  name: string;
  public_key: string;
  allowed_origins: string[];
  form_enabled: boolean;
  chat_enabled: boolean;
  welcome_message: string | null;
}

async function api<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    ...init,
    headers: { 'Content-Type': 'application/json', ...(init?.headers ?? {}) },
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error((data as { error?: string }).error ?? `HTTP ${res.status}`);
  return data as T;
}

function copy(text: string, done: string) {
  void navigator.clipboard.writeText(text).then(() => toast.success(done));
}

export function ChannelsSettings() {
  const t = useTranslations('Channels');
  return (
    <div className="space-y-8">
      <SettingsPanelHead title={t('title')} description={t('description')} />
      <InstagramCard />
      <SitesCard />
      <p className="text-xs text-muted-foreground">{t('limitsNote')}</p>
    </div>
  );
}

function InstagramCard() {
  const t = useTranslations('Channels');
  const [status, setStatus] = useState<InstagramStatus | null>(null);
  const [token, setToken] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      setStatus(await api<InstagramStatus>('/api/instagram/config'));
    } catch (err) {
      toast.error((err as Error).message);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const connect = async () => {
    setBusy(true);
    try {
      const res = await api<InstagramStatus & { webhook_subscribed: boolean }>('/api/instagram/config', {
        method: 'POST',
        body: JSON.stringify({ access_token: token }),
      });
      setToken('');
      setStatus(res);
      toast.success(res.webhook_subscribed ? t('instagram.connected') : t('instagram.connectedNoWebhook'));
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const disconnect = async () => {
    setBusy(true);
    try {
      setStatus(await api<InstagramStatus>('/api/instagram/config', { method: 'DELETE' }));
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const webhookUrl = typeof window !== 'undefined' ? `${window.location.origin}/api/instagram/webhook` : '';

  return (
    <Card>
      <CardContent className="space-y-4 p-5">
        <div className="flex items-center gap-2">
          <Camera className="size-5" />
          <h3 className="font-semibold">{t('instagram.title')}</h3>
          {status?.connected ? (
            <Badge variant="secondary">
              {t('instagram.status', { username: status.config?.username ?? status.config?.ig_user_id ?? '' })}
            </Badge>
          ) : null}
        </div>
        <p className="text-sm text-muted-foreground">{t('instagram.help')}</p>
        <div className="space-y-1">
          <Label>{t('instagram.webhookUrl')}</Label>
          <div className="flex gap-2">
            <Input readOnly value={webhookUrl} />
            <Button variant="outline" size="icon" onClick={() => copy(webhookUrl, t('copied'))} aria-label={t('copy')}>
              <Copy className="size-4" />
            </Button>
          </div>
        </div>
        <RequireRole min="admin">
          <div className="space-y-1">
            <Label htmlFor="ig-token">{t('instagram.token')}</Label>
            <div className="flex gap-2">
              <Input
                id="ig-token"
                type="password"
                value={token}
                autoComplete="off"
                onChange={(e) => setToken(e.target.value)}
                placeholder="IGAA..."
              />
              <Button onClick={connect} disabled={busy || !token.trim()}>
                {busy ? <Loader2 className="size-4 animate-spin" /> : null}
                {status?.connected ? t('instagram.replace') : t('instagram.connect')}
              </Button>
            </div>
          </div>
          {status?.connected ? (
            <Button variant="ghost" className="text-destructive" onClick={disconnect} disabled={busy}>
              <Trash2 className="size-4" /> {t('instagram.disconnect')}
            </Button>
          ) : null}
        </RequireRole>
      </CardContent>
    </Card>
  );
}

function SitesCard() {
  const t = useTranslations('Channels');
  const [sites, setSites] = useState<SiteChannel[]>([]);
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      setSites((await api<{ sites: SiteChannel[] }>('/api/site-channels')).sites);
    } catch (err) {
      toast.error((err as Error).message);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const create = async () => {
    setBusy(true);
    try {
      const { site } = await api<{ site: SiteChannel }>('/api/site-channels', {
        method: 'POST',
        body: JSON.stringify({ name }),
      });
      setSites((s) => [...s, site]);
      setName('');
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card>
      <CardContent className="space-y-4 p-5">
        <div className="flex items-center gap-2">
          <Globe className="size-5" />
          <h3 className="font-semibold">{t('sites.title')}</h3>
        </div>
        <p className="text-sm text-muted-foreground">{t('sites.help')}</p>
        {sites.map((site) => (
          <SiteRow
            key={site.id}
            site={site}
            onChange={(next) => setSites((all) => all.map((s) => (s.id === next.id ? next : s)))}
            onDelete={() => setSites((all) => all.filter((s) => s.id !== site.id))}
          />
        ))}
        <RequireRole min="admin">
          <div className="flex gap-2">
            <Input value={name} onChange={(e) => setName(e.target.value)} placeholder={t('sites.namePlaceholder')} />
            <Button onClick={create} disabled={busy || !name.trim()}>
              <Plus className="size-4" /> {t('sites.add')}
            </Button>
          </div>
        </RequireRole>
      </CardContent>
    </Card>
  );
}

function SiteRow({
  site,
  onChange,
  onDelete,
}: {
  site: SiteChannel;
  onChange: (s: SiteChannel) => void;
  onDelete: () => void;
}) {
  const t = useTranslations('Channels');
  const [origins, setOrigins] = useState(site.allowed_origins.join('\n'));
  const [welcome, setWelcome] = useState(site.welcome_message ?? '');
  const [busy, setBusy] = useState(false);
  const appOrigin = typeof window !== 'undefined' ? window.location.origin : '';

  const save = async (patch: Record<string, unknown>) => {
    setBusy(true);
    try {
      const { site: next } = await api<{ site: SiteChannel }>(`/api/site-channels/${site.id}`, {
        method: 'PATCH',
        body: JSON.stringify(patch),
      });
      onChange(next);
      setOrigins(next.allowed_origins.join('\n'));
      toast.success(t('saved'));
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => {
    if (!window.confirm(t('sites.confirmDelete', { name: site.name }))) return;
    setBusy(true);
    try {
      await api(`/api/site-channels/${site.id}`, { method: 'DELETE' });
      onDelete();
    } catch (err) {
      toast.error((err as Error).message);
      setBusy(false);
    }
  };

  const widgetCode = `<script src="${appOrigin}/widget.js" data-key="${site.public_key}" async></script>`;
  const formAction = `${appOrigin}/api/public/site/${site.public_key}/form`;
  const formCode = [
    `<form action="${formAction}" method="POST">`,
    `  <input name="nome" placeholder="Nome">`,
    `  <input name="email" type="email" placeholder="E-mail">`,
    `  <input name="telefone" placeholder="WhatsApp">`,
    `  <textarea name="mensagem" placeholder="Mensagem"></textarea>`,
    `  <input name="website" style="display:none" tabindex="-1" autocomplete="off">`,
    `  <input type="hidden" name="page_url" value="">`,
    `  <button type="submit">Enviar</button>`,
    `</form>`,
    `<script>document.querySelectorAll('input[name=page_url]').forEach(function(i){i.value=location.href})</script>`,
  ].join('\n');

  return (
    <div className="space-y-3 rounded-lg border p-4">
      <div className="flex items-center justify-between gap-2">
        <div className="font-medium">{site.name}</div>
        <RequireRole min="admin">
          <Button variant="ghost" size="sm" className="text-destructive" onClick={remove} disabled={busy}>
            <Trash2 className="size-4" />
          </Button>
        </RequireRole>
      </div>

      <div className="flex flex-wrap gap-6 text-sm">
        <label className="flex items-center gap-2">
          <Switch checked={site.chat_enabled} disabled={busy} onCheckedChange={(v) => save({ chat_enabled: v })} />
          {t('sites.chat')}
        </label>
        <label className="flex items-center gap-2">
          <Switch checked={site.form_enabled} disabled={busy} onCheckedChange={(v) => save({ form_enabled: v })} />
          {t('sites.form')}
        </label>
      </div>

      <div className="space-y-1">
        <Label>{t('sites.widgetCode')}</Label>
        <div className="flex gap-2">
          <Input readOnly value={widgetCode} className="font-mono text-xs" />
          <Button variant="outline" size="icon" onClick={() => copy(widgetCode, t('copied'))} aria-label={t('copy')}>
            <Copy className="size-4" />
          </Button>
        </div>
      </div>

      <div className="space-y-1">
        <Label>{t('sites.formCode')}</Label>
        <div className="flex gap-2">
          <Textarea readOnly value={formCode} rows={4} className="font-mono text-xs" />
          <Button variant="outline" size="icon" onClick={() => copy(formCode, t('copied'))} aria-label={t('copy')}>
            <Copy className="size-4" />
          </Button>
        </div>
      </div>

      <RequireRole min="admin">
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="space-y-1">
            <Label>{t('sites.origins')}</Label>
            <Textarea
              rows={3}
              value={origins}
              onChange={(e) => setOrigins(e.target.value)}
              placeholder="https://www.seusite.com.br"
            />
            <p className="text-xs text-muted-foreground">{t('sites.originsHelp')}</p>
          </div>
          <div className="space-y-1">
            <Label>{t('sites.welcome')}</Label>
            <Textarea rows={3} value={welcome} onChange={(e) => setWelcome(e.target.value)} />
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button
            size="sm"
            disabled={busy}
            onClick={() => save({ allowed_origins: origins, welcome_message: welcome })}
          >
            {t('save')}
          </Button>
          <Button
            size="sm"
            variant="outline"
            disabled={busy}
            onClick={() => {
              if (window.confirm(t('sites.confirmRotate'))) void save({ rotate_key: true });
            }}
          >
            <RefreshCw className="size-4" /> {t('sites.rotateKey')}
          </Button>
        </div>
      </RequireRole>
    </div>
  );
}
