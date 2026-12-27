/* HaveYouSeenThis: one screen hosts, phones join. Live sync uses PeerJS (WebRTC). */
(() => {
'use strict';
const $ = s => document.querySelector(s);
const PREFIX = 'haveyouseenthis-v1-';
const ALPH = 'BCDFGHJKLMNPQRSTVWXZ';
const params = new URLSearchParams(location.search);
const BASE = location.origin + location.pathname.replace(/index\.html$/, '');
// Optional: point at your own PeerJS server, e.g. window.HYST_PEER = {host:'peer.example.com', port:443, secure:true}
const TV = !!window.HystTV || params.has('tv');      // inside the Android TV app
const APP = !!window.HystApp;                         // inside the Android phone app
const PEER_OPTS = Object.assign({ debug: 0 }, window.HYST_PEER || {});
// Self-hosted: a media service downloads Instagram/Facebook reels so they play as a plain full-screen video
const MEDIA = window.HYST_MEDIA || null;
const DIRECT = new Set(['instagram', 'facebook', 'pinterest', 'youtube']);
let mediaKeyOk = true; // false after the media service rejects the host key
const canDirect = it => !!(MEDIA && DIRECT.has(it.platform) && store.get('hostKey', '') && mediaKeyOk);

const store = {
  get(k, d) { try { const v = localStorage.getItem('hyst.' + k); return v == null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem('hyst.' + k, JSON.stringify(v)); } catch {} },
  del(k) { try { localStorage.removeItem('hyst.' + k); } catch {} }
};
// Host key for the media service (self-hosted): open the TV once with ?key=… and it's remembered
// on that device, then removed from the address bar. Phones never need it.
if (params.get('key')) {
  store.set('hostKey', params.get('key').trim());
  params.delete('key');
  history.replaceState(null, '', location.pathname + (params.toString() ? '?' + params : '') + location.hash);
}
const uid = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);
const newCode = () => Array.from({ length: 4 }, () => ALPH[Math.floor(Math.random() * ALPH.length)]).join('');
const shuffle = a => { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };

function h(tag, props, ...kids) {
  const el = document.createElement(tag);
  if (props) for (const [k, v] of Object.entries(props)) {
    if (k === 'class') el.className = v;
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (v != null && v !== false) el.setAttribute(k, v);
  }
  for (const c of kids.flat()) if (c != null && c !== false) el.append(c.nodeType ? c : String(c));
  return el;
}
// QR codes are only drawn on the TV, so the library (57 KB) is loaded the first time one is needed
// instead of on every page (phones never use it)
let qrLib = null;
function loadQR() {
  if (window.qrcode) return Promise.resolve();
  return qrLib || (qrLib = new Promise((resolve, reject) => {
    const sc = document.createElement('script'); sc.src = 'vendor/qrcode.js';
    sc.onload = resolve; sc.onerror = () => { qrLib = null; reject(new Error('qrcode')); };
    document.head.append(sc);
  }));
}
function qr(el, text) {
  const draw = () => { const q = qrcode(0, 'M'); q.addData(text); q.make(); el.innerHTML = q.createSvgTag({ cellSize: 4, margin: 0, scalable: true }); };
  if (window.qrcode) return draw();
  loadQR().then(draw, () => { el.textContent = 'Open ' + text; });
}
let toastT;
function toast(msg) {
  const t = $('#toast'); t.textContent = msg; t.classList.remove('hidden');
  clearTimeout(toastT); toastT = setTimeout(() => t.classList.add('hidden'), 3200);
}
const show = id => { for (const s of ['#home', '#host', '#phone']) $(s).classList.toggle('hidden', s !== id); document.body.dataset.screen = id.slice(1); };

/* ---------- Link parsing ---------- */
function parseLink(raw) {
  const m = String(raw || '').match(/https?:\/\/[^\s<>"']+/i);
  if (!m) return null;
  let u; try { u = new URL(m[0]); } catch { return null; }
  const host = u.hostname.replace(/^(www|m|mobile)\./, '');
  const p = u.pathname; let r;
  if (host === 'youtube.com' || host === 'music.youtube.com') {
    r = p.match(/^\/(?:shorts|embed|live)\/([\w-]{11})/);
    const v = u.searchParams.get('v');
    const id = r ? r[1] : (v && /^[\w-]{11}$/.test(v) ? v : null);
    if (id) return { platform: 'youtube', vid: id, url: 'https://www.youtube.com/shorts/' + id };
  }
  if (host === 'youtu.be') {
    const id = p.slice(1, 12);
    if (/^[\w-]{11}$/.test(id)) return { platform: 'youtube', vid: id, url: 'https://www.youtube.com/shorts/' + id };
  }
  if (host === 'instagram.com' || host === 'instagr.am') {
    r = p.match(/^\/(?:[\w.]+\/)?(reels?|p|tv)\/([\w-]+)/);
    if (r) { const kind = r[1] === 'p' ? 'p' : 'reel'; return { platform: 'instagram', kind, vid: r[2], url: `https://www.instagram.com/${kind}/${r[2]}/` }; }
  }
  if (host === 'facebook.com' || host === 'fb.com' || host === 'fb.watch' || host.endsWith('.facebook.com')) {
    r = p.match(/\/(reel|videos)\/(\d+)/);
    const v = u.searchParams.get('v');
    if (r) return { platform: 'facebook', vid: r[2], url: r[1] === 'reel' ? `https://www.facebook.com/reel/${r[2]}` : `https://www.facebook.com/watch/?v=${r[2]}` };
    if (v && /^\d+$/.test(v)) return { platform: 'facebook', vid: v, url: `https://www.facebook.com/watch/?v=${v}` };
    // share links (facebook.com/share/r/…, fb.watch/…): keep the path, drop tracking parameters
    return { platform: 'facebook', vid: null, url: (host === 'fb.watch' ? 'https://fb.watch' : 'https://www.facebook.com') + p };
  }
  if (/(^|\.)pinterest\.[a-z]{2,3}(\.[a-z]{2})?$/.test(host)) {
    r = p.match(/^\/pin\/(?:[\w-]+--)?(\d+)/);
    if (r) return { platform: 'pinterest', vid: r[1], url: `https://www.pinterest.com/pin/${r[1]}/` };
  }
  if (host === 'pin.it') return { platform: 'pinterest', vid: null, url: 'https://pin.it' + p.replace(/\/$/, '') };
  if (host.endsWith('tiktok.com')) {
    r = p.match(/\/video\/(\d{8,})/);
    if (r) return { platform: 'tiktok', vid: r[1], url: 'https://www.tiktok.com' + p };
    return { platform: 'tiktok', vid: null, url: u.href };
  }
  return { platform: 'other', vid: null, url: u.href };
}
const PNAME = { youtube: 'YouTube', instagram: 'Instagram', tiktok: 'TikTok', facebook: 'Facebook', pinterest: 'Pinterest', other: 'Link' };

/* =====================================================================
   HOST (the TV / laptop screen)
   ===================================================================== */
let S = null;            // host state
let peer = null;
const conns = new Map(); // pid -> DataConnection
let playToken = 0, timer = null, igWin = null, lastAdvance = 0, wakeLock = null;
let brk = null;           // break between reels: { pid, id, total, left, paused, iv, prev, rewinds }
let rewindQueue = [];     // replays of the last-played reel stacked during its break: [{ pid, id }]
let rewindNext = null;    // the queued reel to play once the rewindQueue runs dry: { pid, id }
let idleRewind = null;    // idle after a reel with nothing queued: { pid, id } — sender may rewind anytime, until the 3-rewind cap
let lastEnd = 0;          // when the last reel finished with nothing queued

function freshState(code) {
  return { code, created: Date.now(), players: {}, order: [], round: [], roundNo: 0, lastPid: null, now: null,
    settings: { igSecs: 45, igWin: false, anySkip: true, gapSecs: 10, reactions: true } };
}
// Saving the room (so a reload picks up where it left off) writes the whole state, which blocks the page
// briefly. Coalesce: at most one write per 500 ms, always with the latest state; written right away
// when the page is hidden or closing.
let saveT = null;
function saveNow() { clearTimeout(saveT); saveT = null; if (S) store.set('host', S); }
const saveHost = () => { if (!saveT) saveT = setTimeout(saveNow, 500); };
// Page closing / TV switching away: send the pending phone update (which also saves), then write the save
function flushPending() { if (flushT) flushState(); if (saveT) saveNow(); }
addEventListener('pagehide', flushPending);
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') flushPending(); });
const pendingItem = pid => S.players[pid]?.items.find(i => i.status === 'queued');
const findItem = (pid, id) => S.players[pid]?.items.find(i => i.id === id);

// Fair order: a fixed rotation (round robin). After someone's turn, it passes to the next person in the
// rotation who has a reel waiting; people without one are skipped. So between two of your reels, everyone
// else with a reel waiting gets exactly one turn. A round is one full lap of the rotation.
function rotation() {
  if (!S.rot) S.rot = S.order.slice();          // rooms saved before the rotation existed
  return S.rot;
}
// New people join at the end of the current lap (just before whoever is playing / played last),
// so they never jump ahead of people already waiting
function joinRotation(pid) {
  const rot = rotation(); if (rot.includes(pid)) return;
  const anchor = S.now ? S.now.pid : brk ? brk.pid : S.lastPid;
  const at = anchor != null ? rot.indexOf(anchor) : -1;
  if (at < 0) rot.push(pid); else rot.splice(at, 0, pid);
}
function pickNext() {
  const rot = rotation(), n = rot.length;
  const from = S.lastPid != null ? rot.indexOf(S.lastPid) : -1;
  for (let k = 1; k <= n; k++) {
    const pid = rot[(from + k) % n];
    if (pendingItem(pid)) { if (!S.roundNo || from + k >= n) S.roundNo++; return pid; }
  }
  return null;
}
// Who plays after the current reel, in order (each person once, with their next reel)
function upcoming() {
  const rot = rotation(), n = rot.length, out = [];
  if (brk && brk.pid && !S.now) out.push(brk.pid);           // the break is already showing who's next
  const anchor = S.now ? S.now.pid : brk ? brk.pid : S.lastPid;
  const from = anchor != null ? rot.indexOf(anchor) : -1;
  for (let k = 1; k <= n; k++) { const pid = rot[(from + k + n) % n]; if (!out.includes(pid) && pendingItem(pid)) out.push(pid); }
  return out;
}

function startHost(resume) {
  S = resume || freshState(newCode());
  idleRewind = null; rewindQueue = []; rewindNext = null;
  if (S.now) { const it = findItem(S.now.pid, S.now.id); if (it) it.status = 'queued'; S.now = null; }
  show('#host');
  const url = BASE + '?join=' + S.code;
  qr($('#qrBig'), url); qr($('#qrSmall'), url);
  for (const id of ['#codeBig', '#codeSmall', '#codeDeck']) $(id).textContent = S.code;
  for (const el of document.querySelectorAll('.joinUrl')) el.textContent = url.replace(/^https?:\/\//, '');
  $('#hostKey').value = store.get('hostKey', '');
  $('#hostKeyRow').classList.toggle('hidden', !MEDIA);
  if (MEDIA && !store.get('hostKey', '')) setTimeout(() => toast('Add your host key in Settings to play reels full screen'), 1500);
  if (S.settings.gapSecs == null) S.settings.gapSecs = 10;
  $('#gapSecs').value = String(S.settings.gapSecs); syncGap();
  // Self-hosted: reels download and play to the end, so the Instagram embed settings don't apply
  for (const id of ['#igSecsRow', '#igWinRow']) if (MEDIA) $(id).classList.add('hidden');
  $('#igSecs').value = String(S.settings.igSecs); $('#igWin').checked = S.settings.igWin; $('#anySkip').checked = S.settings.anySkip;
  if (S.settings.reactions == null) S.settings.reactions = true; // rooms saved before this setting existed
  $('#reactOn').checked = S.settings.reactions;
  saveHost(); renderHost(); openHostPeer(0); pokeDeck();
  for (const pid of S.order) for (const it of S.players[pid].items) if (it.status === 'queued') prefetchMedia(it);
  try { navigator.wakeLock?.request('screen').then(l => { wakeLock = l; }).catch(() => {}); } catch {}
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && S) try { navigator.wakeLock?.request('screen').then(l => { wakeLock = l; }).catch(() => {}); } catch {}
    if (document.visibilityState === 'visible' && peer && !peer.destroyed) { if (peer.check) peer.check(); else if (peer.disconnected) try { peer.reconnect(); } catch {} }
  });
  if (pickable()) advance('start');
}
const pickable = () => S.order.some(pid => pendingItem(pid));

function setStatus(txt, ok) { const el = $('#status'); el.textContent = (ok ? '● ' : '') + txt; el.style.color = ok ? 'var(--led)' : ''; }

function openHostPeer(tries) {
  if (typeof Peer === 'undefined') { setStatus('Could not load the connection library'); return; }
  setStatus('Connecting…');
  peer = new Peer(PREFIX + S.code, PEER_OPTS);
  peer.on('open', () => setStatus('Live: phones can join', true));
  peer.on('connection', conn => {
    conn.on('data', d => onHostMsg(conn, d));
    conn.on('close', () => { if (conn.pid && conns.get(conn.pid) === conn) { conns.delete(conn.pid); lastSent.delete(conn.pid); renderHost(); broadcast(); } });
  });
  peer.on('disconnected', () => { setStatus('Reconnecting…'); setTimeout(() => { try { if (!peer.destroyed) peer.reconnect(); } catch {} }, 2000); });
  peer.on('error', err => {
    if (err.type === 'unavailable-id') {
      // usually our own previous session still held by the server after a reload
      peer.destroy();
      if (tries < 6) { setStatus('Reclaiming room ' + S.code + '…'); setTimeout(() => openHostPeer(tries + 1), 3000); }
      else { S.code = newCode(); toast('Switched to a new room code'); startHost(S); }
    } else if (['network', 'server-error', 'socket-error', 'socket-closed'].includes(err.type)) {
      setStatus('Offline, retrying…');
      setTimeout(() => { if (peer.destroyed) openHostPeer(tries); else if (peer.disconnected) try { peer.reconnect(); } catch {} }, 4000);
    }
  });
}

function onHostMsg(conn, d) {
  if (!d || typeof d !== 'object') return;
  if (d.t === 'hello') {
    const pid = String(d.pid || '').slice(0, 40); if (!pid) return;
    const name = String(d.name || 'Someone').trim().slice(0, 20) || 'Someone';
    conn.pid = pid; conns.set(pid, conn); lastSent.delete(pid);
    if (!S.players[pid]) { S.players[pid] = { name, items: [] }; S.order.push(pid); joinRotation(pid); }
    S.players[pid].name = name;
    broadcast(); return;
  }
  const pid = conn.pid; if (!pid || !S.players[pid]) return;
  const P = S.players[pid];
  if (d.t === 'add') {
    const L = parseLink(d.url); if (!L) return send(pid, { t: 'toast', msg: "That doesn't look like a link" });
    const id = String(d.id || uid()).slice(0, 40);
    if (P.items.some(i => i.id === id)) return broadcast(); // resend after reconnect
    for (const q of S.order) {
      const dup = S.players[q].items.find(i => i.url === L.url);
      if (dup) return send(pid, { t: 'toast', msg: q === pid ? 'You already added that one' : 'Already sent by ' + S.players[q].name, dupId: id });
    }
    if (P.items.filter(i => i.status === 'queued').length >= 40) return send(pid, { t: 'toast', msg: 'Max 40 waiting. Let some play first!' });
    const item = { id, ...L, status: 'queued', reacts: 0, at: Date.now() };
    P.items.push(item);
    prefetchMedia(item);
    if (!S.now && !brk) advance('new'); else broadcast();
  } else if (d.t === 'remove') {
    const i = P.items.findIndex(x => x.id === d.id && x.status === 'queued');
    if (i >= 0) { P.items.splice(i, 1); broadcast(); }
  } else if (d.t === 'react') {
    if (!S.settings.reactions) return send(pid, { t: 'toast', msg: 'The host turned reactions off' });
    const e = ['😂', '🔥', '😮', '💀', '❤️'].includes(d.e) ? d.e : null; if (!e) return;
    floaty(e, P.name);
    if (S.now) { const it = findItem(S.now.pid, S.now.id); if (it && S.now.pid !== pid) it.reacts++; saveHost(); }
  } else if (d.t === 'rewind') {
    // Only the person who sent the last-played reel: during its break (queued, plays when the
    // break ends), or anytime while the idle screen is up with nothing queued (plays at once).
    if (brk && brk.prevPid) {
      if (brk.prevPid !== pid) return send(pid, { t: 'toast', msg: 'Only ' + S.players[brk.prevPid].name + ' can rewind that reel' });
      const prevIt = findItem(brk.prevPid, brk.prevId);
      if (!prevIt) return;
      if ((prevIt.rewinds || 0) + brk.rewinds >= 3) return send(pid, { t: 'toast', msg: 'That reel has already been rewound 3 times' });
      brk.rewinds++;
      send(pid, { t: 'toast', msg: brk.rewinds === 1 ? 'Rewinding…' : 'Rewinding ×' + brk.rewinds });
      broadcast();
    } else if (idleRewind) {
      if (idleRewind.pid !== pid) return send(pid, { t: 'toast', msg: 'Only ' + S.players[idleRewind.pid].name + ' can rewind that reel' });
      const it = findItem(idleRewind.pid, idleRewind.id);
      if (!it) return;
      if ((it.rewinds || 0) >= 3) return send(pid, { t: 'toast', msg: 'That reel has already been rewound 3 times' });
      const w = idleRewind; idleRewind = null;
      playRewindEntry({ pid: w.pid, id: w.id });
    } else return send(pid, { t: 'toast', msg: 'Rewind is only available during the break after a reel, or while the screen is idle with nothing queued' });
  } else if (d.t === 'skip') {
    if (brk) return send(pid, { t: 'toast', msg: 'It’s a break. The host starts the next reel' });
    const mine = S.now && S.now.pid === pid;
    if (!mine && !S.settings.anySkip) return send(pid, { t: 'toast', msg: 'Only the host can skip right now' });
    if (Date.now() - lastAdvance < 1500) return;
    toast(P.name + ' skipped'); advance('skip');
  }
}

function send(pid, msg) { const c = conns.get(pid); if (c && c.open) try { c.send(msg); } catch {} }

// Everyone's reels, for "All tapes" on the phones: on the TV, then waiting (in the order shared),
// then shown (most recent first, last 30)
function allTapes() {
  const list = [];
  S.order.forEach((pid, pi) => { for (const i of S.players[pid].items) list.push({ i, pid, pi }); });
  const by = st => list.filter(x => x.i.status === st);
  return [...by('playing'), ...by('queued').sort((a, b) => (a.i.at || 0) - (b.i.at || 0)),
    ...by('played').sort((a, b) => (b.i.playedAt || 0) - (a.i.playedAt || 0)).slice(0, 30)];
}
function stateFor(pid, all = allTapes()) {
  const P = S.players[pid];
  const nowP = S.now && S.players[S.now.pid];
  const nowIt = S.now && findItem(S.now.pid, S.now.id);
  let pos = null;
  if (P && pendingItem(pid)) { const i = upcoming().indexOf(pid); pos = i >= 0 ? i + 1 : null; }
  return {
    t: 'state', code: S.code,
    now: nowIt ? { from: nowP.name, platform: nowIt.platform, mine: S.now.pid === pid } : null,
    brk: brk ? { from: S.players[brk.pid]?.name || '', mine: brk.pid === pid, left: brk.total < 0 || brk.paused ? null : brk.left } : null,
    // Rewind: only the sender of the last-played reel sees this, and only during its break
    // or while the screen is idle with nothing queued (until the 3-rewind cap)
    rewind: brk && brk.prevPid === pid && findItem(brk.prevPid, brk.prevId)
      ? { left: Math.max(0, 3 - ((findItem(brk.prevPid, brk.prevId).rewinds || 0) + brk.rewinds)), queued: brk.rewinds }
      : idleRewind && idleRewind.pid === pid && findItem(idleRewind.pid, idleRewind.id)
        ? { left: Math.max(0, 3 - (findItem(idleRewind.pid, idleRewind.id).rewinds || 0)) } : null,
    pos,
    reactions: S.settings.reactions !== false,
    players: S.order.map(q => ({ name: S.players[q].name, me: q === pid, online: conns.has(q),
      queued: S.players[q].items.filter(i => i.status === 'queued').length })),
    mine: P ? P.items.map(i => ({ id: i.id, url: i.url, platform: i.platform, status: i.status, title: i.title || null })) : [],
    all: all.map(({ i, pid: q, pi }) => ({ id: i.id, url: i.url, platform: i.platform, status: i.status, title: i.title || null, from: S.players[q].name, pi, mine: q === pid }))
  };
}
// Phones get the room state. Changes that come in a burst (everyone reconnecting, several reels at once)
// go out as one update ~80 ms later; the shared tape list is built once per update; and a phone whose
// view didn't change isn't sent anything. The TV's own screen redraws at most once per animation frame,
// so a burst of messages (reactions, phones reconnecting) can't queue up a render per message.
let flushT = null, renderT = null;
const lastSent = new Map();   // pid -> the state JSON that phone last got
function scheduleRender() {
  if (renderT != null) return;
  renderT = requestAnimationFrame(() => { renderT = null; renderHost(); });
}
function broadcast() {
  scheduleRender();
  if (!flushT) flushT = setTimeout(flushState, 80);
}
function flushState() {
  clearTimeout(flushT); flushT = null;
  if (!S) return;
  const all = allTapes();
  for (const pid of conns.keys()) {
    const st = stateFor(pid, all), json = JSON.stringify(st);
    if (lastSent.get(pid) === json) continue;
    lastSent.set(pid, json); send(pid, st);
  }
  saveHost();
}


const STRIPES = ['var(--s1)', 'var(--s5)', 'var(--s3)', 'var(--s4)', 'var(--s2)'];
const pcolor = pid => STRIPES[Math.max(0, S.order.indexOf(pid)) % STRIPES.length];
const waiting = pid => S.players[pid].items.filter(i => i.status === 'queued').length;
function spine(pid, meta, cls) {
  return h('li', { class: 'spine' + (cls ? ' ' + cls : ''), style: '--c:' + pcolor(pid) }, h('i'), h('span', { class: 'lbl' }, S.players[pid].name), h('span', { class: 'meta' }, meta));
}
// Replace a list's items only when what they'd show actually changed (no tearing down labels on every update)
function setList(el, key, build) {
  if (el.dataset.key === key) return;
  el.dataset.key = key; el.replaceChildren(...build());
}
function renderHost() {
  if (!S) return;
  const nowIt = S.now && findItem(S.now.pid, S.now.id);
  $('#idle').classList.toggle('hidden', !!nowIt || !!brk);
  if (nowIt || brk) $('#idle').classList.remove('late', 'over-ghost');
  $('#host').classList.toggle('screen-on', !nowIt);   // idle/break screen up: side columns step back
  if (nowIt) {
    $('#roundLbl').textContent = 'Round ' + S.roundNo;
    $('#nowFrom').textContent = 'From ' + S.players[S.now.pid].name;
    $('#nowTitle').textContent = nowIt.title || '';
    $('#nowWhat').textContent = PNAME[nowIt.platform];
  }
  // idle screen wording (only when it changes: rebuilding it on every render would restart the ▸ blink)
  const tapeOut = !!S.order.length;
  if ($('#idleTitle').dataset.tapeout !== String(tapeOut)) {
    $('#idleTitle').dataset.tapeout = String(tapeOut);
    $('#idleTitle').replaceChildren(tapeOut ? 'Tape’s out ' : 'Insert tape ', h('span', { class: 'blink' }, '▸'));
    $('#idleSub').textContent = tapeOut ? 'Share another reel to keep it going' : 'Scan with your phone camera, then share a reel';
  }

  // right rail: on air + up next, as tape spines
  const order = upcoming();
  if ($('#upLbl').textContent !== 'Up next') $('#upLbl').textContent = 'Up next';
  const rows = [];   // [pid, meta, class] or [null, text]
  if (nowIt) rows.push([S.now.pid, '▶ Now', 'now']);
  order.slice(0, 4).forEach((pid, i) => rows.push([pid, (i === 0 ? 'Next · ' : '#' + (i + 1) + ' · ') + waiting(pid) + ' waiting', conns.has(pid) ? '' : 'off']));
  if (order.length > 4) rows.push([null, '+' + (order.length - 4) + ' more']);
  if (!nowIt && !order.length) rows.push([null, 'Nobody has reels waiting']);
  setList($('#upNext'), JSON.stringify(rows.map(r => [r[0] && S.players[r[0]].name, pcolor(r[0]), ...r])), () => rows.map(([pid, meta, cls]) =>
    pid == null ? h('li', { class: 'more' }, meta) : spine(pid, cls === 'now' ? h('b', null, meta) : meta, cls)));

  // idle: everyone in the room
  const prow = S.order.map(pid => [pid, S.players[pid].name, pcolor(pid), waiting(pid) + ' waiting · ' + S.players[pid].items.filter(i => i.status === 'played').length + ' shown', conns.has(pid) ? '' : 'off']);
  setList($('#players'), JSON.stringify(prow), () => prow.map(([pid, , , meta, cls]) => spine(pid, meta, cls)));
  // idle: leaderboard
  const all = S.order.flatMap(pid => S.players[pid].items.filter(i => i.status === 'played' && i.reacts > 0).map(i => ({ name: S.players[pid].name, ...i })));
  all.sort((a, c) => c.reacts - a.reacts);
  const top = all.slice(0, 3).map((it, i) => (i + 1) + '. ' + it.name + ' · ' + (it.title ? '“' + (it.title.length > 40 ? it.title.slice(0, 38) + '…' : it.title) + '”' : PNAME[it.platform]) + ' · ' + it.reacts + ' ♥');
  setList($('#board'), JSON.stringify(top), () => top.length ? [h('div', { class: 'osd', style: 'opacity:.7' }, 'Most reacted so far'), ...top.map(t => h('div', { class: 'osd' }, t))] : []);
}

/* ---------- Playback ---------- */
function stopPlayback() {
  playToken++;
  clearInterval(clockIv);
  clearTimer();
  $('#frame').replaceChildren(); $('#frame').classList.remove('wide');
  hint(null);
}
// Progress bars move with transform (compositor only), never by changing their width
function setBars(frac, withBreak) {
  const t = 'scaleX(' + Math.max(0, Math.min(1, frac)).toFixed(4) + ')';
  $('#tbar').style.transform = t;
  // during a break the blue screen has its own bar in the middle; the bottom bar stays empty
  $('#stageBar').style.transform = withBreak ? 'scaleX(0)' : t;
  if (withBreak) $('#brkBar i').style.transform = t;
}
function pauseLbl(txt) {
  $('#btnPause .lbl').textContent = txt;
  const paused = /^resume/i.test(txt);
  $('#btnPause').classList.toggle('on', paused);
  if (S && S.now) $('#osdState').replaceChildren(paused ? h('span', { class: 'blink' }, h('i', { class: 'pz' }), ' Pause') : '▶ Play');
}
function hint(txt) { const el = $('#hint'); el.classList.toggle('hidden', !txt); if (txt) el.textContent = txt; }

function advance(reason) {
  lastAdvance = Date.now();
  if (brk) return endBreak();          // Next/skip during a break: start the next reel now
  if (idleRewind) idleRewind = null; // advancing (e.g. Next, or a new reel) leaves the idle screen
  let prev = null;
  if (S.now) {
    const it = findItem(S.now.pid, S.now.id);
    if (it) { it.status = 'played'; it.playedAt = Date.now(); prev = { pid: S.now.pid, id: S.now.id, name: S.players[S.now.pid].name, reacts: it.reacts || 0 }; }
    S.lastPid = S.now.pid;
  }
  const ghost = S.now ? stopCard() : null; // freeze the reel that just ended, show ■ STOP
  stopPlayback();
  // Rewound replays go first, back-to-back; the queued reel resumes after them
  if (rewindQueue.length) { const e = rewindQueue.shift(); if (playRewindEntry(e)) { if (ghost) ghostTo('play'); return; } }
  if (rewindNext) {
    const n = rewindNext; rewindNext = null;
    const it = findItem(n.pid, n.id);
    if (it && it.status === 'queued') { playItem(n.pid, it); if (ghost) ghostTo('play'); return; }
  }
  const gap = S.settings.gapSecs;
  const pid = pickNext();
  if (!pid) { if (prev) { lastEnd = Date.now(); startIdleRewind(prev); } S.now = null; broadcast(); if (ghost) ghostTo('idle'); return; }
  const it = pendingItem(pid);
  // A break after each reel (time to talk about it); the next one downloads meanwhile
  if (prev && gap !== 0) { startBreak(pid, it, prev); if (ghost) ghostTo('break'); return; }
  // A reel shared shortly after the queue ran dry still waits out the rest of the break
  const since = (Date.now() - lastEnd) / 1000, win = gap > 0 ? gap : 60;
  if (reason === 'new' && gap !== 0 && since < win) return startBreak(pid, it, null, gap > 0 ? gap - since : -1);
  playItem(pid, it, ghost ? STOP_MS : 0);
  if (ghost) ghostTo('play');
}
function playItem(pid, it, enterDelay = 0) {
  it.status = 'playing'; S.now = { pid, id: it.id };
  dropFrozen();            // a frozen frame behind "Tape's out" goes away
  broadcast();
  startClock();
  pauseLbl('Pause');
  showSides();
  play(it);
  enterPlay(enterDelay);
}

/* ---------- Transitions: ■ STOP end card, freeze-frame, ▶ PLAY entrance ---------- */
const STOP_MS = 650;
let ghostT = [];
// Move the paused video (it keeps its last frame) into a layer above the stage, with ■ STOP over it
function stopCard() {
  dropGhost();
  const box = h('div', { class: 'gbox' + ($('#frame').classList.contains('wide') ? ' wide' : '') });
  const v = $('#frame video');
  if (v) { try { v.pause(); } catch {} box.append(v); }
  box.append(h('i', { class: 'track' }), h('div', { class: 'stopcard osd' }, '■ Stop'));
  const g = h('div', { id: 'ghost' }, box);
  $('#stage').append(g);
  $('#osdState').textContent = '■ Stop';
  return g;
}
// What happens to the frozen frame once ■ STOP has shown
function ghostTo(next) {
  const g = $('#ghost'); if (!g) return;
  const later = (fn, ms) => ghostT.push(setTimeout(fn, ms));
  if (next === 'idle') {
    $('#idle').classList.add('late', 'over-ghost');                 // "Tape's out" fades in over it
    later(() => g.classList.add('frozen'), STOP_MS);                 // last frame stays, dimmed and blurred
  } else if (next === 'break') {
    $('#break').classList.add('late');                               // blue screen fades in over it
    later(() => dropGhost(), STOP_MS + 700);
  } else {
    later(() => g.classList.add('out'), STOP_MS);                    // fade away, the next reel enters
    later(() => dropGhost(), STOP_MS + 450);
  }
}
function dropFrozen() {                                               // fade the freeze-frame out gently
  const g = $('#ghost'); if (!g || !g.classList.contains('frozen')) return;
  g.id = ''; g.classList.add('out'); setTimeout(() => { const v = g.querySelector('video'); if (v) v.removeAttribute('src'); g.remove(); }, 450);
}
function dropGhost() {
  const g = $('#ghost'); if (!g) return;
  ghostT.forEach(clearTimeout); ghostT = [];
  const v = g.querySelector('video'); if (v) { v.removeAttribute('src'); try { v.load(); } catch {} }
  g.remove();
}
// ▶ PLAY: the new reel comes in with a short tracking wobble
let enterT = null;
function enterPlay(delay) {
  const f = $('#frame'), flash = $('#playFlash');
  clearTimeout(enterT);
  f.classList.remove('enter'); flash.classList.remove('show');
  enterT = setTimeout(() => {
    void f.offsetWidth; f.classList.add('enter');
    void flash.offsetWidth; flash.classList.add('show');
  }, delay);
}
// "SP 0:00:12" on-screen timecode: the video's own time, or time since the reel started
let clockIv = null, clockT0 = 0;
function startClock() {
  clearInterval(clockIv); clockT0 = Date.now();
  const tick = () => {
    const v = $('#frame video'), t = Math.floor(v ? v.currentTime : (Date.now() - clockT0) / 1000);
    $('#osdTime').textContent = 'SP 0:' + String(Math.floor(t / 60)).padStart(2, '0') + ':' + String(t % 60).padStart(2, '0');
  };
  tick(); clockIv = setInterval(tick, 1000);
}

/* ---------- Break between reels ---------- */
function startBreak(pid, it, prev, secs) {
  S.now = null;
  dropFrozen();
  const total = S.settings.gapSecs; // seconds, or -1 = until the host presses Next
  brk = { pid, id: it?.id || null, total, left: secs ?? total, paused: false, prev, prevPid: prev?.pid || null, prevId: prev?.id || null, rewinds: 0, token: ++playToken };
  if (it) prefetchMedia(it);
  renderBreak(); broadcast();
  brk.iv = setInterval(() => {
    if (!brk) return;
    if (!brk.paused && brk.total > 0) {
      brk.left -= 0.25;
      if (brk.left <= 0) return endBreak();
    }
    renderBreakTick();
  }, 250);
  if (it) watchReady(brk.token, it);
}
function endBreak() {
  const b = brk; if (!b) return;
  clearInterval(b.iv); brk = null;
  $('#break').classList.add('hidden'); $('#break').classList.remove('late'); clearTimer();
  // The reel picked for next may have been removed in the meantime (or none was queued,
  // e.g. this break exists only so the last reel can be rewound)
  let pid = b.pid, it = b.pid && findItem(b.pid, b.id);
  if (!it) {
    if (b.pid) it = pendingItem(b.pid);
    if (!it) { pid = pickNext(); it = pid && pendingItem(pid); }
  }
  // Rewinds stacked during the break override the next reel: replay the last-played reel
  // that many times back-to-back (no break between replays), then play the queued reel
  if (b.rewinds > 0 && b.prevPid) {
    rewindQueue = Array.from({ length: b.rewinds }, () => ({ pid: b.prevPid, id: b.prevId }));
    rewindNext = it ? { pid, id: it.id } : null;
    if (playRewindEntry(rewindQueue.shift())) return;
    rewindNext = null;
  }
  if (!it) { S.now = null; lastEnd = Date.now(); broadcast(); return; }
  playItem(pid, it);
}
// Replay a rewound reel: count it against the reel's 3-rewind cap, then play it like a fresh turn
function playRewindEntry(e) {
  const it = e && findItem(e.pid, e.id);
  if (!it) return false;
  it.rewinds = (it.rewinds || 0) + 1; saveHost();
  playItem(e.pid, it);
  return true;
}
// Idle after a reel with nothing queued: the normal idle screen shows, and the sender's phone
// gets a plain Rewind button. No time limit — a press replays the reel at once, and after each
// replay the button comes back (until the reel's 3-rewind cap). A new share clears this.
function startIdleRewind(prev) {
  idleRewind = { pid: prev.pid, id: prev.id };
  broadcast();
}
function toggleBreakPause() {
  if (brk.total < 0) return toast('Press Next ▸ to start the next reel');
  brk.paused = !brk.paused;
  renderBreakTick(); broadcast();
}
function renderBreak() {
  const it = brk.pid && findItem(brk.pid, brk.id);
  $('#brkFrom').textContent = brk.pid ? (S.players[brk.pid]?.name || '') : 'Nothing queued yet';
  $('#brkWhat').textContent = it ? PNAME[it.platform] : '';
  $('#brkPrev').textContent = brk.prev ? 'That was from ' + brk.prev.name + (brk.prev.reacts ? ' · ' + brk.prev.reacts + ' reaction' + (brk.prev.reacts === 1 ? '' : 's') : '') : '';
  $('#brkReady').textContent = !brk.pid ? 'Share a reel, or rewind the last one' : canDirect(it || {}) ? 'Getting it ready…' : '';
  $('#brkReady').classList.remove('ok');
  $('#break').classList.remove('hidden');
  renderBreakTick();
}
function renderBreakTick() {
  if (!brk) return;
  const hold = brk.total < 0;
  $('#brkCount').textContent = hold ? '' : String(Math.max(0, Math.ceil(brk.left)));
  $('#brkHelp').textContent = hold ? 'Press Next ▸ when you’re ready'
    : brk.paused ? 'On hold · press Space (OK) to resume, Next ▸ to start now'
    : 'Next ▸ starts it now · Space (OK) holds the countdown';
  setBars(hold ? 0 : 1 - brk.left / brk.total, true);
  $('#brkTag').classList.toggle('blink', !brk.paused);
  $('#brkRewind').textContent = brk.rewinds ? '↺ Rewind queued ×' + brk.rewinds : '';
  pauseLbl(brk.paused ? 'Resume' : 'Hold');
}
function watchReady(token, it) {
  // Show on the break screen when the next reel has finished downloading (no polling of its own)
  if (!canDirect(it)) return;
  const e = trackMedia(it);
  const show = () => {
    if (!brk || brk.token !== token) return off();
    if (e.status === 'ready') { $('#brkReady').textContent = '✓ Ready'; $('#brkReady').classList.add('ok'); off(); }
    else if (e.status === 'error') { $('#brkReady').textContent = 'Will use the ' + PNAME[it.platform] + ' player'; off(); }
  };
  const off = onMedia(e, show); show();
}

function startTimer(secs, token) {
  clearTimer();
  timer = { total: secs, left: secs, paused: false, token };
  timer.iv = setInterval(() => {
    if (!timer || timer.token !== playToken) return clearTimer();
    if (!timer.paused) timer.left -= 0.25;
    setBars(1 - timer.left / timer.total);
    if (timer.left <= 0) advance('timer');
  }, 250);
  pauseLbl('Pause timer');
}
function clearTimer() {
  if (timer) clearInterval(timer.iv);
  timer = null; setBars(0, true);
}
function togglePause() {
  if (brk) return toggleBreakPause();
  const v = $('#frame video');
  if (v) { if (v.muted) unmuteVideo(v); else if (v.paused) v.play().catch(() => {}); else v.pause(); return; }
  if (!timer) return toast('No timer on this one');
  timer.paused = !timer.paused;
  pauseLbl(timer.paused ? 'Resume timer' : 'Pause timer');
}

function iframe(src) {
  const f = h('iframe', { src, allow: 'autoplay; encrypted-media; fullscreen; picture-in-picture', allowfullscreen: '', scrolling: 'no', referrerpolicy: 'strict-origin-when-cross-origin' });
  $('#frame').append(f); return f;
}

async function play(it) {
  const token = playToken;
  if (canDirect(it)) return playDirect(it, token);
  if (it.platform === 'facebook') return playFacebook(it, token);
  if (it.platform === 'pinterest') return playPinterest(it, token);
  if (it.platform === 'youtube') return playYouTube(it, token);
  if (it.platform === 'tiktok') return playTikTok(it, token);
  if (it.platform === 'instagram') return playInstagram(it, token);
  return outCard(it, token, 'This kind of link can’t play on the big screen. Scan to open it on your phones.', 20);
}

/* ---------- Deck + settings (TV controls) ---------- */
function syncGap() {
  const v = $('#gapSecs').value, bs = [...document.querySelectorAll('#gapSlide button')];
  bs.forEach((b, i) => { const on = b.dataset.v === v; b.setAttribute('aria-pressed', on); if (on) $('#gapSlide').style.setProperty('--i', i); });
  $('#gapSlide').style.setProperty('--n', bs.length);
}
let deckT = null;
const settingsOpen = () => !$('#settings').classList.contains('hidden');
function pokeDeck() {
  $('#host').classList.remove('deck-off', 'calm');
  clearTimeout(deckT);
  deckT = setTimeout(() => {
    // Stay up while settings are open, or while someone is navigating the deck with a remote/keyboard.
    // (A button clicked with the mouse also keeps focus, but that must not pin the deck forever.)
    const a = document.activeElement;
    const navigating = a && a !== document.body && a.closest && a.closest('#deck,#settings') && a.matches(':focus-visible');
    if (settingsOpen() || navigating) return pokeDeck();
    $('#host').classList.add('deck-off');
    if (!sidesT) $('#host').classList.add('calm');
  }, 4000);
}
// A new reel: show who sent it at full brightness for a few seconds, then let the sides fade back
let sidesT = null;
function showSides() {
  $('#host').classList.remove('calm'); clearTimeout(sidesT);
  sidesT = setTimeout(() => { sidesT = null; if ($('#host').classList.contains('deck-off')) $('#host').classList.add('calm'); }, 6000);
}
function toggleSettings(open = !settingsOpen()) {
  $('#settings').classList.toggle('hidden', !open);
  $('#btnSettings').setAttribute('aria-expanded', open); $('#btnSettings').classList.toggle('on', open);
  if (open) { syncGap(); const f = $('#settings').querySelector('button,input:not([tabindex="-1"])'); if (TV && f) f.focus(); }
  else if (document.activeElement && document.activeElement.closest('#settings')) $('#btnSettings').focus();
  pokeDeck();
}

/* ---------- Downloaded reels (self-hosted media service) ---------- */
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function prepareMedia(url) {
  const r = await fetch(MEDIA.api + '?url=' + encodeURIComponent(url), { cache: 'no-store', headers: { 'X-Hyst-Key': store.get('hostKey', '') } });
  if (r.status === 401 || r.status === 503) {
    mediaKeyOk = false;
    const j = await r.json().catch(() => ({}));
    return { status: 'error', error: (j.error || 'Host key rejected') + '. Check the host key in Settings' };
  }
  if (r.status >= 400) throw new Error('HTTP ' + r.status);   // e.g. 429 from the rate limit: try again later
  return r.json();
}

/* ---------- Media status: one tracker per reel, one scheduler for all requests ----------
   The playing reel and the next one are checked often; the rest of the queue every few seconds; and the
   TV never sends more than one request per PACE_MS (nginx allows 2/s per IP), however long the queue is.
   Prefetching, the break screen's "✓ Ready" and playback all read the same tracker. */
const media = new Map();                 // url -> { url, it, status, src, error, meta, next, done, inflight, fails, readyTries, subs }
const HOT_MS = 1200, COOL_MS = 5000, PACE_MS = 600;
let pumpT = null, lastPoll = 0, lastHot = false;
function trackMedia(it) {
  let e = media.get(it.url);
  if (!e) { e = { url: it.url, it, status: 'unknown', next: 0, done: false, inflight: false, fails: 0, readyTries: 0, subs: new Set() }; media.set(it.url, e); }
  e.it = it;
  pump();
  return e;
}
function onMedia(e, f) { e.subs.add(f); return () => e.subs.delete(f); }
function hotUrls() {                     // the reel on screen (if still downloading) and the next one
  const hot = new Set(), add = it => it && hot.add(it.url);
  if (!S) return hot;
  if (S.now) add(findItem(S.now.pid, S.now.id));
  if (brk) add(findItem(brk.pid, brk.id));
  const nx = upcoming()[0]; if (nx) add(pendingItem(nx));
  return hot;
}
function pump() {
  clearTimeout(pumpT); pumpT = null;
  const open = [...media.values()].filter(e => !e.done);
  if (!open.length) return;
  const now = Date.now();
  if (now - lastPoll >= PACE_MS) {
    // "hot" = on screen or next up AND still downloading (once ready, only the title is pending: no rush)
    const hotSet = hotUrls(), isHot = e => hotSet.has(e.url) && e.status !== 'ready';
    const due = open.filter(e => !e.inflight && now >= e.next);
    const hot = due.filter(isHot);
    // the rest: reels never asked about first (that starts their download), then whoever is most overdue
    const rest = due.filter(e => !isHot(e)).sort((a, b) => ((b.status === 'unknown') - (a.status === 'unknown')) || (a.next - b.next));
    // alternate, so the hot reels (checked every HOT_MS) can never starve the rest of the queue
    const pick = (lastHot && rest.length) || !hot.length ? rest[0] : hot[0];
    if (pick) { lastPoll = now; lastHot = isHot(pick); pollMedia(pick, lastHot, hotSet.has(pick.url)); }
  }
  pumpT = setTimeout(pump, Math.max(50, PACE_MS - (Date.now() - lastPoll)));
}
async function pollMedia(e, hot, onScreen) {
  e.inflight = true;
  let r = null; try { r = await prepareMedia(e.url); } catch {}
  e.inflight = false;
  if (!r) {                              // refused / unreachable: back off, never give up on the title for good
    // (the reel on screen / next up keeps retrying at a steady pace; the rest of the queue backs off further each time)
    e.fails++; e.next = Date.now() + (hot ? 1500 : Math.min(30000, COOL_MS * e.fails));
    if (e.fails >= 8 && e.status !== 'ready') { e.status = 'error'; e.error = 'Media service unreachable'; e.done = true; }
  } else {
    e.fails = 0; e.status = r.status; e.src = r.src || e.src; e.error = r.error;
    if (r.meta) { e.meta = r.meta; applyMeta(e.it, r.meta); }
    if (r.status === 'error') e.done = true;
    // ready: done once the title is in (or a few tries later, for files cached before titles existed)
    if (r.status === 'ready' && (e.meta || ++e.readyTries >= 6)) e.done = true;
    // on screen / next but only missing its title: a bit sooner than the rest, so the TV can show it
    e.next = Date.now() + (hot ? HOT_MS : onScreen && !e.meta ? 2000 : COOL_MS);
  }
  for (const f of [...e.subs]) f(e);
  pump();
}
// Resolves when the reel is ready (or failed), or with null if playback moved on (token changed)
function mediaReady(it, token, timeoutMs) {
  const e = trackMedia(it);
  if (e.status === 'ready' || e.status === 'error') return Promise.resolve(e);
  e.next = Math.min(e.next, Date.now()); pump();   // it's on screen now: ask right away
  return new Promise(resolve => {
    const finish = v => { off(); clearInterval(iv); clearTimeout(to); resolve(v); };
    const check = () => { if (token !== playToken) finish(null); else if (e.status === 'ready' || e.status === 'error') finish(e); };
    const off = onMedia(e, check), iv = setInterval(check, 300);
    const to = setTimeout(() => finish({ status: 'error', error: 'Download is taking too long' }), timeoutMs);
  });
}
/* ---------- Titles: what the reel is called and who posted it ---------- */
// The media service reads them while downloading; TikTok (played as an embed) has them in its oEmbed info.
function cleanTitle(t) {
  t = String(t || '').replace(/https?:\/\/\S+/g, '').split('\n').find(l => l.trim()) || '';
  t = t.replace(/(\s*[#@][\w.]+)+\s*$/, '').replace(/\s+/g, ' ').trim();
  return t.length > 90 ? t.slice(0, 87).trimEnd() + '…' : t;
}
function applyMeta(it, meta) {
  if (!meta) return;
  const title = meta.title || null, by = meta.by || null;
  if ((title && title !== it.title) || (by && by !== it.by)) {
    if (title) it.title = title;
    if (by) it.by = by;
    broadcast(); // phones get the title, the TV shows it, the room is saved
  }
}
const fetching = new Set();           // TikTok oEmbed lookups in flight
function prefetchMedia(it) {
  if (!it) return;
  if (it.platform === 'tiktok') { if (!fetching.has(it.id)) fetchTikTokMeta(it); return; }
  if (canDirect(it)) trackMedia(it);   // the scheduler starts the download and collects title / ready
}
async function fetchTikTokMeta(it) {
  if (it.title) return;
  fetching.add(it.id);
  try {
    const j = await (await fetch('https://www.tiktok.com/oembed?url=' + encodeURIComponent(it.url))).json();
    const id = j.embed_product_id || (String(j.html || '').match(/data-video-id="(\d+)"/) || [])[1];
    if (id && !it.vid) it.vid = String(id);
    applyMeta(it, { title: cleanTitle(j.title), by: j.author_unique_id ? '@' + j.author_unique_id : j.author_name });
  } catch {} finally { fetching.delete(it.id); }
}

async function playDirect(it, token) {
  const box = h('div', { class: 'loading' }, h('div', null, h('div', { class: 'spin' }), h('p', null, 'Getting the ' + PNAME[it.platform] + ' reel ready…')));
  $('#frame').append(box);
  const res = await mediaReady(it, token, 60000);
  if (!res || token !== playToken) return;
  box.remove();
  if (res.status !== 'ready') return directFallback(it, token, res.error);

  const v = h('video', { class: 'reelvid', src: res.src, playsinline: '', preload: 'auto' });
  $('#frame').append(v);
  v.addEventListener('loadedmetadata', () => { if (v.videoWidth > v.videoHeight) $('#frame').classList.add('wide'); });
  v.addEventListener('ended', () => { if (token === playToken) advance('ended'); });
  v.addEventListener('error', () => { if (token === playToken) { v.remove(); directFallback(it, token, 'The video file didn’t play'); } });
  v.addEventListener('timeupdate', () => {
    if (token !== playToken || !v.duration) return;
    setBars(v.currentTime / v.duration);
  });
  v.addEventListener('pause', () => { if (token === playToken && !v.ended) pauseLbl('Resume'); });
  v.addEventListener('play', () => { if (token === playToken) pauseLbl('Pause'); });
  try { await v.play(); }
  catch {
    // The browser blocks sound until someone interacts with the page: play muted, click for sound
    if (token !== playToken) return;
    v.muted = true;
    try { await v.play(); } catch {}
    hint('The browser blocked sound. Click the video (or press Enter) to unmute.');
    v.addEventListener('click', () => unmuteVideo(v), { once: true });
  }
}
function unmuteVideo(v) { v.muted = false; v.play().catch(() => {}); hint(null); }
function directFallback(it, token, why) {
  if (token !== playToken) return;
  toast('Couldn’t download this reel' + (why ? ': ' + why : '') + '. Using the ' + PNAME[it.platform] + ' player.');
  if (it.platform === 'instagram') return playInstagram(it, token);
  if (it.platform === 'pinterest') return playPinterest(it, token);
  if (it.platform === 'youtube') return playYouTube(it, token);
  return playFacebook(it, token);
}
function playPinterest(it, token) {
  if (!it.vid) return outCard(it, token, 'This Pinterest video can’t play here. Scan to open it on your phones.', 20);
  iframe('https://assets.pinterest.com/ext/embed.html?id=' + it.vid);
  hint('Click the video to play · next in ' + S.settings.igSecs + 's');
  setTimeout(() => { if (token === playToken) hint(null); }, 7000);
  startTimer(S.settings.igSecs, token);
}
function playFacebook(it, token) {
  iframe('https://www.facebook.com/plugins/video.php?href=' + encodeURIComponent(it.url) + '&show_text=false&autoplay=true&width=560');
  hint('Click the video to play · next in ' + S.settings.igSecs + 's');
  setTimeout(() => { if (token === playToken) hint(null); }, 7000);
  startTimer(S.settings.igSecs, token);
}

let ytP = null;
function loadYT() {
  if (ytP) return ytP;
  ytP = new Promise(res => {
    if (window.YT && window.YT.Player) return res(window.YT);
    window.onYouTubeIframeAPIReady = () => res(window.YT);
    const s = h('script', { src: 'https://www.youtube.com/iframe_api' });
    s.onerror = () => res(null);
    document.head.append(s);
    setTimeout(() => res(window.YT && window.YT.Player ? window.YT : null), 12000);
  });
  return ytP;
}
async function playYouTube(it, token) {
  const YT = await loadYT();
  if (token !== playToken) return;
  if (!YT) return outCard(it, token, 'YouTube didn’t load.', 20);
  const host = h('div'); $('#frame').append(host);
  let started = false;
  const p = new YT.Player(host, {
    videoId: it.vid, width: '100%', height: '100%',
    playerVars: { autoplay: 1, playsinline: 1, rel: 0, modestbranding: 1, controls: 1 },
    events: {
      onReady: e => {
        if (token !== playToken) return;
        e.target.playVideo();
        setTimeout(() => {
          if (token !== playToken || started) return;
          e.target.mute(); e.target.playVideo();
          hint('The browser blocked sound. Click the video to unmute.');
        }, 2500);
      },
      onStateChange: e => {
        if (token !== playToken) return;
        if (e.data === 1) { started = true; if (!e.target.isMuted()) hint(null); }
        if (e.data === 0) advance('ended');
      },
      onError: () => { if (token === playToken) outCard(it, token, 'The owner doesn’t allow this video to play outside YouTube.', 20); }
    }
  });
  void p;
}

async function resolveTikTok(it) {
  if (it.vid) return it.vid;
  try {
    const r = await fetch('https://www.tiktok.com/oembed?url=' + encodeURIComponent(it.url));
    const j = await r.json();
    const id = j.embed_product_id || (String(j.html || '').match(/data-video-id="(\d+)"/) || [])[1];
    if (id) { it.vid = String(id); saveHost(); return it.vid; }
  } catch {}
  return null;
}
async function playTikTok(it, token) {
  const vid = await resolveTikTok(it);
  if (token !== playToken) return;
  if (!vid) return outCard(it, token, 'Short TikTok links can’t be opened here. Use “Copy link” in a browser, or open it on your phones.', 20);
  iframe(`https://www.tiktok.com/player/v1/${vid}?autoplay=1&loop=0&rel=0&music_info=1&description=1&controls=1&progress_bar=1&play_button=1&volume_control=1&fullscreen_button=0&timestamp=1&native_context_menu=0&closed_caption=0`);
  startTimer(180, token); // safety net if the player never reports the end
  $('#tbar').style.opacity = '.25';
  const onMsg = ev => {
    if (token !== playToken) return window.removeEventListener('message', onMsg);
    if (!/tiktok\.com$/.test(new URL(ev.origin).hostname)) return;
    let d = ev.data; if (typeof d === 'string') try { d = JSON.parse(d); } catch { return; }
    if (!d || !d['x-tiktok-player']) return;
    if (d.type === 'onStateChange' && d.value === 0) { window.removeEventListener('message', onMsg); advance('ended'); }
    if (d.type === 'onCurrentTime' && d.value && d.value.duration > 1 && d.value.currentTime >= d.value.duration - 0.35) { window.removeEventListener('message', onMsg); advance('ended'); }
  };
  window.addEventListener('message', onMsg);
}

function playInstagram(it, token) {
  const secs = S.settings.igSecs;
  if (S.settings.igWin && !TV && !MEDIA) {
    let ok = false;
    try {
      if (igWin && !igWin.closed) { igWin.location.href = it.url; ok = true; }
      else { igWin = window.open(it.url, 'hyst_instagram'); ok = !!igWin; }
    } catch { ok = false; }
    if (!ok) {
      const b = h('button', { class: 'primary', onclick: () => { igWin = window.open(it.url, 'hyst_instagram'); if (igWin) { card.remove(); startTimer(secs, token); } } }, 'Open the Instagram window');
      const card = h('div', { class: 'card out', style: 'position:absolute;inset:auto;z-index:3' }, h('h2', null, 'Allow the Instagram window'), h('p', null, 'The browser blocked the pop-up. Click below once (and allow pop-ups for this site).'), b);
      $('#frame').classList.add('wide'); $('#frame').append(h('div', { style: 'display:grid;place-items:center' }, card));
      return;
    }
    $('#frame').classList.add('wide');
    $('#frame').append(h('div', { style: 'display:grid;place-items:center;text-align:center;padding:40px' },
      h('div', null, h('h2', { style: 'font-size:clamp(24px,3vw,40px)' }, 'Playing in the Instagram window'), h('p', { class: 'mute' }, 'Move that window to the TV and keep it full screen. Next one in ' + secs + ' seconds.'))));
    startTimer(secs, token);
    return;
  }
  const f = iframe(`https://www.instagram.com/${it.kind || 'reel'}/${it.vid}/embed/`);
  if (window.HystTV) {
    // The TV app taps the reel for us, since Instagram's player won't autoplay.
    hint('Starting the reel…');
    f.addEventListener('load', () => setTimeout(() => {
      if (token !== playToken) return;
      const r = f.getBoundingClientRect(), d = window.devicePixelRatio || 1;
      try { window.HystTV.tap((r.left + r.width / 2) * d, (r.top + r.height * 0.42) * d); } catch {}
      hint(null);
    }, 2200));
  } else {
    hint('Click the reel to play · next in ' + secs + 's (Space pauses)');
    setTimeout(() => { if (token === playToken) hint(null); }, 7000);
  }
  startTimer(secs, token);
}

function outCard(it, token, why, secs) {
  if (token !== playToken) return;
  $('#frame').replaceChildren(); $('#frame').classList.add('wide');
  const q = h('div', { class: 'q' }); qr(q, it.url);
  $('#frame').append(h('div', { style: 'display:grid;place-items:center' },
    h('div', { class: 'card out' }, h('h2', null, PNAME[it.platform] + ' link'), h('p', null, why), q, h('small', { class: 'mute', style: 'overflow-wrap:anywhere' }, it.url))));
  startTimer(secs, token);
}

// Floating reactions: at most 12 on screen. When more come in, the oldest fades out quickly to make room
// (every reaction still counts); in a huge burst, at most 4 fade at once and the rest go straight away.
const MAX_FLOATIES = 12, MAX_LEAVING = 4;
function floaty(e, name) {
  const all = document.querySelectorAll('#stage .floaty');
  const live = [], leaving = [];
  for (const el of all) (el.classList.contains('leaving') ? leaving : live).push(el);
  for (let i = 0; i <= live.length - MAX_FLOATIES; i++) {
    const old = live[i]; old.classList.add('leaving'); leaving.push(old); setTimeout(() => old.remove(), 220);
  }
  while (leaving.length > MAX_LEAVING) leaving.shift().remove();
  const f = h('div', { class: 'floaty', style: `left:${10 + Math.random() * 75}%` }, e, h('small', null, name));
  $('#stage').append(f); setTimeout(() => f.remove(), 2700);
}

function goFullscreen() {
  // The click on Host lets us go full screen (and allows sound). Not needed inside the TV app.
  if (TV || document.fullscreenElement) return;
  try { document.documentElement.requestFullscreen({ navigationUI: 'hide' }).catch(() => {}); } catch {}
}
function fullscreen() {
  const d = document;
  try { if (d.fullscreenElement) d.exitFullscreen(); else d.documentElement.requestFullscreen(); } catch {}
}

/* =====================================================================
   PHONE
   ===================================================================== */
const me = { pid: store.get('pid') || uid(), name: store.get('name') || '', code: null };
store.set('pid', me.pid);
let sharedFlow = false;   // a reel came in through the Share button (the Android app returns to Instagram after)
let pasteFlow = null;     // id of a reel just added by pasting: show the full-screen "Sent!" for it too
let cpeer = null, conn = null, outbox = store.get('outbox', []), lastState = null, retry = 0, retryT = null;

function startPhone(code, sharedText) {
  if (me.code && me.code !== code) { try { conn && conn.close(); } catch {} lastState = null; }
  me.code = code; store.set('room', { code, at: Date.now() });
  history.replaceState(null, '', BASE + '?join=' + code);
  show('#phone'); $('#pRoom').textContent = 'Room ' + code;
  if (sharedText) { sharedFlow = queueAdd(sharedText); if (sharedFlow) lastSharedId = outbox[outbox.length - 1].id; }
  if (!me.name) { $('#nameForm').classList.remove('hidden'); $('#nameIn').focus(); }
  else { $('#pMain').classList.remove('hidden'); renderPhone(); if (sharedFlow) sendOverlay('wait'); }
  connectPhone();
}
// Connection messages. Brief reconnects (switching apps, a network blip) usually finish in well under a
// second, so "connecting"-type messages only appear if they're still true after a moment.
let pStatusT = null;
function pStatus(t, soon) {
  clearTimeout(pStatusT);
  if (soon) { pStatusT = setTimeout(() => { $('#pStatus').textContent = t; }, 1500); return; }
  $('#pStatus').textContent = t || '';
}

function connectPhone() {
  if (typeof Peer === 'undefined') return pStatus('Could not load the connection library. Check your internet.');
  if (!cpeer || cpeer.destroyed) {
    cpeer = new Peer(PEER_OPTS);
    cpeer.on('open', () => dial());
    cpeer.on('disconnected', () => { try { cpeer.reconnect(); } catch {} });
    cpeer.on('error', err => {
      if (err.type === 'peer-unavailable') { pStatus('Can’t find room ' + me.code + '. Is the TV screen open? Retrying…'); later(); }
      else if (['network', 'server-error', 'socket-error', 'socket-closed'].includes(err.type)) { pStatus('Connection trouble, retrying…', true); later(); }
    });
  } else if (cpeer.open) dial();
}
// Back from another app/tab (or the network came back): mobile browsers freeze background tabs and the
// connection often dies without notice, so check it right away instead of waiting for a retry timer.
function wakePhone() {
  if (document.visibilityState !== 'visible' || !me.code || !cpeer || cpeer.destroyed) return;
  retry = 0;
  if (cpeer.check) cpeer.check();                                  // relay: reconnect now / verify it's alive
  else if (cpeer.disconnected) { try { cpeer.reconnect(); } catch {} }
  if (cpeer.open && (!conn || !conn.open)) dial();
  // safety net: still not back in the room a few seconds later? start the connection over (what a refresh does)
  clearTimeout(wakeT);
  wakeT = setTimeout(() => { if (document.visibilityState === 'visible' && me.code && me.name && !(conn && conn.open)) freshConnection(); }, 8000);
}
let wakeT = null, lastInRoom = Date.now();
function freshConnection() {
  const old = conn; conn = null; try { old && old.close(); } catch {}
  try { cpeer && cpeer.destroy(); } catch {}
  cpeer = null; retry = 0; lastInRoom = Date.now();
  connectPhone();
}
// ...and while the page is open: disconnected for 20 s (and not in the background)? start over too
setInterval(() => {
  if (document.visibilityState !== 'visible' || !me.code || !me.name) return;
  if (conn && conn.open) lastInRoom = Date.now();
  else if (Date.now() - lastInRoom > 20000) freshConnection();
}, 5000);
for (const ev of ['visibilitychange', 'resume']) document.addEventListener(ev, wakePhone);
for (const ev of ['pageshow', 'online', 'focus']) window.addEventListener(ev, wakePhone);
function later() { clearTimeout(retryT); retry = Math.min(retry + 1, 6); retryT = setTimeout(connectPhone, 1500 * retry); }
function dial() {
  if (!me.name) return;
  const old = conn; conn = null; try { old && old.close(); } catch {}
  if (!$('#pStatus').textContent) pStatus('Connecting to room ' + me.code + '…', true);
  // each handler only acts for its own connection: an old one closing late must not trigger another redial
  const c = conn = cpeer.connect(PREFIX + me.code, { reliable: true });
  c.on('open', () => {
    if (c !== conn) return;
    retry = 0; pStatus(''); lastInRoom = Date.now();
    c.send({ t: 'hello', pid: me.pid, name: me.name });
    for (const o of outbox) c.send({ t: 'add', id: o.id, url: o.url });
  });
  c.on('data', d => { if (c === conn) onPhoneMsg(d); });
  c.on('close', () => { if (c !== conn) return; pStatus('Lost the TV, reconnecting…', true); later(); });
  c.on('error', () => { if (c === conn) later(); });
}
function onPhoneMsg(d) {
  if (!d || typeof d !== 'object') return;
  if (d.t === 'state') {
    lastState = d; d._rx = Date.now();
    const known = new Set(d.mine.map(i => i.id));
    const before = outbox.length;
    outbox = outbox.filter(o => !known.has(o.id));
    if (outbox.length < before) {
      if (pasteFlow && known.has(pasteFlow)) { lastSharedId = pasteFlow; pasteFlow = null; sendOverlay('done', d, null, 2600); }
      else if (!sharedFlow) toast('Added to the queue ✓');
      if (sharedFlow && !outbox.length) {
        sharedFlow = false; sendOverlay('done', d);
        try { window.HystApp && window.HystApp.shareDone(); } catch {}
      }
    }
    store.set('outbox', outbox); renderPhone();
  } else if (d.t === 'toast') {
    if (d.dupId) { outbox = outbox.filter(o => o.id !== d.dupId); store.set('outbox', outbox); renderPhone(); }
    if (sharedFlow || pasteFlow) { sharedFlow = false; pasteFlow = null; sendOverlay('fail', null, d.msg); } else toast(d.msg);
  }
}
function psend(m) { if (conn && conn.open) { conn.send(m); return true; } toast('Not connected yet'); return false; }

function queueAdd(text, show) {
  const L = parseLink(text);
  if (!L) { toast('No link found in that'); return false; }
  const o = { id: uid(), url: L.url, platform: L.platform };
  outbox.push(o); store.set('outbox', outbox);
  if (show) { pasteFlow = o.id; sendOverlay('wait'); }
  if (conn && conn.open) conn.send({ t: 'add', id: o.id, url: o.url });
  renderPhone(); return true;
}

let overlayT = null, overlayWait = null, lastSharedId = null;
function hideOverlay() {
  const o = $('#sendOverlay'); if (o.classList.contains('hidden')) return;
  clearTimeout(overlayT); clearTimeout(overlayWait);
  o.classList.add('closing');
  overlayT = setTimeout(() => { o.classList.add('hidden'); o.classList.remove('closing'); }, 260);
}
function sendOverlay(kind, st, msg, stayMs = 2800) {
  const o = $('#sendOverlay');
  clearTimeout(overlayT); clearTimeout(overlayWait);
  o.classList.remove('hidden', 'wait', 'done', 'err', 'closing'); $('#sendOk').classList.add('hidden');
  o.classList.add(kind === 'wait' ? 'wait' : kind === 'done' ? 'done' : 'err');
  if (kind === 'wait') {
    $('#sendTick').textContent = '➤';
    $('#sendBig').textContent = 'Sending to the TV…'; $('#sendSmall').textContent = 'Room ' + me.code;
    overlayWait = setTimeout(() => {
      $('#sendBig').textContent = 'Can’t reach the TV';
      $('#sendSmall').textContent = 'Is room ' + me.code + ' still open on the TV? Your reel will be sent as soon as it’s back.';
      $('#sendOk').classList.remove('hidden');
    }, 9000);
  } else if (kind === 'done') {
    $('#sendTick').textContent = '✓'; $('#sendBig').textContent = 'Sent!';
    const it = st && st.mine.find(i => i.id === lastSharedId);
    $('#sendSmall').textContent = it && it.status === 'playing' ? 'It’s on the TV right now'
      : st && st.pos === 1 ? 'In the queue · you’re up next'
      : st && st.pos ? 'In the queue · you’re #' + st.pos + ' in line' : 'In the queue';
    overlayT = setTimeout(hideOverlay, stayMs);
  } else {
    $('#sendTick').textContent = '!'; $('#sendBig').textContent = 'Not added'; $('#sendSmall').textContent = msg || '';
    $('#sendOk').classList.remove('hidden');
  }
}

let phoneTick = null;
function renderPhone() {
  const st = lastState;
  clearTimeout(phoneTick);
  $('#reacts').classList.toggle('hidden', !!st && st.reactions === false);
  if (st && st.brk) {
    const left = st.brk.left == null ? null : Math.max(0, Math.ceil(st.brk.left - (Date.now() - st._rx) / 1000));
    $('#pNowLbl').textContent = 'Break · talk about that one';
    $('#pNowFrom').textContent = (st.brk.mine ? 'Your reel is next' : st.brk.from ? 'Next up: from ' + st.brk.from : 'Nothing queued yet') + (left != null ? ' in ' + left + 's' : '');
    if (left) phoneTick = setTimeout(renderPhone, 1000);
  } else if (st && st.now) {
    $('#pNowLbl').textContent = 'On the TV now';
    $('#pNowFrom').textContent = st.now.mine ? 'Your reel! (' + PNAME[st.now.platform] + ')' : 'from ' + st.now.from;
  } else { $('#pNowLbl').textContent = 'On the TV'; $('#pNowFrom').textContent = st ? 'Nothing playing. Add a reel!' : 'Waiting…'; }
  $('#pPos').textContent = st && st.pos ? (st.pos === 1 ? 'Your reel is up next' : 'Your next reel: #' + st.pos + ' in line') : '';
  // Rewind: always shown next to Skip, greyed out/disabled unless the sender of the last-played
  // reel can use it right now (during its break, or while the screen is idle with nothing queued)
  $('#pRewind').disabled = !(st && st.rewind && st.rewind.left > 0);
  // All tapes: everyone's reels (your own still-sending ones first); older TVs only send your own
  const myPi = st && st.players ? st.players.findIndex(p => p.me) : 0;
  const items = [...outbox.map(o => ({ ...o, status: 'sending', mine: true, pi: myPi })),
    ...(st ? st.all || st.mine.map(i => ({ ...i, mine: true, pi: myPi })) : [])];
  setList($('#pMine'), JSON.stringify(items.map(i => [i.id, i.status, i.title, i.from, i.pi, i.mine])), () => items.map(it => {
    const label = { queued: 'waiting', playing: 'on TV', played: 'shown', sending: 'sending…' }[it.status];
    return h('li', { class: 'mytape' + (it.mine ? ' mine' : ''), style: '--c:' + STRIPES[Math.max(0, it.pi || 0) % STRIPES.length] },
      h('a', { href: it.url, target: '_blank', rel: 'noopener' }, h('span', { class: 't' }, it.title || PNAME[it.platform] + ' reel'),
        h('small', null, (it.mine ? 'You' : it.from) + ' · ' + PNAME[it.platform])),
      h('span', { class: 'end' }, h('span', { class: 'tag ' + it.status }, label),
        it.mine && it.status === 'queued' ? h('button', { type: 'button', class: 'key small x', 'aria-label': 'Remove', title: 'Remove', onclick: () => psend({ t: 'remove', id: it.id }) }, '✕') : null,
        it.status === 'sending' ? h('button', { type: 'button', class: 'key small', onclick: () => { outbox = outbox.filter(o => o.id !== it.id); store.set('outbox', outbox); renderPhone(); } }, 'Cancel') : null));
  }));
  $('#pMineEmpty').classList.toggle('hidden', items.length > 0);
  // collapsed summary: how many, and what's happening with them
  const n = k => items.filter(i => i.status === k).length;
  $('#tapesSum').textContent = [items.length || 'none', n('sending') && n('sending') + ' sending', n('queued') && n('queued') + ' waiting', n('playing') && 'on TV'].filter(Boolean).join(' · ');
  const players = st ? st.players : [];
  setList($('#pPlayers'), JSON.stringify(players), () => players.map((p, i) => h('li', { class: 'spine' + (p.online ? '' : ' off'), style: '--c:' + STRIPES[i % STRIPES.length] },
    h('i'), h('span', { class: 'lbl' }, p.name + (p.me ? ' (you)' : '')), h('span', { class: 'meta' }, (p.online ? '' : 'Offline · ') + p.queued + ' waiting'))));
}

/* PWA install (gives the Share-menu entry on Android) */
window.addEventListener('appinstalled', () => toast('Installed. Look for it in the Share menu.'));
if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js').catch(() => {});

/* =====================================================================
   Wiring
   ===================================================================== */
{
  // home
  const saved = store.get('host');
  if (saved && saved.code && Date.now() - saved.created < 12 * 3600e3) {
    // Resume the last room: the code sits on its own little display so it reads as a code
    const b = $('#btnResume'); b.classList.remove('hidden');
    b.replaceChildren(h('span', { class: 'glyph' }, '⏏'), 'Resume', h('span', { class: 'codechip' }, h('small', null, 'ROOM'), h('b', null, saved.code)));
    b.setAttribute('aria-label', 'Resume room ' + saved.code.split('').join(' '));
    $('#btnHost').replaceChildren(h('span', { class: 'glyph' }, '▶'), 'New room');
    b.addEventListener('click', () => { goFullscreen(); startHost(saved); });
  }
  $('#btnHost').addEventListener('click', () => { goFullscreen(); startHost(null); });
  // keep the code box honest: letters only, max 4. maxlength alone is bypassed by paste, some
  // Android keyboards, and programmatic values — and anything else would just be stripped at submit.
  $('#joinCode').addEventListener('input', e => {
    const el = e.target;
    const v = el.value.toUpperCase().replace(/[^A-Z]/g, '').slice(0, 4);
    if (v !== el.value) el.value = v;
  });
  $('#joinForm').addEventListener('submit', e => {
    e.preventDefault();
    const c = $('#joinCode').value.trim().toUpperCase().replace(/[^A-Z]/g, '');
    if (c.length !== 4) return toast('The code has 4 letters');
    startPhone(c, pendingShare);
    pendingShare = null;
  });

  // host controls
  $('#btnNext').addEventListener('click', () => advance('host'));
  $('#btnPause').addEventListener('click', togglePause);
  $('#btnFull').addEventListener('click', fullscreen);
  $('#btnSettings').addEventListener('click', () => toggleSettings());
  // mouse clicks on the deck keys don't leave focus behind (keyboard/remote presses keep it, e.detail is 0 for those)
  $('#deck').addEventListener('click', e => { const b = e.target.closest('button'); if (b && e.detail > 0) b.blur(); });
  for (const ev of ['mousemove', 'pointerdown', 'touchstart', 'wheel']) document.addEventListener(ev, () => { if (S && !$('#host').classList.contains('hidden')) pokeDeck(); }, { passive: true });
  $('#igSecs').addEventListener('change', e => { S.settings.igSecs = +e.target.value; saveHost(); });
  $('#igWin').addEventListener('change', e => { S.settings.igWin = e.target.checked; saveHost(); if (e.target.checked) toast('Sign in to Instagram in this browser first'); });
  $('#gapSlide').addEventListener('click', e => {
    const b = e.target.closest('button[data-v]'); if (!b) return;
    $('#gapSecs').value = b.dataset.v; $('#gapSecs').dispatchEvent(new Event('change'));
  });
  $('#gapSecs').addEventListener('change', syncGap);
  $('#gapSecs').addEventListener('change', e => {
    S.settings.gapSecs = Number(e.target.value); saveHost();
    if (brk && S.settings.gapSecs === 0) endBreak();
    else if (brk) { brk.total = S.settings.gapSecs; brk.left = Math.max(0, S.settings.gapSecs); brk.paused = false; renderBreakTick(); broadcast(); }
  });
  $('#hostKey').addEventListener('change', e => {
    const k = e.target.value.trim(); store.set('hostKey', k); mediaKeyOk = true; media.clear();
    toast(k ? 'Host key saved' : 'Host key removed');
    if (k && S) for (const pid of S.order) for (const it of S.players[pid].items) if (it.status === 'queued') prefetchMedia(it);
  });
  $('#anySkip').addEventListener('change', e => { S.settings.anySkip = e.target.checked; saveHost(); });
  $('#reactOn').addEventListener('change', e => { S.settings.reactions = e.target.checked; broadcast(); toast(e.target.checked ? 'Reactions on' : 'Reactions off'); });
  $('#btnEnd').addEventListener('click', () => {
    clearTimeout(saveT); clearTimeout(flushT); S = null;   // nothing pending may save the room again
    store.del('host'); try { peer && peer.destroy(); } catch {} location.href = BASE;
  });
  document.addEventListener('keydown', e => {
    if ($('#host').classList.contains('hidden')) return;
    const wasHidden = $('#host').classList.contains('deck-off');
    pokeDeck();
    if (e.key === 'Escape' && settingsOpen()) { e.preventDefault(); toggleSettings(false); return; }
    if (TV && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
      // TV remote: up/down walks through the deck keys and (when open) the settings
      e.preventDefault();
      if (wasHidden && !document.activeElement.closest?.('#deck,#settings')) { $('#btnNext').focus(); return; } // first press just shows the deck
      const f = [...document.querySelectorAll('#deck .key, #settings button, #settings input:not([tabindex="-1"]), #settings select:not([tabindex="-1"])')]
        .filter(el => el.offsetParent !== null || el.type === 'checkbox' && el.closest('label').offsetParent !== null);
      let i = f.indexOf(document.activeElement);
      i = e.key === 'ArrowDown' ? Math.min(f.length - 1, i + 1) : Math.max(0, i - 1);
      if (f[i]) { f[i].focus(); f[i].scrollIntoView({ block: 'nearest' }); }
      return;
    }
    if (TV && e.key === 'Enter' && e.target.type === 'checkbox') { e.preventDefault(); e.target.click(); return; }
    if (e.key === 'Enter' && (e.target === document.body || !e.target.closest('#deck,#settings'))) { e.preventDefault(); togglePause(); return; }
    if (e.target.closest('input,select,textarea')) return;
    if (e.key === 'ArrowRight' || e.key === 'n' || e.key === 'N' || e.key === 'MediaTrackNext') { e.preventDefault(); advance('key'); }
    else if (e.key === ' ' || e.key === 'MediaPlayPause') { e.preventDefault(); togglePause(); }
    else if (e.key === 'f' || e.key === 'F') fullscreen();
  });

  // phone
  $('#nameForm').addEventListener('submit', e => {
    e.preventDefault();
    const n = $('#nameIn').value.trim().slice(0, 20); if (!n) return;
    me.name = n; store.set('name', n);
    $('#nameForm').classList.add('hidden'); $('#pMain').classList.remove('hidden'); renderPhone();
    if (sharedFlow) sendOverlay('wait');
    if (conn && conn.open) conn.send({ t: 'hello', pid: me.pid, name: me.name }); else connectPhone();
  });
  $('#rename').addEventListener('click', e => { e.preventDefault(); $('#nameIn').value = me.name; $('#pMain').classList.add('hidden'); $('#nameForm').classList.remove('hidden'); });
  $('#addForm').addEventListener('submit', e => { e.preventDefault(); if (queueAdd($('#linkIn').value, true)) { $('#linkIn').value = ''; $('#linkIn').blur(); } });
  $('#btnPaste').addEventListener('click', async () => {
    try { const t = APP ? window.HystApp.clipboard() : await navigator.clipboard.readText(); if (!queueAdd(t, true)) $('#linkIn').focus(); }
    catch { $('#linkIn').focus(); toast('Long-press the box and tap Paste'); }
  });
  $('#sendOk').addEventListener('click', hideOverlay);
  // tap anywhere to dismiss the "Sent!" screen early
  $('#sendOverlay').addEventListener('click', e => { if ($('#sendOverlay').classList.contains('done')) hideOverlay(); });
  $('#reacts').addEventListener('click', e => { const b = e.target.closest('button[data-e]'); if (b) psend({ t: 'react', e: b.dataset.e }); });
  $('#pSkip').addEventListener('click', () => psend({ t: 'skip' }));
  $('#pRewind').addEventListener('click', () => psend({ t: 'rewind' }));
  // "All tapes" stays the way you left it (closed by default)
  $('#tapesBox').open = store.get('tapesOpen', false);
  $('#tapesBox').addEventListener('toggle', () => store.set('tapesOpen', $('#tapesBox').open));

  // native app hooks
  window.__hystKey = k => { if (!S) return; pokeDeck(); if (k === 'next') { if (Date.now() - lastAdvance > 600) advance('remote'); } else if (k === 'pause') togglePause(); };
  window.__hystScanned = text => {
    const t = String(text || '');
    const m = t.match(/[?&]join=([A-Za-z]{4})/) || t.trim().match(/^([A-Za-z]{4})$/);
    if (m) { startPhone(m[1].toUpperCase(), pendingShare); pendingShare = null; }
    else toast('That QR code isn’t a HaveYouSeenThis room');
  };
  $('#btnScan').addEventListener('click', () => { try { window.HystApp.scan(); } catch { toast('Scanner unavailable'); } });
  $('#btnSite').addEventListener('click', () => { try { window.HystTV.openSettings(); } catch {} });
  $('#appSettings').addEventListener('click', e => { e.preventDefault(); try { window.HystApp.openSettings(); } catch {} });
  $('#leave').addEventListener('click', e => { e.preventDefault(); store.del('room'); location.href = BASE; });
  if (TV) {
    document.body.classList.add('tv');
    for (const id of ['#btnFull', '#igWinRow']) $(id).classList.add('hidden');
    $('#btnSite').classList.toggle('hidden', !window.HystTV);
    $('#keys').textContent = 'Remote: ▶ next · OK pause / hold break · ▲▼ controls · OK on ⚙ closes this';
  }
  if (APP) {
    $('#hostCard').classList.add('hidden'); $('#btnScan').classList.remove('hidden'); $('.scan-tip').classList.add('hidden'); $('#appSetWrap').classList.remove('hidden');
    $('#shareCard').classList.remove('hidden'); $('#addbox').classList.add('hidden');
  } else if (matchMedia('(display-mode: standalone)').matches) {
    // installed from the browser: it's in the Share menu now
    $('#shareCard').classList.remove('hidden'); $('#addbox').classList.add('hidden');
  }

  // routing
  var pendingShare = null;
  const shared = [params.get('url'), params.get('text'), params.get('title')].filter(Boolean).join(' ');
  const join = (params.get('join') || '').toUpperCase().replace(/[^A-Z]/g, '');
  const lastRoom = store.get('room');
  const recentRoom = lastRoom && Date.now() - lastRoom.at < 12 * 3600e3;
  if (TV) startHost(saved && saved.code && Date.now() - saved.created < 12 * 3600e3 ? saved : null);
  else if (join.length === 4) startPhone(join, shared || null);
  else if (shared) {
    if (recentRoom) startPhone(lastRoom.code, shared);
    else {
      pendingShare = shared; show('#home');
      if (APP) { toast('Scan the QR code on the TV to send this reel'); setTimeout(() => { try { window.HystApp.scan(); } catch {} }, 400); }
      else { toast('Enter the room code from the TV to send this reel'); $('#joinCode').focus(); }
    }
  } else if (APP && recentRoom) startPhone(lastRoom.code, null);
  else show('#home');
}

// exposed for tests
window.__hyst = { parseLink, pickNextFor: st => { S = st; return pickNext(); } };
})();
