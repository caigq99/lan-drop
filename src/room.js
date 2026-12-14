// 阶段 3：房间与连接管理
// 主机用房间码注册 Peer ID（landrop-XXXXXX），其他设备凭房间码直连主机。
// 信令仅用于交换 SDP，文件数据走 WebRTC DataChannel 点对点传输。
import { TransferEngine } from './transfer.js';
import { genRoomCode, normalizeCode } from './protocol.js';

export const ID_PREFIX = 'landrop-';
export const peerIdFor = code => ID_PREFIX + code;

const DEVICE_ICONS = { iPhone: '📱', iPad: '📱', Android: '📱', Mac: '💻', Windows: '🖥️', Linux: '🐧' };
export function deviceName(ua = '') {
  const os = /iPhone/.test(ua) ? 'iPhone' : /iPad/.test(ua) ? 'iPad' : /Android/.test(ua) ? 'Android'
    : /Mac OS X/.test(ua) ? 'Mac' : /Windows/.test(ua) ? 'Windows' : /Linux/.test(ua) ? 'Linux' : '设备';
  const br = /Edg\//.test(ua) ? 'Edge' : /Firefox\//.test(ua) ? 'Firefox' : /Chrome\//.test(ua) ? 'Chrome'
    : /Safari\//.test(ua) ? 'Safari' : '';
  return { name: `${os}${br ? ' · ' + br : ''}`, icon: DEVICE_ICONS[os] || '📟' };
}

export class Room {
  /**
   * @param {object} o
   * @param {Function} o.PeerCtor  PeerJS 的 Peer 类（测试中可注入假实现）
   * @param {object}  o.peerOptions
   * @param {object}  o.me {name, icon}
   */
  constructor({ PeerCtor, peerOptions = {}, me = { name: '设备', icon: '📟' }, engineOpts = {} }) {
    this.PeerCtor = PeerCtor;
    this.peerOptions = peerOptions;
    this.me = me;
    this.engineOpts = engineOpts;
    this.peers = new Map(); // connId -> {conn, engine, info}
    this.listeners = {};
    this.code = null;
    this.role = null;
  }
  on(e, f) { (this.listeners[e] ||= []).push(f); return this; }
  emit(e, ...a) { (this.listeners[e] || []).forEach(f => f(...a)); }

  /** 创建房间；若房间码被占用自动重试 */
  async host(code = genRoomCode(), tries = 5) {
    this.role = 'host';
    for (let i = 0; i < tries; i++) {
      try {
        this.peer = await this._open(peerIdFor(code));
        this.code = code;
        this.peer.on('connection', conn => this._attach(conn));
        this.peer.on('disconnected', () => this.peer.reconnect?.());
        this.emit('ready', code);
        return code;
      } catch (e) {
        if (e.type !== 'unavailable-id') throw e;
        code = genRoomCode();
      }
    }
    throw new Error('无法分配房间码');
  }

  /** 凭房间码加入 */
  async join(input) {
    const code = normalizeCode(input);
    if (!code) throw new Error('房间码格式不正确');
    this.role = 'guest';
    this.peer = await this._open(undefined);
    this.code = code;
    const conn = this.peer.connect(peerIdFor(code), { reliable: true, serialization: 'raw', metadata: this.me });
    await new Promise((res, rej) => {
      const t = setTimeout(() => rej(new Error('连接超时，请确认房间码和网络')), 15000);
      conn.on('open', () => { clearTimeout(t); res(); });
      conn.on('error', e => { clearTimeout(t); rej(e); });
      this.peer.on('error', e => { if (e.type === 'peer-unavailable') { clearTimeout(t); rej(new Error('房间不存在或已关闭')); } });
    });
    this._attach(conn, true);
    this.emit('ready', code);
    return code;
  }

  _open(id) {
    return new Promise((res, rej) => {
      const p = id ? new this.PeerCtor(id, this.peerOptions) : new this.PeerCtor(this.peerOptions);
      const onErr = e => { p.destroy?.(); rej(e); };
      p.once ? p.once('error', onErr) : p.on('error', onErr);
      p.on('open', () => { p.off?.('error', onErr); res(p); });
    });
  }

  _attach(conn, alreadyOpen = false) {
    const setup = () => {
      // 只需在一个方向上读取对方的设备信息：guest 通过 metadata 告知，host 通过 hello 帧告知
      const engine = new TransferEngine(this._wrap(conn), this.engineOpts);
      const entry = { conn, engine, info: conn.metadata || { name: '主机', icon: '🏠' } };
      this.peers.set(conn.connectionId, entry);
      conn.on('data', d => {
        // hello 是一个独立的轻量文本帧
        if (typeof d === 'string') {
          try { const m = JSON.parse(d); if (m.hello) { entry.info = m.hello; this.emit('peers', this.list()); } } catch {}
          return;
        }
        engine.handle(d);
      });
      conn.on('close', () => { this.peers.delete(conn.connectionId); this.emit('peers', this.list()); });
      conn.send(JSON.stringify({ hello: this.me }));
      this.emit('connection', entry);
      this.emit('peers', this.list());
    };
    if (alreadyOpen || conn.open) setup(); else conn.on('open', setup);
  }

  _wrap(conn) {
    return {
      send: buf => conn.send(buf),
      get bufferedAmount() { return conn.dataChannel?.bufferedAmount ?? conn.bufferedAmount ?? 0; },
    };
  }

  list() { return [...this.peers.entries()].map(([id, p]) => ({ id, ...p.info })); }
  engines() { return [...this.peers.values()].map(p => p.engine); }

  async broadcastFiles(files) { await Promise.all(this.engines().map(e => e.sendFiles(files))); }
  broadcastText(t) { this.engines().forEach(e => e.sendText(t)); }

  leave() {
    for (const { conn } of this.peers.values()) conn.close?.();
    this.peers.clear();
    this.peer?.destroy?.();
    this.peer = null;
    this.emit('peers', []);
  }
}
