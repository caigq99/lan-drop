// 阶段 6 测试：信令选择逻辑 + 自托管服务器（HTTP 与真实 WebSocket 信令转发）
import test from 'node:test';
import assert from 'node:assert/strict';
import { WebSocket } from 'ws';
import { peerOptions } from '../src/signal.js';
import { readConfig, start } from '../server/server.js';

const httpsLoc = { protocol: 'https:', hostname: 'drop.example.com', port: '' };

test('signal: 默认使用公共信令（不设置 host）', () => {
  const o = peerOptions('', null, httpsLoc);
  assert.equal(o.host, undefined);
  assert.ok(o.config.iceServers.length > 0);
});
test('signal: 检测到自托管服务器时走同源', () => {
  const o = peerOptions('', { path: '/peerjs', key: 'k1' }, httpsLoc);
  assert.deepEqual([o.host, o.port, o.path, o.key, o.secure], ['drop.example.com', 443, '/peerjs', 'k1', true]);
  const h = peerOptions('', { path: '/peerjs' }, { protocol: 'http:', hostname: '192.168.1.5', port: '8080' });
  assert.deepEqual([h.host, h.port, h.secure], ['192.168.1.5', 8080, false]);
});
test('signal: ?ps 参数优先于自托管', () => {
  const o = peerOptions('?ps=10.0.0.2:9000&secure=0', { path: '/peerjs' }, httpsLoc);
  assert.deepEqual([o.host, o.port, o.secure], ['10.0.0.2', 9000, false]);
});
test('signal: ?lan=1 清空 ICE 服务器', () => {
  assert.equal(peerOptions('?lan=1', null, httpsLoc).config.iceServers.length, 0);
});

test('config: 默认值与环境变量', () => {
  const d = readConfig({});
  assert.deepEqual([d.port, d.peerPath, d.key, d.proxied, d.serveStatic], [8080, '/peerjs', 'peerjs', false, true]);
  const c = readConfig({ PORT: '3000', PEER_PATH: '/sig/', PEER_KEY: 'abc', PROXIED: '1', SERVE_STATIC: '0', ALIVE_TIMEOUT: 'x' });
  assert.deepEqual([c.port, c.peerPath, c.key, c.proxied, c.serveStatic, c.aliveTimeout], [3000, '/sig', 'abc', true, false, 60000]);
});

test('server: HTTP 接口、静态文件与信令转发', async t => {
  const s = await start({ ...readConfig({}), port: 0, host: '127.0.0.1', key: 'testkey' });
  t.after(() => s.close());
  const base = `http://127.0.0.1:${s.server.address().port}`;

  await t.test('healthz', async () => {
    const j = await (await fetch(base + '/healthz')).json();
    assert.equal(j.ok, true);
  });
  await t.test('signal.json 告诉前端信令路径', async () => {
    const r = await fetch(base + '/signal.json');
    assert.equal(r.headers.get('cache-control'), 'no-store');
    assert.deepEqual(await r.json(), { path: '/peerjs', key: 'testkey' });
  });
  await t.test('提供网页与静态资源，不泄露其它文件', async () => {
    assert.match(await (await fetch(base + '/')).text(), /LAN Drop/);
    assert.equal((await fetch(base + '/src/app.js')).status, 200);
    assert.equal((await fetch(base + '/package.json')).status, 404);
    assert.equal((await fetch(base + '/server/server.js')).status, 404);
    assert.equal((await fetch(base + '/src/../package.json')).status, 404);
  });
  await t.test('PeerJS id 接口可用', async () => {
    const r = await fetch(base + '/peerjs/testkey/id');
    assert.equal(r.status, 200);
    assert.ok((await r.text()).length > 0);
  });
  await t.test('WebSocket 信令在两个客户端之间转发', async () => {
    const ws = base.replace('http', 'ws');
    const open = id => new Promise((res, rej) => {
      const w = new WebSocket(`${ws}/peerjs/peerjs?key=testkey&id=${id}&token=t${id}`);
      w.on('message', m => { if (JSON.parse(m).type === 'OPEN') res(w); });
      w.on('error', rej);
    });
    const a = await open('ROOMA1'), b = await open('ROOMB2');
    const got = new Promise(res => b.on('message', m => { const j = JSON.parse(m); if (j.type === 'OFFER') res(j); }));
    a.send(JSON.stringify({ type: 'OFFER', dst: 'ROOMB2', payload: { sdp: 'hello' } }));
    const msg = await got;
    assert.equal(msg.src, 'ROOMA1');
    assert.equal(msg.payload.sdp, 'hello');
    assert.equal((await (await fetch(base + '/healthz')).json()).peers, 2);
    // 同一 id 重复注册被拒绝（房间码冲突检测依赖这一点）
    const dup = await new Promise(res => {
      const w = new WebSocket(`${ws}/peerjs/peerjs?key=testkey&id=ROOMA1&token=other`);
      w.on('message', m => { const j = JSON.parse(m); if (j.type === 'ID-TAKEN' || j.type === 'OPEN') { res(j.type); w.close(); } });
    });
    assert.equal(dup, 'ID-TAKEN');
    a.close(); b.close();
  });
});
