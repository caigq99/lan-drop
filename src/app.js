// 阶段 4：界面逻辑
import { Room, deviceName } from './room.js';
import { formatBytes, normalizeCode } from './protocol.js';

const $ = s => document.querySelector(s);
const params = new URLSearchParams(location.search);

// 可选自定义信令服务器：?ps=host:port[&secure=0]，默认用 PeerJS 公共信令
function peerOptions() {
  const o = { debug: 0, config: { iceServers: [{ urls: 'stun:stun.l.google.com:19302' }, { urls: 'stun:stun.cloudflare.com:3478' }] } };
  const ps = params.get('ps');
  if (ps) {
    const [host, port] = ps.split(':');
    Object.assign(o, { host, port: Number(port) || 443, path: params.get('path') || '/', secure: params.get('secure') !== '0' });
  }
  if (params.get('lan') === '1') o.config.iceServers = []; // 纯局域网模式：只用 host 候选
  return o;
}

const me = deviceName(navigator.userAgent);
const nick = localStorage.getItem('landrop:nick') || `${me.name} ${Math.random().toString(36).slice(2, 5)}`;
localStorage.setItem('landrop:nick', nick);
$('#me').textContent = `${me.icon} ${nick}`;

let room = null;
const items = new Map(); // id -> li

function toast(msg) {
  const t = $('#toast'); t.textContent = msg; t.hidden = false;
  clearTimeout(toast.t); toast.t = setTimeout(() => (t.hidden = true), 2200);
}
function show(view) { for (const v of document.querySelectorAll('.view')) v.hidden = v.id !== view; }
function inviteUrl(code) { const u = new URL(location.href); u.search = ''; u.hash = ''; for (const k of ['ps', 'path', 'secure', 'lan']) if (params.get(k)) u.searchParams.set(k, params.get(k)); u.searchParams.set('r', code); return u.toString(); }

function renderQR(text) {
  const qr = qrcode(0, 'M'); qr.addData(text); qr.make();
  $('#qr').innerHTML = qr.createImgTag(4, 0);
}

function renderPeers(list) {
  const el = $('#peers');
  el.innerHTML = '';
  for (const p of list) { const d = document.createElement('div'); d.className = 'peer'; d.textContent = `${p.icon || '📟'} ${p.name}`; el.appendChild(d); }
  const st = $('#status');
  st.textContent = list.length ? `已连接 ${list.length} 台设备` : (room?.role === 'host' ? '等待其他设备加入…' : '连接已断开');
  st.classList.toggle('ok', list.length > 0);
  $('#drop').classList.toggle('disabled', !list.length);
}

function iconFor(mime = '', name = '') {
  if (mime.startsWith('image/')) return '🖼️'; if (mime.startsWith('video/')) return '🎬'; if (mime.startsWith('audio/')) return '🎵';
  if (/\.(zip|rar|7z|tar|gz)$/i.test(name)) return '🗜️'; if (/pdf/.test(mime)) return '📕'; return '📄';
}

function addItem(id, { dir, name, size, mime, text, from }) {
  $('#list .empty')?.remove();
  const li = document.createElement('li');
  li.className = 'item'; li.dataset.id = id; li.dataset.dir = dir;
  const arrow = dir === 'out' ? '↑ 发出' : `↓ 来自 ${from || '对方'}`;
  if (text != null) {
    li.innerHTML = `<div class="ico">💬</div><div><div class="name txt"></div><div class="meta">${arrow}</div></div><div class="acts"><button class="small copy">复制</button></div>`;
    li.querySelector('.txt').textContent = text;
    li.querySelector('.copy').onclick = () => copy(text);
    li.classList.add('done', 'text');
  } else {
    li.innerHTML = `<div class="ico">${iconFor(mime, name)}</div><div><div class="name"></div><div class="meta"><span class="dir">${arrow}</span> · ${formatBytes(size)} · <span class="st">等待中</span></div><div class="bar"><i></i></div></div><div class="acts"><button class="small cancel">取消</button></div>`;
    li.querySelector('.name').textContent = name;
  }
  $('#list').prepend(li);
  items.set(id, li);
  return li;
}
function setProgress(id, p, label) {
  const li = items.get(id); if (!li) return;
  li.querySelector('.bar>i').style.width = (p * 100).toFixed(1) + '%';
  li.querySelector('.st').textContent = label ?? `${(p * 100).toFixed(0)}%`;
}
function finish(id, cls, label) {
  const li = items.get(id); if (!li) return;
  li.classList.add(cls); setProgress(id, cls === 'done' ? 1 : 0, label);
  li.querySelector('.cancel')?.remove();
}

async function copy(text) {
  try { await navigator.clipboard.writeText(text); toast('已复制'); }
  catch { const t = document.createElement('textarea'); t.value = text; document.body.appendChild(t); t.select(); document.execCommand('copy'); t.remove(); toast('已复制'); }
}

function speed(start, bytes) { const s = (performance.now() - start) / 1000; return s > 0.2 ? `${formatBytes(bytes / s)}/s` : ''; }

function wireEngine({ engine, info }) {
  const from = () => info.name;
  const starts = {};
  engine.on('send-start', m => { addItem(m.id, { dir: 'out', ...m }); starts[m.id] = performance.now();
    items.get(m.id).querySelector('.cancel').onclick = () => engine.cancel(m.id); });
  engine.on('send-progress', (m, p, b) => setProgress(m.id, p, `${(p * 100).toFixed(0)}% ${speed(starts[m.id], b)}`));
  engine.on('send-done', m => finish(m.id, 'done', '已发送'));
  engine.on('send-cancel', m => finish(m.id, 'fail', '已取消'));
  engine.on('peer-cancel', ({ id }) => finish(id, 'fail', '对方已取消'));
  engine.on('recv-start', m => { addItem(m.id, { dir: 'in', from: from(), ...m }); starts[m.id] = performance.now();
    items.get(m.id).querySelector('.cancel').onclick = () => engine.cancel(m.id); });
  engine.on('recv-progress', (m, p, b) => setProgress(m.id, p, `${(p * 100).toFixed(0)}% ${speed(starts[m.id], b)}`));
  engine.on('recv-cancel', ({ id }) => finish(id, 'fail', '已取消'));
  engine.on('recv-error', (m, e) => finish(m.id, 'fail', e.message));
  engine.on('file', (m, blob) => {
    finish(m.id, 'done', '已接收');
    const li = items.get(m.id);
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a'); a.href = url; a.download = m.name;
    a.innerHTML = '<button class="small primary">保存</button>'; a.className = 'save';
    li.querySelector('.acts').appendChild(a);
    if (m.mime?.startsWith('image/')) { const img = new Image(); img.src = url; img.className = 'preview'; li.children[1].appendChild(img); }
    if (localStorage.getItem('landrop:autosave') === '1') a.click();
    toast(`收到 ${m.name}`);
  });
  engine.on('text', m => { addItem(m.id, { dir: 'in', text: m.text, from: from() }); toast('收到一条文字'); });
}

function makeRoom() {
  const r = new Room({ PeerCtor: window.Peer, peerOptions: peerOptions(), me: { name: nick, icon: me.icon } });
  r.on('connection', wireEngine);
  r.on('peers', renderPeers);
  return r;
}

async function enter(code) {
  show('room');
  $('#room-code').textContent = code;
  renderQR(inviteUrl(code));
  history.replaceState(null, '', inviteUrl(code));
  renderPeers(room.list());
}

$('#btn-host').onclick = async () => {
  $('#home-error').textContent = '';
  $('#btn-host').disabled = true;
  try { room = makeRoom(); await enter(await room.host()); }
  catch (e) { $('#home-error').textContent = '创建失败：' + (e.message || e.type); show('home'); }
  finally { $('#btn-host').disabled = false; }
};

async function doJoin(input) {
  const code = normalizeCode(input);
  $('#home-error').textContent = '';
  if (!code) { $('#home-error').textContent = '请输入 6 位房间码'; return; }
  const btn = $('#join-form button'); btn.disabled = true; btn.textContent = '连接中…';
  try { room = makeRoom(); await room.join(code); await enter(code); }
  catch (e) { room?.leave(); room = null; $('#home-error').textContent = e.message || '加入失败'; show('home'); }
  finally { btn.disabled = false; btn.textContent = '加入'; }
}
$('#join-form').onsubmit = e => { e.preventDefault(); doJoin($('#join-code').value); };

$('#btn-leave').onclick = () => { room?.leave(); room = null; items.clear(); $('#list').innerHTML = '<li class="empty">还没有传输记录</li>'; history.replaceState(null, '', location.pathname); show('home'); };
$('#room-code').onclick = () => copy(inviteUrl(room.code));

function sendFiles(files) {
  files = [...files]; if (!files.length) return;
  if (!room?.list().length) { toast('还没有设备连接'); return; }
  room.broadcastFiles(files).catch(e => toast('发送失败：' + e.message));
}
$('#file-input').onchange = e => { sendFiles(e.target.files); e.target.value = ''; };
const drop = $('#drop');
['dragenter', 'dragover'].forEach(t => drop.addEventListener(t, e => { e.preventDefault(); drop.classList.add('over'); }));
['dragleave', 'drop'].forEach(t => drop.addEventListener(t, e => { e.preventDefault(); drop.classList.remove('over'); }));
drop.addEventListener('drop', e => sendFiles(e.dataTransfer.files));
document.addEventListener('paste', e => {
  if (!room || e.target.closest('textarea,input')) return;
  const files = [...e.clipboardData.files];
  if (files.length) sendFiles(files);
  else { const t = e.clipboardData.getData('text'); if (t) sendText(t); }
});

function sendText(t) {
  if (!t.trim()) return;
  if (!room?.list().length) { toast('还没有设备连接'); return; }
  room.broadcastText(t);
  addItem('t' + Date.now(), { dir: 'out', text: t });
}
$('#text-form').onsubmit = e => { e.preventDefault(); sendText($('#text-input').value); $('#text-input').value = ''; };
$('#text-input').onkeydown = e => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); $('#text-form').requestSubmit(); } };

window.addEventListener('beforeunload', e => { if (room?.list().length) { e.preventDefault(); } });

// 打开邀请链接自动加入
const r = params.get('r');
if (r) { $('#join-code').value = r; doJoin(r); }

if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js').catch(() => {});
window.__landrop = { get room() { return room; } }; // 供 E2E 测试使用
