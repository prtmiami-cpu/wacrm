/*
 * Replika: chat do site (RF12).
 *
 * Como usar, antes de </body>:
 *   <script src="https://SEU-APP/widget.js" data-key="site_xxxxx" async></script>
 * Opcional: data-color="#16a34a" data-title="Fale com a gente" data-position="left"
 *
 * Sem dependências. O visitante recebe um token guardado no localStorage
 * do próprio site; as respostas da equipe chegam por consulta a cada poucos
 * segundos enquanto o chat está aberto.
 */
(function () {
  'use strict';
  var script = document.currentScript;
  if (!script || window.__replikaChat) return;
  window.__replikaChat = true;

  var key = script.getAttribute('data-key');
  if (!key) return;
  var base = new URL(script.src).origin;
  var api = base + '/api/public/site/' + encodeURIComponent(key);
  var color = script.getAttribute('data-color') || '#16a34a';
  var title = script.getAttribute('data-title') || 'Fale com a gente';
  var left = script.getAttribute('data-position') === 'left';
  var storeKey = 'replika_chat_' + key;

  var state = { token: null, last: null, seen: {}, open: false, timer: null, config: null };
  try {
    var saved = JSON.parse(localStorage.getItem(storeKey) || 'null');
    if (saved && saved.token) state.token = saved.token;
  } catch { /* sem localStorage */ }

  function save() {
    try { localStorage.setItem(storeKey, JSON.stringify({ token: state.token })); } catch { /* sem localStorage */ }
  }

  function el(tag, attrs, children) {
    var node = document.createElement(tag);
    for (var k in attrs || {}) {
      if (k === 'style') node.style.cssText = attrs[k];
      else if (k === 'text') node.textContent = attrs[k];
      else node.setAttribute(k, attrs[k]);
    }
    (children || []).forEach(function (c) { node.appendChild(c); });
    return node;
  }

  function request(method, path, body) {
    var headers = { 'Content-Type': 'application/json' };
    if (state.token) headers['X-Visitor-Token'] = state.token;
    return fetch(api + path, {
      method: method,
      headers: headers,
      body: body ? JSON.stringify(body) : undefined,
    }).then(function (res) {
      return res.json().catch(function () { return {}; }).then(function (data) {
        if (!res.ok) { var err = new Error(data.error || 'erro'); err.status = res.status; throw err; }
        return data;
      });
    });
  }

  var side = left ? 'left:20px;' : 'right:20px;';
  var root = el('div', { style: 'position:fixed;bottom:20px;' + side + 'z-index:2147483000;font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;' });
  var button = el('button', {
    type: 'button',
    'aria-label': title,
    style: 'width:56px;height:56px;border-radius:50%;border:0;cursor:pointer;background:' + color + ';color:#fff;box-shadow:0 4px 14px rgba(0,0,0,.25);font-size:26px;line-height:56px;',
    text: '💬',
  });
  var panel = el('div', {
    role: 'dialog',
    'aria-label': title,
    style: 'display:none;position:absolute;bottom:70px;' + (left ? 'left:0;' : 'right:0;') + 'width:340px;max-width:calc(100vw - 40px);height:460px;max-height:calc(100vh - 110px);background:#fff;border-radius:14px;box-shadow:0 10px 30px rgba(0,0,0,.25);overflow:hidden;flex-direction:column;color:#111;',
  });
  var header = el('div', { style: 'background:' + color + ';color:#fff;padding:14px 16px;font-weight:600;font-size:15px;display:flex;justify-content:space-between;align-items:center;' }, [
    el('span', { text: title }),
  ]);
  var close = el('button', { type: 'button', 'aria-label': 'Fechar', style: 'background:none;border:0;color:#fff;font-size:20px;cursor:pointer;', text: '×' });
  header.appendChild(close);
  var list = el('div', { style: 'flex:1;overflow-y:auto;padding:12px;background:#f6f7f9;font-size:14px;' });
  var footer = el('div', { style: 'border-top:1px solid #e5e7eb;padding:8px;display:flex;gap:6px;background:#fff;' });
  var input = el('textarea', { rows: '1', placeholder: 'Escreva sua mensagem', maxlength: '2000', style: 'flex:1;resize:none;border:1px solid #d1d5db;border-radius:8px;padding:8px;font:inherit;font-size:14px;' });
  var send = el('button', { type: 'button', style: 'border:0;border-radius:8px;padding:0 14px;background:' + color + ';color:#fff;cursor:pointer;font-weight:600;', text: 'Enviar' });
  footer.appendChild(input);
  footer.appendChild(send);

  // Primeira tela: nome e e-mail (opcionais) antes de abrir o atendimento.
  var nameInput = el('input', { type: 'text', placeholder: 'Seu nome', maxlength: '120', style: 'width:100%;box-sizing:border-box;margin-bottom:8px;border:1px solid #d1d5db;border-radius:8px;padding:9px;font:inherit;' });
  var emailInput = el('input', { type: 'email', placeholder: 'Seu e-mail (opcional)', maxlength: '254', style: 'width:100%;box-sizing:border-box;margin-bottom:10px;border:1px solid #d1d5db;border-radius:8px;padding:9px;font:inherit;' });
  var startBtn = el('button', { type: 'button', style: 'width:100%;border:0;border-radius:8px;padding:10px;background:' + color + ';color:#fff;cursor:pointer;font-weight:600;', text: 'Começar conversa' });
  var welcome = el('p', { style: 'margin:0 0 12px;color:#374151;font-size:14px;' });
  var intro = el('div', { style: 'padding:16px;' }, [welcome, nameInput, emailInput, startBtn]);

  panel.appendChild(header);
  panel.appendChild(intro);
  panel.appendChild(list);
  panel.appendChild(footer);
  root.appendChild(panel);
  root.appendChild(button);

  function showChat() {
    intro.style.display = 'none';
    list.style.display = 'block';
    footer.style.display = 'flex';
  }
  function showIntro() {
    intro.style.display = 'block';
    list.style.display = 'none';
    footer.style.display = 'none';
  }

  function bubble(msg) {
    if (state.seen[msg.id]) return;
    state.seen[msg.id] = true;
    var mine = msg.from === 'visitor';
    var row = el('div', { style: 'display:flex;margin:6px 0;justify-content:' + (mine ? 'flex-end' : 'flex-start') + ';' });
    var b = el('div', {
      style: 'max-width:80%;padding:8px 11px;border-radius:12px;white-space:pre-wrap;word-wrap:break-word;' +
        (mine ? 'background:' + color + ';color:#fff;' : 'background:#fff;color:#111;border:1px solid #e5e7eb;'),
      text: msg.text || '[' + msg.content_type + ']',
    });
    row.appendChild(b);
    list.appendChild(row);
    list.scrollTop = list.scrollHeight;
    if (!state.last || msg.created_at > state.last) state.last = msg.created_at;
  }

  function note(text) {
    list.appendChild(el('div', { style: 'text-align:center;color:#6b7280;font-size:12px;margin:8px 0;', text: text }));
  }

  function poll() {
    if (!state.token) return;
    var q = state.last ? '?since=' + encodeURIComponent(state.last) : '';
    request('GET', '/chat' + q).then(function (data) {
      (data.messages || []).forEach(bubble);
    }).catch(function (err) {
      if (err.status === 401) { state.token = null; save(); showIntro(); }
    });
  }

  function schedule() {
    clearInterval(state.timer);
    if (state.open && state.token) state.timer = setInterval(poll, 4000);
  }

  function start() {
    startBtn.disabled = true;
    request('POST', '/chat', { action: 'start', name: nameInput.value, email: emailInput.value })
      .then(function (data) {
        state.token = data.token;
        save();
        showChat();
        if (state.config && state.config.welcome_message) note(state.config.welcome_message);
        schedule();
        input.focus();
      })
      .catch(function () { welcome.textContent = 'Não foi possível abrir o chat agora. Tente de novo.'; })
      .then(function () { startBtn.disabled = false; });
  }

  function sendMessage() {
    var text = input.value.trim();
    if (!text || !state.token) return;
    input.value = '';
    var clientId = 'c' + Date.now().toString(36) + Math.random().toString(36).slice(2, 10);
    request('POST', '/chat', { text: text, client_id: clientId })
      .then(function (data) { if (data.message) bubble(data.message); })
      .catch(function (err) {
        if (err.status === 401) { state.token = null; save(); showIntro(); return; }
        note('Mensagem não enviada. Tente de novo.');
        input.value = text;
      });
  }

  button.addEventListener('click', function () {
    state.open = !state.open;
    panel.style.display = state.open ? 'flex' : 'none';
    if (state.open) {
      if (state.token) { showChat(); poll(); } else showIntro();
    }
    schedule();
  });
  close.addEventListener('click', function () { state.open = false; panel.style.display = 'none'; schedule(); });
  startBtn.addEventListener('click', start);
  send.addEventListener('click', sendMessage);
  input.addEventListener('keydown', function (e) {
    if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); sendMessage(); }
  });

  request('GET', '').then(function (config) {
    state.config = config;
    if (!config.chat_enabled) return;
    welcome.textContent = config.welcome_message || 'Olá! Como podemos ajudar?';
    document.body.appendChild(root);
  }).catch(function () {});
})();
