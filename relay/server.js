// HaveYouSeenThis relay: passes messages between the TV and the phones over WebSockets.
// Replaces the WebRTC peer-to-peer link for self-hosting, so everything runs over
// one HTTPS port behind a reverse proxy. Only small JSON messages pass through
// (links, names, reactions, queue state); videos still stream from the platforms.
//
// Protocol (JSON text frames):
//   client -> server: {op:'register', id?}  {op:'connect', to, cid}  {op:'data', cid, data}  {op:'close', cid}  {op:'ping'}
//   server -> client: {op:'open', id}  {op:'error', type, cid?}  {op:'connection', from, cid}
//                     {op:'accept', cid}  {op:'data', cid, data}  {op:'close', cid}  {op:'pong'}
//
// Abuse protection (per client IP, taken from X-Real-IP set by the nginx container in front):
//   * only pages from this site may connect (Origin must match Host; extra origins via ALLOWED_ORIGINS)
//   * limited connections per IP, and limited new room codes per IP (no squatting on codes)
//   * joins to rooms that don't exist are limited to a few distinct codes per IP per minute, so
//     4-letter codes can't be brute-forced (phones retrying the same code while the TV reloads are fine)
//   * per-socket message rate limit
'use strict';
const http = require('http');
const crypto = require('crypto');
const { WebSocketServer } = require('ws');

const PORT = Number(process.env.PORT) || 9000;
const PATH = process.env.RELAY_PATH || '/relay';
const MAX_PEERS = Number(process.env.MAX_PEERS) || 2000;
const MAX_SOCKETS_PER_IP = Number(process.env.MAX_SOCKETS_PER_IP) || 60;  // a whole party can share one IP
const MAX_FAILED_JOINS = Number(process.env.MAX_FAILED_JOINS) || 10;      // distinct wrong room codes per IP...
const FAILED_JOIN_WINDOW = 60 * 1000;                                      // ...per minute
const MAX_ROOM_IDS = Number(process.env.MAX_ROOM_IDS) || 10;              // distinct room codes per IP...
const ROOM_ID_WINDOW = 60 * 60 * 1000;                                     // ...per hour
const MSG_RATE = 200, MSG_BURST = 400;                                     // messages per second per socket
const ALLOWED_ORIGINS = new Set((process.env.ALLOWED_ORIGINS || '').split(',').map(s => s.trim()).filter(Boolean));

const peers = new Map(); // id -> ws
const ips = new Map();   // ip -> { sockets, fails: Map(code -> timestamp), rooms: Map(code -> timestamp) }

function ipState(ip) {
  let st = ips.get(ip);
  if (!st) { st = { sockets: 0, fails: new Map(), rooms: new Map() }; ips.set(ip, st); }
  return st;
}
function prune(st, now) {
  for (const [id, t] of st.fails) if (now - t > FAILED_JOIN_WINDOW) st.fails.delete(id);
  for (const [id, t] of st.rooms) if (now - t > ROOM_ID_WINDOW) st.rooms.delete(id);
}
function clientIp(req) {
  // The relay is only reachable through the nginx container, which sets X-Real-IP to the real client
  return String(req.headers['x-real-ip'] || req.socket.remoteAddress || '?').trim();
}
function originAllowed(req) {
  const origin = req.headers.origin;
  if (!origin) return false; // browsers always send Origin on WebSocket requests
  if (ALLOWED_ORIGINS.has(origin)) return true;
  try { return new URL(origin).host === req.headers.host; } catch { return false; }
}

const server = http.createServer((req, res) => {
  res.writeHead(200, { 'content-type': 'application/json' });
  res.end(JSON.stringify({ name: 'HaveYouSeenThis relay', peers: peers.size }));
});

const wss = new WebSocketServer({
  server, path: PATH, maxPayload: 64 * 1024,
  verifyClient: ({ req }, done) => {
    if (!originAllowed(req)) return done(false, 403, 'Origin not allowed');
    const st = ipState(clientIp(req));
    if (st.sockets >= MAX_SOCKETS_PER_IP) return done(false, 429, 'Too many connections');
    done(true);
  }
});

const out = (ws, m) => { if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(m)); };
const str = (v, n) => (typeof v === 'string' ? v.slice(0, n) : '');

function unlink(ws, cid, notify) {
  const otherId = ws.links.get(cid);
  ws.links.delete(cid);
  const other = otherId && peers.get(otherId);
  if (other && other.links.get(cid) === ws.id) {
    other.links.delete(cid);
    if (notify) out(other, { op: 'close', cid });
  }
}

function handle(ws, m) {
  if (m.op === 'ping') return out(ws, { op: 'pong' }); // client heartbeat: lets phones notice a dead connection
  if (m.op === 'register') {
    if (ws.id) return;
    const id = str(m.id, 64) || crypto.randomUUID();
    if (m.id) {
      // Choosing a room code: limit distinct codes per IP so nobody can squat on codes.
      // Re-registering the same code (TV reconnecting) doesn't count again.
      const st = ipState(ws.ip), now = Date.now(); prune(st, now);
      if (!st.rooms.has(id) && st.rooms.size >= MAX_ROOM_IDS) return out(ws, { op: 'error', type: 'server-error' });
      st.rooms.set(id, now);
    }
    if (peers.has(id)) return out(ws, { op: 'error', type: 'unavailable-id' });
    if (peers.size >= MAX_PEERS) return out(ws, { op: 'error', type: 'server-error' });
    ws.id = id; peers.set(id, ws);
    return out(ws, { op: 'open', id });
  }
  if (!ws.id) return;
  const cid = str(m.cid, 64);
  if (!cid) return;

  if (m.op === 'connect') {
    const st = ipState(ws.ip), now = Date.now(); prune(st, now);
    const to = str(m.to, 64);
    if (st.fails.size >= MAX_FAILED_JOINS && !st.fails.has(to)) {
      // Too many different wrong room codes from this IP: answer "not found" without even looking
      return out(ws, { op: 'error', type: 'peer-unavailable', cid });
    }
    const target = peers.get(to);
    if (!target || target === ws || ws.links.has(cid) || ws.links.size > 50) {
      st.fails.set(to, now);
      if (st.fails.size === MAX_FAILED_JOINS) console.log(`rate limit: ${ws.ip} tried ${MAX_FAILED_JOINS} wrong room codes in a minute`);
      return out(ws, { op: 'error', type: 'peer-unavailable', cid });
    }
    st.fails.delete(to);
    ws.links.set(cid, target.id); target.links.set(cid, ws.id);
    out(target, { op: 'connection', from: ws.id, cid });
    return out(ws, { op: 'accept', cid });
  }
  if (m.op === 'data') {
    const other = peers.get(ws.links.get(cid));
    if (other && other.links.get(cid) === ws.id) out(other, { op: 'data', cid, data: m.data });
    return;
  }
  if (m.op === 'close') return unlink(ws, cid, true);
}

wss.on('connection', (ws, req) => {
  ws.id = null; ws.links = new Map(); ws.alive = true;
  ws.ip = clientIp(req); ipState(ws.ip).sockets++;
  ws.tokens = MSG_BURST; ws.lastRefill = Date.now();
  ws.on('pong', () => { ws.alive = true; });
  ws.on('message', (raw, isBinary) => {
    if (isBinary) return;
    const now = Date.now();
    ws.tokens = Math.min(MSG_BURST, ws.tokens + (now - ws.lastRefill) / 1000 * MSG_RATE); ws.lastRefill = now;
    if (ws.tokens < 1) return; // flooding: drop
    ws.tokens--;
    let m; try { m = JSON.parse(raw); } catch { return; }
    if (m && typeof m === 'object') handle(ws, m);
  });
  ws.on('close', () => {
    for (const cid of [...ws.links.keys()]) unlink(ws, cid, true);
    if (ws.id && peers.get(ws.id) === ws) peers.delete(ws.id);
    const st = ips.get(ws.ip); if (st) st.sockets--;
  });
  ws.on('error', () => {});
});

// Drop dead sockets quickly so a reloaded TV can reclaim its room code
const beat = setInterval(() => {
  for (const ws of wss.clients) {
    if (!ws.alive) { ws.terminate(); continue; }
    ws.alive = false; ws.ping();
  }
  // forget idle IPs
  const now = Date.now();
  for (const [ip, st] of ips) { prune(st, now); if (!st.sockets && !st.fails.size && !st.rooms.size) ips.delete(ip); }
}, 10000);
wss.on('close', () => clearInterval(beat));

server.listen(PORT, () => console.log(`HaveYouSeenThis relay on :${PORT}${PATH}`));
for (const sig of ['SIGTERM', 'SIGINT']) process.on(sig, () => { wss.close(); server.close(); process.exit(0); });
