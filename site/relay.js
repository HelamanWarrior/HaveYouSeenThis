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
    // Heartbeat: phones in the background (or asleep) often lose the connection without ever hearing about it.
    const hb = Object.assign({}, window.HYST_RELAY || {}, this._opts.relay || {});
    this._hbEvery = hb.heartbeat || 10000;      // ping this often...
    this._hbDead = hb.deadAfter || 25000;       // ...and give up on a connection that's been silent this long
    this._lastRx = 0; this._hb = null; this._probe = null;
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
    this._ws = ws; this._connStart = Date.now();
    // An attempt made while the phone is in the background can hang in "connecting" forever (never opens,
    // never fails), which blocked every retry. Give up on it after a few seconds and try again.
    clearTimeout(this._connT);
    this._connT = setTimeout(() => { if (this._ws === ws && ws.readyState !== 1) this._drop(ws); }, this._opts.connectTimeout || 6000);
    ws.onopen = () => {
      clearTimeout(this._connT);
      this._lastRx = Date.now();
      ws.send(JSON.stringify({ op: 'register', id: this._wantId }));
      ws.send(JSON.stringify({ op: 'ping' }));                         // learn right away whether this server answers pings
      clearInterval(this._hb);
      this._hb = setInterval(() => {
        if (this._ws !== ws) return clearInterval(this._hb);
        // silent too long: it's dead (only once this server has shown it answers pings; an older relay
        // doesn't, and a quiet-but-fine connection must not be dropped over and over)
        if (this._pongs && Date.now() - this._lastRx > this._hbDead) return this._drop(ws);
        this._send({ op: 'ping' });
      }, this._hbEvery);
    };
    ws.onmessage = ev => { this._lastRx = Date.now(); let m; try { m = JSON.parse(ev.data); } catch { return; } this._msg(m); };
    ws.onclose = () => { if (this._ws === ws) { this._ws = null; this._lost(); } };
  }
  // Give up on a connection that looks open but isn't answering, and reconnect
  _drop(ws) {
    if (this._ws !== ws) return;
    this._ws = null;
    try { ws.close(); } catch {}
    this._lost();
  }
  // Call when the page comes back (tab visible again, network back): reconnect now, or make sure the
  // connection is really alive (a quick ping; no answer in a few seconds means it's dead)
  check() {
    if (this.destroyed) return;
    const ws = this._ws;
    if (!ws) { clearTimeout(this._timer); this._timer = null; this._fails = 0; return this._connect(); }
    if (ws.readyState === 0) {        // still "connecting": fine if it just started, otherwise it's hung
      if (Date.now() - (this._connStart || 0) > 2500) { this._drop(ws); if (!this._ws && !this.destroyed) { clearTimeout(this._timer); this._timer = null; this._connect(); } }
      return;
    }
    if (ws.readyState !== 1) return;
    if (!this._pongs) return;        // this server doesn't answer pings (older relay): can't probe, leave it be
    const sent = Date.now();
    this._send({ op: 'ping' });
    clearTimeout(this._probe);
    this._probe = setTimeout(() => {
      if (this._ws !== ws || this._lastRx >= sent) return;            // answered: all good
      this._drop(ws);                                                  // dead: reconnect right away, no backoff
      if (!this._ws && !this.destroyed) { clearTimeout(this._timer); this._timer = null; this._connect(); }
    }, this._opts.probeMs || 2000);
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
      case 'pong': this._pongs = true; break;   // this server answers pings (remembered across reconnects)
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
    clearInterval(this._hb); clearTimeout(this._probe); clearTimeout(this._connT);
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
    this.destroyed = true; clearTimeout(this._timer); clearInterval(this._hb); clearTimeout(this._probe); clearTimeout(this._connT);
    for (const c of [...this._conns.values()]) c._closed();
    if (this._ws) { const ws = this._ws; this._ws = null; try { ws.close(); } catch {} }
    this.open = false; this.disconnected = true;
    this.emit('close');
  }
}
window.HystRelayPeer = RelayPeer;
})();
