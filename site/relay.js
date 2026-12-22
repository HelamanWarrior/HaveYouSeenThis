/* WebSocket relay transport: a drop-in stand-in for the parts of PeerJS that app.js uses.
   Self-hosted deploys switch to it in config.js (window.Peer = window.HystRelayPeer), so all
   traffic goes through the server over HTTPS instead of a WebRTC peer-to-peer link. */
(() => {
'use strict';
class Emitter {
  constructor() { this._h = {}; }
  on(e, f) { (this._h[e] || (this._h[e] = [])).push(f); return this; }
  off(e, f) { this._h[e] = (this._h[e] || []).filter(x => x !== f); return this; }
  emit(e, ...a) { for (const f of (this._h[e] || []).slice()) { try { f(...a); } catch (err) { console.error(err); } } }
}
const rid = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36);
const mkErr = (type, msg) => { const e = new Error(msg || type); e.type = type; return e; };

class RelayConnection extends Emitter {
  constructor(owner, cid, peerId) { super(); this._owner = owner; this.cid = cid; this.connectionId = cid; this.peer = peerId; this.open = false; }
  send(data) { if (this.open) this._owner._send({ op: 'data', cid: this.cid, data }); }
  close() {
    if (!this._owner._conns.has(this.cid)) return;
    this._owner._send({ op: 'close', cid: this.cid });
    this._closed();
  }
  _closed() {
    const had = this._owner._conns.delete(this.cid);
    this.open = false;
    if (had) this.emit('close');
  }
}

class RelayPeer extends Emitter {
  constructor(id, opts) {
    super();
    if (id && typeof id === 'object') { opts = id; id = null; }
    this._wantId = id || null; this._opts = opts || {};
    this.id = null; this.open = false; this.disconnected = false; this.destroyed = false;
    this._conns = new Map(); this._ws = null; this._timer = null; this._fails = 0;
    this._connect();
  }
  _url() {
    const o = Object.assign({}, window.HYST_RELAY || {}, this._opts.relay || {});
    if (o.url) return o.url;
    return (location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host + (o.path || '/relay');
  }
  _send(m) { if (this._ws && this._ws.readyState === 1) this._ws.send(JSON.stringify(m)); }
  _connect() {
    if (this.destroyed) return;
    let ws;
    try { ws = new WebSocket(this._url()); } catch (e) { this._ws = null; return this._lost(); }
    this._ws = ws;
    ws.onopen = () => ws.send(JSON.stringify({ op: 'register', id: this._wantId }));
    ws.onmessage = ev => { let m; try { m = JSON.parse(ev.data); } catch { return; } this._msg(m); };
    ws.onclose = () => { if (this._ws === ws) { this._ws = null; this._lost(); } };
  }
  _msg(m) {
    const conn = m.cid ? this._conns.get(m.cid) : null;
    switch (m.op) {
      case 'open':
        this.id = m.id;
        this.open = true; this.disconnected = false; this._fails = 0;
        this.emit('open', m.id); break;
      case 'connection': {
        const c = new RelayConnection(this, m.cid, m.from);
        c.open = true; this._conns.set(m.cid, c);
        this.emit('connection', c); c.emit('open'); break;
      }
      case 'accept': if (conn) { conn.open = true; conn.emit('open'); } break;
      case 'data': if (conn) conn.emit('data', m.data); break;
      case 'close': if (conn) conn._closed(); break;
      case 'error':
        if (m.type === 'peer-unavailable') {
          if (conn) { this._conns.delete(m.cid); conn.emit('error', mkErr(m.type)); }
          this.emit('error', mkErr('peer-unavailable', 'Could not connect to peer'));
        } else this.emit('error', mkErr(m.type || 'server-error'));
        break;
    }
  }
  _lost() {
    this.open = false;
    for (const c of [...this._conns.values()]) c._closed();
    if (this.destroyed) return;
    this._fails++;
    this.disconnected = true;
    this.emit('error', mkErr('network', 'Lost connection to server'));
    this.emit('disconnected', this.id);
  }
  connect(peerId) {
    const c = new RelayConnection(this, rid(), peerId);
    this._conns.set(c.cid, c);
    if (this.open) this._send({ op: 'connect', to: peerId, cid: c.cid });
    else setTimeout(() => { this._conns.delete(c.cid); c.emit('error', mkErr('network')); }, 0);
    return c;
  }
  reconnect() {
    if (this.destroyed || this._ws || this._timer) return;
    const delay = Math.min(this._fails * 1000, 8000);
    this._timer = setTimeout(() => { this._timer = null; this._connect(); }, delay);
  }
  disconnect() { if (this._ws) { const ws = this._ws; this._ws = null; ws.close(); this._lost(); } }
  destroy() {
    if (this.destroyed) return;
    this.destroyed = true; clearTimeout(this._timer);
    for (const c of [...this._conns.values()]) c._closed();
    if (this._ws) { const ws = this._ws; this._ws = null; try { ws.close(); } catch {} }
    this.open = false; this.disconnected = true;
    this.emit('close');
  }
}
window.HystRelayPeer = RelayPeer;
})();
