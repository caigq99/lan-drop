// 端到端测试（阶段 6）：只启动自托管服务器，不带 ?ps 参数，
// 页面应自动发现同源信令（/signal.json），并完成真实 WebRTC 互传
import { chromium } from 'playwright-core';
import crypto from 'node:crypto';
import fs from 'node:fs';
import assert from 'node:assert/strict';
import { readConfig, start } from '../server/server.js';

const srv = await start({ ...readConfig({}), port: 0, host: '127.0.0.1', key: 'e2ekey' });
const port = srv.server.address().port;
const base = `http://localhost:${port}/?lan=1`;
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || undefined, args: ['--allow-loopback-in-peer-connection'] });
const results = [];
const step = async (name, fn) => { try { await fn(); results.push(['ok', name]); console.log('ok  -', name); } catch (e) { results.push(['FAIL', name]); console.log('FAIL-', name, '\n', e); } };

try {
  const A = await (await browser.newContext({ acceptDownloads: true })).newPage();
  const B = await (await browser.newContext({ acceptDownloads: true })).newPage();
  const errors = [], wsUrls = [];
  for (const p of [A, B]) { p.on('pageerror', e => errors.push(e.message)); p.on('websocket', w => wsUrls.push(w.url())); }

  let code;
  await step('[自托管] 页面由信令服务器本身提供', async () => {
    await A.goto(base); await B.goto(base);
    assert.equal(await A.title() !== '', true);
  });
  await step('[自托管] 创建房间时连到同源信令，而非公共服务器', async () => {
    await A.click('#btn-host');
    await A.waitForFunction(() => /^[A-Z2-9]{6}$/.test(document.querySelector('#room-code').textContent), null, { timeout: 20000 });
    code = await A.textContent('#room-code');
    assert.ok(wsUrls.length > 0, '应建立 WebSocket');
    for (const u of wsUrls) assert.ok(u.startsWith(`ws://localhost:${port}/peerjs`), u);
  });
  await step('[自托管] 邀请链接加入并互传 2MB 文件，SHA-256 一致', async () => {
    await B.goto(base + '&r=' + code);
    await B.waitForSelector('#room:not([hidden])', { timeout: 20000 });
    const buf = crypto.randomBytes(2 * 1024 * 1024);
    await A.setInputFiles('#file-input', [{ name: 'self.bin', mimeType: 'application/octet-stream', buffer: buf }]);
    await B.waitForSelector('#list .item.done a.save', { timeout: 30000 });
    const [dl] = await Promise.all([B.waitForEvent('download'), B.click('#list .item.done a.save')]);
    const got = fs.readFileSync(await dl.path());
    assert.equal(crypto.createHash('sha256').update(got).digest('hex'), crypto.createHash('sha256').update(buf).digest('hex'));
  });
  await step('[自托管] healthz 统计到在线客户端', async () => {
    const j = await (await fetch(`http://127.0.0.1:${port}/healthz`)).json();
    assert.ok(j.ok && j.peers >= 2, JSON.stringify(j));
  });
  await step('[自托管] 页面无运行时错误', async () => assert.deepEqual(errors, []));
} finally {
  await browser.close();
  await srv.close();
}
const failed = results.filter(r => r[0] !== 'ok').length;
console.log(`\n${results.length - failed}/${results.length} passed`);
process.exit(failed ? 1 : 0);
