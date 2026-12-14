// 阶段 2：传输引擎 —— 与具体通道无关（WebRTC DataChannel / 内存模拟均可）
// channel 需要实现: send(ArrayBuffer), bufferedAmount, 以及在收到数据时调用 engine.handle(buf)
import { encodeFrame, decodeFrame, chunkBlob, chunkCount, FileAssembler, sha256Hex,
  CHUNK_SIZE, HASH_LIMIT, genId } from './protocol.js';

export const HIGH_WATER = 4 * 1024 * 1024; // 发送缓冲上限，超过则等待

export class TransferEngine {
  constructor(channel, opts = {}) {
    this.ch = channel;
    this.chunkSize = opts.chunkSize || CHUNK_SIZE;
    this.highWater = opts.highWater ?? HIGH_WATER;
    this.incoming = new Map(); // id -> {asm, hash}
    this.cancelled = new Set();
    this.listeners = {};
  }
  on(evt, fn) { (this.listeners[evt] ||= []).push(fn); return this; }
  emit(evt, ...a) { (this.listeners[evt] || []).forEach(f => f(...a)); }

  async waitDrain() {
    while (this.ch.bufferedAmount > this.highWater) {
      await new Promise(r => setTimeout(r, 10));
    }
  }
  sendFrame(h, p) { this.ch.send(encodeFrame(h, p)); }

  sendText(text) {
    const id = genId();
    this.sendFrame({ t: 'text', id, text, ts: Date.now() });
    return id;
  }

  /** 发送单个文件，返回 id；progress 通过 'send-progress' 事件推送 */
  async sendFile(file, id = genId()) {
    const chunks = chunkCount(file.size, this.chunkSize);
    const hash = file.size <= HASH_LIMIT ? await sha256Hex(file) : null;
    const meta = { id, name: file.name || 'file', size: file.size, mime: file.type || '', chunks, hash };
    this.sendFrame({ t: 'meta', ...meta });
    this.emit('send-start', meta);
    let sent = 0;
    for await (const { index, data } of chunkBlob(file, this.chunkSize)) {
      if (this.cancelled.has(id)) { this.sendFrame({ t: 'cancel', id }); this.emit('send-cancel', meta); return id; }
      await this.waitDrain();
      this.sendFrame({ t: 'chunk', id, i: index }, data);
      sent += data.byteLength;
      this.emit('send-progress', meta, file.size ? sent / file.size : 1, sent);
    }
    this.sendFrame({ t: 'end', id });
    this.emit('send-done', meta);
    return id;
  }

  async sendFiles(files) {
    const ids = [];
    for (const f of files) ids.push(await this.sendFile(f));
    return ids;
  }

  cancel(id) {
    this.cancelled.add(id);
    if (this.incoming.has(id)) { this.incoming.delete(id); this.sendFrame({ t: 'cancel', id }); this.emit('recv-cancel', { id }); }
  }

  async handle(buf) {
    let f;
    try { f = decodeFrame(buf); } catch (e) { this.emit('error', e); return; }
    const h = f.header;
    switch (h.t) {
      case 'text': this.emit('text', h); break;
      case 'meta': {
        const asm = new FileAssembler(h);
        this.incoming.set(h.id, { asm, hash: h.hash });
        this.emit('recv-start', h);
        break;
      }
      case 'chunk': {
        const e = this.incoming.get(h.id);
        if (!e) return; // 已取消
        e.asm.add(h.i, f.payload);
        this.emit('recv-progress', e.asm.meta, e.asm.progress, e.asm.bytes);
        break;
      }
      case 'end': {
        const e = this.incoming.get(h.id);
        if (!e) return;
        this.incoming.delete(h.id);
        if (!e.asm.complete) { this.emit('recv-error', e.asm.meta, new Error('缺少分片')); return; }
        const ok = await e.asm.verify(e.hash);
        if (!ok) { this.emit('recv-error', e.asm.meta, new Error('校验失败')); return; }
        this.emit('file', e.asm.meta, e.asm.toBlob());
        break;
      }
      case 'cancel': {
        if (this.incoming.delete(h.id)) this.emit('recv-cancel', { id: h.id });
        else { this.cancelled.add(h.id); this.emit('peer-cancel', { id: h.id }); }
        break;
      }
      default: this.emit('error', new Error('unknown frame ' + h.t));
    }
  }
}

/** 测试/本地用：一对内存通道，模拟异步投递和缓冲 */
export function createMemoryPair({ latency = 0 } = {}) {
  const mk = () => ({ bufferedAmount: 0, peer: null, onmessage: null,
    send(buf) {
      const copy = buf.slice(0);
      this.bufferedAmount += copy.byteLength;
      setTimeout(() => { this.bufferedAmount -= copy.byteLength; this.peer.onmessage?.(copy); }, latency);
    } });
  const a = mk(), b = mk();
  a.peer = b; b.peer = a;
  return [a, b];
}
