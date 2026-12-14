// 阶段 1：传输协议 —— 帧编解码、文件分片、重组与校验
export const CHUNK_SIZE = 64 * 1024;
export const HASH_LIMIT = 200 * 1024 * 1024; // 超过此大小不做整体 SHA-256

const enc = new TextEncoder();
const dec = new TextDecoder();

/** 帧格式: [4 字节头长度 (BE)][JSON 头][二进制负载] */
export function encodeFrame(header, payload = new Uint8Array(0)) {
  const h = enc.encode(JSON.stringify(header));
  const p = payload instanceof Uint8Array ? payload : new Uint8Array(payload);
  const out = new Uint8Array(4 + h.length + p.length);
  new DataView(out.buffer).setUint32(0, h.length);
  out.set(h, 4);
  out.set(p, 4 + h.length);
  return out.buffer;
}

export function decodeFrame(buf) {
  const u8 = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  if (u8.length < 4) throw new Error('frame too short');
  const hl = new DataView(u8.buffer, u8.byteOffset, u8.byteLength).getUint32(0);
  if (4 + hl > u8.length) throw new Error('bad header length');
  const header = JSON.parse(dec.decode(u8.subarray(4, 4 + hl)));
  return { header, payload: u8.slice(4 + hl) };
}

export function chunkCount(size, chunkSize = CHUNK_SIZE) {
  return Math.max(1, Math.ceil(size / chunkSize));
}

export async function* chunkBlob(blob, chunkSize = CHUNK_SIZE) {
  const n = chunkCount(blob.size, chunkSize);
  for (let i = 0; i < n; i++) {
    const part = blob.slice(i * chunkSize, Math.min(blob.size, (i + 1) * chunkSize));
    yield { index: i, data: new Uint8Array(await part.arrayBuffer()) };
  }
}

export async function sha256Hex(data) {
  const buf = data instanceof Blob ? await data.arrayBuffer() : data;
  const d = await crypto.subtle.digest('SHA-256', buf);
  return [...new Uint8Array(d)].map(b => b.toString(16).padStart(2, '0')).join('');
}

/** 接收端：按序号收集分片，支持乱序，完成后合成 Blob */
export class FileAssembler {
  constructor(meta) {
    this.meta = meta; // {id,name,size,mime,chunks}
    this.parts = new Array(meta.chunks);
    this.received = 0;
    this.bytes = 0;
  }
  add(index, data) {
    if (index < 0 || index >= this.meta.chunks) throw new Error(`chunk index ${index} out of range`);
    if (this.parts[index]) return false; // 重复分片忽略
    this.parts[index] = data;
    this.received++;
    this.bytes += data.byteLength;
    return true;
  }
  get progress() { return this.meta.size ? Math.min(1, this.bytes / this.meta.size) : (this.complete ? 1 : 0); }
  get complete() { return this.received === this.meta.chunks; }
  toBlob() {
    if (!this.complete) throw new Error('file incomplete');
    return new Blob(this.parts, { type: this.meta.mime || 'application/octet-stream' });
  }
  async verify(expectedHash) {
    if (!expectedHash) return true;
    const blob = this.toBlob();
    if (blob.size !== this.meta.size) return false;
    return (await sha256Hex(blob)) === expectedHash;
  }
}

// —— 通用工具 ——
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // 去掉易混淆的 I O 0 1
export function genRoomCode(len = 6, rand = Math.random) {
  let s = '';
  for (let i = 0; i < len; i++) s += CODE_ALPHABET[Math.floor(rand() * CODE_ALPHABET.length)];
  return s;
}
export function normalizeCode(input) {
  const s = String(input || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  return s.length === 6 && [...s].every(c => CODE_ALPHABET.includes(c)) ? s : null;
}
export function genId() {
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
}
export function formatBytes(n) {
  if (!Number.isFinite(n) || n < 0) return '-';
  const u = ['B', 'KB', 'MB', 'GB', 'TB'];
  let i = 0;
  while (n >= 1024 && i < u.length - 1) { n /= 1024; i++; }
  return `${i === 0 ? n : n.toFixed(n < 10 ? 2 : 1)} ${u[i]}`;
}
