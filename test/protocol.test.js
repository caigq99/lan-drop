import { test } from 'node:test';
import assert from 'node:assert/strict';
import { encodeFrame, decodeFrame, chunkBlob, chunkCount, FileAssembler, sha256Hex,
  genRoomCode, normalizeCode, formatBytes } from '../src/protocol.js';

test('帧编解码往返一致', () => {
  const payload = new Uint8Array([1, 2, 3, 255, 0]);
  const f = decodeFrame(encodeFrame({ t: 'chunk', id: 'x', i: 7, name: '中文名.txt' }, payload));
  assert.deepEqual(f.header, { t: 'chunk', id: 'x', i: 7, name: '中文名.txt' });
  assert.deepEqual([...f.payload], [1, 2, 3, 255, 0]);
});
test('无负载帧 & 非法帧', () => {
  assert.equal(decodeFrame(encodeFrame({ t: 'text' })).payload.length, 0);
  assert.throws(() => decodeFrame(new Uint8Array([0, 0])));
  assert.throws(() => decodeFrame(new Uint8Array([0, 0, 0, 99, 1])));
});
test('分片数量计算', () => {
  assert.equal(chunkCount(0, 10), 1);
  assert.equal(chunkCount(10, 10), 1);
  assert.equal(chunkCount(11, 10), 2);
});
test('分片 → 乱序重组 → 校验通过', async () => {
  const data = new Uint8Array(250_000).map((_, i) => (i * 31) % 256);
  const blob = new Blob([data]);
  const chunks = [];
  for await (const c of chunkBlob(blob, 64 * 1024)) chunks.push(c);
  assert.equal(chunks.length, 4);
  const asm = new FileAssembler({ id: 'a', name: 'f', size: blob.size, mime: '', chunks: 4 });
  for (const c of [...chunks].reverse()) asm.add(c.index, c.data);
  assert.equal(asm.add(0, chunks[0].data), false, '重复分片被忽略');
  assert.ok(asm.complete);
  assert.equal(asm.progress, 1);
  assert.ok(await asm.verify(await sha256Hex(blob)));
  assert.equal(await asm.verify('deadbeef'), false);
  assert.deepEqual(new Uint8Array(await asm.toBlob().arrayBuffer()), data);
});
test('空文件可传输', async () => {
  const chunks = [];
  for await (const c of chunkBlob(new Blob([]))) chunks.push(c);
  assert.equal(chunks.length, 1);
  const asm = new FileAssembler({ id: 'e', name: 'e', size: 0, chunks: 1 });
  asm.add(0, chunks[0].data);
  assert.ok(asm.complete);
  assert.equal(asm.toBlob().size, 0);
});
test('越界分片 & 未完成时取 Blob 报错', () => {
  const asm = new FileAssembler({ id: 'a', name: 'f', size: 10, chunks: 2 });
  assert.throws(() => asm.add(5, new Uint8Array(1)));
  assert.throws(() => asm.toBlob());
});
test('房间码生成与规范化', () => {
  for (let i = 0; i < 200; i++) { const c = genRoomCode(); assert.equal(normalizeCode(c), c); }
  assert.equal(normalizeCode(' ab-cd 23 '), 'ABCD23');
  assert.equal(normalizeCode('ABC'), null);
  assert.equal(normalizeCode('ABCDE0'), null, '0 不在字母表');
});
test('字节格式化', () => {
  assert.equal(formatBytes(512), '512 B');
  assert.equal(formatBytes(1536), '1.50 KB');
  assert.equal(formatBytes(5 * 1024 ** 3), '5.00 GB');
  assert.equal(formatBytes(-1), '-');
});
