import { supabaseAdmin } from '@/lib/channels/admin-client'
import { normalizeOrigin } from '@/lib/site/public'
import { options, type Field } from '@/lib/marketing/core'
import { randomBytes } from 'node:crypto'
const escape = (text: string) =>
  text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
export async function GET(_request: Request, { params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params
  const { data: form } = await supabaseAdmin()
    .from('mkt_assets')
    .select('id,settings,site_channels(public_key,allowed_origins,form_enabled)')
    .eq('kind', 'form')
    .eq('slug', slug)
    .eq('status', 'published')
    .maybeSingle()
  const site = Array.isArray(form?.site_channels) ? form?.site_channels[0] : form?.site_channels
  if (!site?.form_enabled || !form) return new Response('Página indisponível', { status: 404 })
  const parents = site.allowed_origins
    .map((origin: string) => normalizeOrigin(origin))
    .filter(Boolean)
    .join(' ')
  const nonce = randomBytes(16).toString('hex')
  const controls = form.settings.fields
    .map((field: Field) => {
      const list = options(field)
      const input = list.length
        ? '<select name="' +
          field.id +
          '"><option value="">Escolha</option>' +
          list.map((option) => '<option>' + escape(option) + '</option>').join('') +
          '</select>'
        : '<input maxlength="500" name="' + field.id + '">'
      return '<label>' + escape(field.field_name) + input + '</label>'
    })
    .join('')
  return new Response(
    `<!doctype html><html lang="pt-BR"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
 <title>${escape(form.settings.title)}</title><style nonce="${nonce}">body{font:16px/1.45 system-ui;margin:auto;max-width:32rem;padding:1.2rem;color:#142b36}h1{line-height:1.2}label{display:block;margin:.9rem 0}input:not([type=checkbox]),select,button{font:inherit;padding:.7rem;box-sizing:border-box;width:100%;border:1px solid #758791;border-radius:.5rem}button{background:#155b4e;color:white;cursor:pointer}input[type=checkbox]{accent-color:#155b4e;width:18px;height:18px}small{color:#405665}</style>
 <main><h1>${escape(form.settings.title)}</h1><form id="capture" data-asset="${form.id}" data-key="${escape(site.public_key)}" method="post">
 <label>Nome<input name="name" autocomplete="name" maxlength="120"></label><small>Informe pelo menos um meio de contato.</small>
 <label>E-mail<input name="email" type="email" autocomplete="email"></label>
 <label>Telefone com DDD<input name="phone" type="tel" autocomplete="tel"></label>${controls}
 <label hidden style="display:none">Site<input name="website" tabindex="-1" autocomplete="off"></label>
 <p>${escape(form.settings.terms)}</p>
 <label><input name="allowEmail" type="checkbox"> Quero receber e-mails sobre esta oferta.</label>
 <label><input name="allowWhatsApp" type="checkbox"> Autorizo o contato por WhatsApp.</label>
 <label><input name="allowAnalytics" type="checkbox"> Permito medir a origem da visita.</label>
 <button>Enviar</button></form><p role="status" id="notice"></p></main>
 <script nonce="${nonce}">
 const form=document.getElementById('capture'), notice=document.getElementById('notice'),requestId=crypto.randomUUID();
 form.onsubmit=async event=>{
 event.preventDefault();const button=form.querySelector('button');button.disabled=true;notice.textContent='Enviando…';
 const values=Object.fromEntries(new FormData(form)), fields={};
 for(const [key,val] of Object.entries(values))if(key.length===36)fields[key]=val;
 const utm=values.allowAnalytics?Object.fromEntries(new URLSearchParams(location.search)):{};
 try{const response=await fetch('/api/public/site/'+encodeURIComponent(form.dataset.key)+'/form',{method:'POST',headers:{'Content-Type':'application/json','x-marketing-form':'1'},body:JSON.stringify({requestId,asset:form.dataset.asset,name:values.name,email:values.email,phone:values.phone,website:values.website,fields,utm,allowEmail:!!values.allowEmail,allowWhatsApp:!!values.allowWhatsApp,allowAnalytics:!!values.allowAnalytics})});
 if(!response.ok)throw new Error();form.hidden=true;notice.textContent='Recebemos seu pedido. Obrigado!'}
 catch{notice.textContent='Confira os dados e tente novamente.';button.disabled=false}
 }</script></html>`,
    {
      headers: {
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': 'no-store',
        'Referrer-Policy': 'no-referrer',
        'Content-Security-Policy':
          "default-src 'none'; base-uri 'none'; form-action 'none'; connect-src 'self'; script-src 'nonce-" +
          nonce +
          "'; style-src 'nonce-" +
          nonce +
          "'; frame-ancestors 'self' " +
          parents,
      },
    }
  )
}
