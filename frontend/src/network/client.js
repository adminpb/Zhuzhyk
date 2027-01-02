// WebSocket client for the ZHUZHYK server: v1 envelopes, auto-reconnect with backoff, keepalive.

const PING_MS = 10000;

export class ZhuzhykClient extends EventTarget {
  constructor(wsUrl, token, nativeTV) {
    super();
    this.wsUrl = wsUrl;
    this.token = token;
    this.nativeTV = nativeTV;
    this.storage = nativeTV ? localStorage : sessionStorage;
    this.sessionId = this.storage.getItem('zhuzhyk.session') || this.storage.getItem('shushyk.session') || '';
    this.backoff = 1000;
    this.seq = 0;
    this.closedByUs = false;
    this.connected = false;
    this.retry = 0;
  }

  connect() {
    if (this.closedByUs) return;   // closed for good (settings changed): a pending retry must not revive it
    clearTimeout(this.retry);
    const url = new URL(this.wsUrl);
    url.searchParams.set('client', this.nativeTV ? 'tv' : document.hidden ? 'hidden' : 'browser');
    const device = /^zd_[A-Za-z0-9_-]{43}$/.test(this.token);
    if (device && url.protocol !== 'wss:' && !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)) {
      this.emit('status', { state: 'error', detail: 'HTTPS required' });
      return;
    }
    if (device) url.searchParams.set('auth', 'device');
    else url.searchParams.set('token', this.token);
    if (this.sessionId) url.searchParams.set('session_id', this.sessionId);
    let ws;
    try { ws = new WebSocket(url.toString()); } catch (e) { this.emit('status', { state: 'error', detail: 'bad url' }); return; }
    this.ws = ws;
    this.emit('status', { state: 'connecting' });
    ws.onopen = () => {
      if (device) ws.send(this.token);
      else online();
    };
    const online = () => {
      this.connected = true;
      this.backoff = 1000;
      this.emit('status', { state: 'online' });
      clearInterval(this.ping);
      this.pingAt = 0;
      this.ping = setInterval(() => this.checkAlive(), PING_MS);
    };
    ws.onmessage = (e) => {
      this.pingAt = 0;   // any word from the server will do
      let msg;
      try { msg = JSON.parse(e.data); } catch { return; }
      if (msg.type === 'session.ready') {
        if (device) online();
        this.sessionId = msg.payload.session_id;
        this.storage.setItem('zhuzhyk.session', this.sessionId);
      }
      this.emit(msg.type, msg.payload, msg.id);
    };
    ws.onclose = (e) => {
      if (this.ws !== ws) return;    // an old socket closing late
      this.connected = false;
      clearInterval(this.ping);
      if (this.closedByUs) return;   // we closed it: nobody needs to hear about it
      if (e.code === 4401) { this.emit('status', { state: 'unauthorized' }); return; }
      this.emit('status', { state: 'offline' });
      this.retry = setTimeout(() => this.connect(), this.backoff);
      this.backoff = Math.min(this.backoff * 1.8, 30000);
    };
    ws.onerror = () => {};   // onclose follows and handles it
  }

  /** After the TV's deep sleep the socket is dead, but nobody closes it: no answer since the last ping = reconnect. */
  checkAlive() {
    if (!this.pingAt) { this.pingAt = Date.now(); this.send('ping'); return; }
    const { ws } = this, gone = ws.onclose;
    ws.onclose = ws.onmessage = null;
    ws.close();
    gone({ code: 4000 });
  }

  close() {
    this.closedByUs = true;
    clearInterval(this.ping);
    clearTimeout(this.retry);
    if (this.ws) this.ws.close();
  }

  /** The TV woke up / the network is back: try now instead of waiting out a long backoff. */
  wake() {
    if (this.closedByUs || this.connected) return;
    this.backoff = 1000;
    if (this.ws && this.ws.readyState === WebSocket.CONNECTING) return;
    this.connect();
  }

  send(type, payload = {}) {
    if (!this.connected || this.ws.readyState !== WebSocket.OPEN) return null;
    const id = `${type}-${++this.seq}`;
    this.ws.send(JSON.stringify({ v: 1, type, id, payload }));
    return id;
  }

  /** extra: { language?, utterance_id? } (utterance_id comes from the PC speech recognizer: whose voice it was) */
  sendText(text, extra = {}) {
    const payload = { text };
    for (const [k, v] of Object.entries(extra || {})) if (v) payload[k] = v;
    return this.send('user.text', payload);
  }

  emit(type, payload, id) {
    this.dispatchEvent(new CustomEvent(type, { detail: { payload, id } }));
  }

  on(type, fn) { this.addEventListener(type, (e) => fn(e.detail.payload, e.detail.id)); }
}
