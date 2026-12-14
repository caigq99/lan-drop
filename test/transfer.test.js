import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TransferEngine, createMemoryPair } from '../src/transfer.js';
import { sha256Hex } from '../src/protocol.js';

function setup(opts = {}) {
  const [ca, cb] = createMemoryPair(opts);
  const A = new TransferEngine(ca, opts), B = new TransferEngine(cb, opts);
  ca.onmessage = d => A.handle(d);
  cb.onmessage = d => B.handle(d);
  return { A, B, ca };
}
const nextEvent = (eng, evt) => new Promise(r => eng.on(evt, (...a) => r(a)));
const randFile = (n, name = 'r.bin') => {
  const d = new Uint8Array(n); for (let i = 0; i < n; i++) d[i] = (i * 7919 + 13) & 255;
  return new File([d], name, { type: 'application/octet-stream' });
};

test('文本消息双向传递', async () => {
  const { A, B } = setup();
  const p = nextEvent(B, 'text');
  A.sendText('你好 👋 hello');
  const [m] = await p;
  assert.equal(m.text, '你好 👋 hello');
  const p2 = nextEvent(A, 'text');
  B.sendText('back');
  assert.equal((await p2)[0].text, 'back');
});

test('单个文件完整传输，哈希一致，进度单调递增到 1', async () => {
  const { A, B } = setup({ chunkSize: 16 * 1024 });
  const file = randFile(300_000, '测试.bin');
  const progress = [];
  B.on('recv-progress', (_, p) => progress.push(p));
  const got = nextEvent(B, 'file');
  await A.sendFile(file);
  const [meta, blob] = await got;
  assert.equal(meta.name, '测试.bin');
  assert.equal(blob.size, file.size);
  assert.equal(await sha256Hex(blob), await sha256Hex(file));
  assert.ok(progress.every((p, i) => i === 0 || p >= progress[i - 1]));
  assert.equal(progress.at(-1), 1);
});

test('多文件依次传输（含空文件）', async () => {
  const { A, B } = setup({ chunkSize: 8192 });
  const files = [randFile(10_000, 'a'), new File([], 'empty.txt'), randFile(50_000, 'c')];
  const received = [];
  const done = new Promise(r => B.on('file', (m, b) => { received.push([m.name, b.size]); if (received.length === 3) r(); }));
  await A.sendFiles(files);
  await done;
  assert.deepEqual(received, [['a', 10000], ['empty.txt', 0], ['c', 50000]]);
});

test('流控：缓冲超过高水位时发送方等待', async () => {
  const { A, ca } = setup({ chunkSize: 4096, highWater: 8192, latency: 5 });
  let maxBuf = 0;
  const orig = ca.send.bind(ca);
  ca.send = buf => { orig(buf); maxBuf = Math.max(maxBuf, ca.bufferedAmount); };
  await A.sendFile(randFile(100_000));
  assert.ok(maxBuf <= 8192 + 4096 + 512, `缓冲峰值 ${maxBuf} 应受控`);
});

test('接收方取消后不再产出文件', async () => {
  const { A, B } = setup({ chunkSize: 1024, latency: 1, highWater: 2048 });
  let gotFile = false;
  B.on('file', () => { gotFile = true; });
  B.on('recv-start', m => B.cancel(m.id));
  const senderSawCancel = nextEvent(A, 'peer-cancel');
  await A.sendFile(randFile(200_000));
  await senderSawCancel;
  await new Promise(r => setTimeout(r, 30));
  assert.equal(gotFile, false);
});

test('发送方取消', async () => {
  const { A, B } = setup({ chunkSize: 1024, latency: 1, highWater: 2048 });
  const cancelled = nextEvent(B, 'recv-cancel');
  A.on('send-start', m => setTimeout(() => A.cancel(m.id), 5));
  await A.sendFile(randFile(500_000));
  const [{ id }] = await cancelled;
  assert.ok(id);
});

test('损坏的数据触发校验失败', async () => {
  const { A, B, ca } = setup({ chunkSize: 4096 });
  const orig = ca.send.bind(ca);
  let n = 0;
  ca.send = buf => { const u = new Uint8Array(buf.slice(0)); if (++n === 3) u[u.length - 1] ^= 0xff; orig(u.buffer); };
  const err = nextEvent(B, 'recv-error');
  await A.sendFile(randFile(20_000));
  const [, e] = await err;
  assert.match(e.message, /校验失败/);
});

test('非法帧触发 error 事件而不是崩溃', async () => {
  const { B } = setup();
  const e = nextEvent(B, 'error');
  await B.handle(new Uint8Array([1]).buffer);
  assert.ok((await e)[0] instanceof Error);
});
