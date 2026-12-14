// 端到端测试：本地静态服务器 + 本地 PeerJS 信令服务器 + 两个真实 Chromium 页面，走真正的 WebRTC
import { chromium } from 'playwright-core';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import assert from 'node:assert/strict';
import { PeerServer } from 'peer';

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json' };
const web = http.createServer((req, res) => {
  const p = path.join(root, decodeURIComponent(new URL(req.url, 'http://x').pathname));
  const f = fs.existsSync(p) && fs.statSync(p).isDirectory() ? path.join(p, 'index.html') : p;
  if (!f.startsWith(root) || !fs.existsSync(f)) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { 'content-type': types[path.extname(f)] || 'application/octet-stream' });
  fs.createReadStream(f).pipe(res);
}).listen(5180);
const peerServer = PeerServer({ port: 9000, path: '/' });

const exe = process.env.CHROME_PATH || undefined;
const browser = await chromium.launch({ executablePath: exe, args: ['--allow-loopback-in-peer-connection'] });
const base = 'http://localhost:5180/index.html?ps=localhost:9000&secure=0&lan=1';
const results = [];
const step = async (name, fn) => { try { await fn(); results.push(['ok', name]); console.log('ok  -', name); } catch (e) { results.push(['FAIL', name]); console.log('FAIL-', name, '\n', e); } };

try {
  const ctxA = await browser.newContext({ acceptDownloads: true, userAgent: 'Mozilla/5.0 (Macintosh; Mac OS X 14) Chrome/131 Safari/537' });
  const ctxB = await browser.newContext({ acceptDownloads: true, userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) Version/17 Safari/604.1' });
  const A = await ctxA.newPage(), B = await ctxB.newPage();
  const errors = [];
  for (const p of [A, B]) p.on('pageerror', e => errors.push(e.message));

  let code;
  await step('首页加载并显示设备名', async () => {
    await A.goto(base); await B.goto(base);
    assert.match(await A.textContent('#me'), /Mac/);
    assert.match(await B.textContent('#me'), /iPhone/);
  });
  await step('A 创建房间，显示 6 位房间码和二维码', async () => {
    await A.click('#btn-host');
    await A.waitForSelector('#room:not([hidden])');
    await A.waitForFunction(() => /^[A-Z2-9]{6}$/.test(document.querySelector('#room-code').textContent));
    code = await A.textContent('#room-code');
    assert.ok(await A.$('#qr img'));
  });
  await step('错误房间码给出提示', async () => {
    await B.fill('#join-code', '12');
    await B.click('#join-form button');
    await B.waitForFunction(() => document.querySelector('#home-error').textContent.includes('6 位'));
  });
  await step('B 通过邀请链接加入，双方看到对方', async () => {
    await B.goto(base + '&r=' + code);
    await B.waitForSelector('#room:not([hidden])', { timeout: 20000 });
    await A.waitForFunction(() => document.querySelector('#peers').textContent.includes('iPhone'), null, { timeout: 20000 });
    await B.waitForFunction(() => document.querySelector('#peers').textContent.includes('Mac'), null, { timeout: 20000 });
  });
  await step('文字消息 A → B', async () => {
    await A.fill('#text-input', '你好，局域网快传 https://example.com');
    await A.press('#text-input', 'Enter');
    await B.waitForFunction(() => document.querySelector('#list').textContent.includes('你好，局域网快传'));
  });
  await step('多文件 B → A（含 5MB 二进制、空文件），SHA-256 一致', async () => {
    const big = crypto.randomBytes(5 * 1024 * 1024);
    const files = [{ name: 'big.bin', mimeType: 'application/octet-stream', buffer: big },
                   { name: '空文件.txt', mimeType: 'text/plain', buffer: Buffer.alloc(0) }];
    await B.setInputFiles('#file-input', files);
    await A.waitForFunction(() => document.querySelectorAll('#list .item.done a.save').length === 2, null, { timeout: 60000 });
    for (const f of files) {
      const [dl] = await Promise.all([A.waitForEvent('download'),
        A.locator('#list .item', { hasText: f.name }).locator('a.save').click()]);
      const buf = fs.readFileSync(await dl.path());
      if (f.buffer.length) assert.equal(dl.suggestedFilename(), f.name); // Chromium 对 0 字节 Blob 下载会忽略文件名
      assert.equal(crypto.createHash('sha256').update(buf).digest('hex'), crypto.createHash('sha256').update(f.buffer).digest('hex'));
    }
    assert.ok(await B.locator('#list .item.done', { hasText: 'big.bin' }).count());
  });
  await step('图片接收后显示预览', async () => {
    const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
    await A.setInputFiles('#file-input', [{ name: 'dot.png', mimeType: 'image/png', buffer: png }]);
    await B.waitForSelector('#list .item img.preview', { timeout: 20000 });
  });
  await step('B 离开后 A 的设备列表更新', async () => {
    await B.click('#btn-leave');
    await A.waitForFunction(() => !document.querySelector('#peers').textContent.includes('iPhone'), null, { timeout: 20000 });
    assert.ok(await B.isVisible('#home'));
  });
  await step('页面无运行时错误', async () => { assert.deepEqual(errors, []); });
} finally {
  await browser.close();
  web.close();
  peerServer.close?.();
}
const failed = results.filter(r => r[0] !== 'ok').length;
console.log(`\n${results.length - failed}/${results.length} passed`);
process.exit(failed ? 1 : 0);
