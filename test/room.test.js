// 用内存版“假 PeerJS”模拟信令服务器，测试房间逻辑
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Room, deviceName, peerIdFor } from '../src/room.js';
import { sha256Hex } from '../src/protocol.js';

class Emitter {
  constructor() { this.h = {}; }
  on(e, f) { (this.h[e] ||= []).push(f); return this; }
  off(e, f) { this.h[e] = (this.h[e] || []).filter(x => x !== f); }
  emit(e, ...a) { (this.h[e] || []).slice().forEach(f => f(...a)); }
}
function makeFakePeer() {
  const registry = new Map();
  let seq = 0;
  class FakeConn extends Emitter {
    constructor(metadata) { super(); this.metadata = metadata; this.open = false; this.bufferedAmount = 0; this.connectionId = 'c' + (++seq); }
    send(d) { const o = this.other; const c = typeof d === 'string' ? d : d.slice(0); setTimeout(() => o.emit('data', c), 0); }
    close() { this.open = false; this.emit('close'); this.other.open && (this.other.open = false, this.other.emit('close')); }
  }
  class FakePeer extends Emitter {
    constructor(id, opts) {
      super();
      if (typeof id !== 'string') id = 'anon-' + (++seq);
      this.id = id;
      setTimeout(() => {
        if (registry.has(id)) { const e = new Error('taken'); e.type = 'unavailable-id'; this.emit('error', e); return; }
        registry.set(id, this); this.emit('open', id);
      }, 0);
    }
    connect(target, { metadata }) {
      const mine = new FakeConn(metadata), theirs = new FakeConn(metadata);
      mine.other = theirs; theirs.other = mine; mine.connectionId = theirs.connectionId;
      setTimeout(() => {
        const host = registry.get(target);
        if (!host) { const e = new Error('nope'); e.type = 'peer-unavailable'; this.emit('error', e); return; }
        host.emit('connection', theirs);
        setTimeout(() => { mine.open = theirs.open = true; theirs.emit('open'); mine.emit('open'); }, 0);
      }, 0);
      return mine;
    }
    destroy() { registry.delete(this.id); }
  }
  return { FakePeer, registry };
}
const wait = (room, evt, pred = () => true) => new Promise(r => room.on(evt, (...a) => pred(...a) && r(a)));

test('设备名识别', () => {
  assert.equal(deviceName('Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) Version/17 Safari/604.1').name, 'iPhone · Safari');
  assert.equal(deviceName('Mozilla/5.0 (Windows NT 10.0) Chrome/120 Safari/537').name, 'Windows · Chrome');
  assert.equal(deviceName('').icon, '📟');
});

test('创建房间 → 加入 → 双方看到对方设备名', async () => {
  const { FakePeer } = makeFakePeer();
  const host = new Room({ PeerCtor: FakePeer, me: { name: 'Mac', icon: '💻' } });
  const code = await host.host('ABCDEF');
  assert.equal(code, 'ABCDEF');
  const guest = new Room({ PeerCtor: FakePeer, me: { name: 'iPhone', icon: '📱' } });
  const hostSees = wait(host, 'peers', l => l.length === 1 && l[0].name === 'iPhone');
  const guestSees = wait(guest, 'peers', l => l.length === 1 && l[0].name === 'Mac');
  await guest.join('abc-def');
  await Promise.all([hostSees, guestSees]);
});

test('房间码冲突时自动换码', async () => {
  const { FakePeer, registry } = makeFakePeer();
  registry.set(peerIdFor('AAAAAA'), {});
  const host = new Room({ PeerCtor: FakePeer });
  const code = await host.host('AAAAAA');
  assert.notEqual(code, 'AAAAAA');
  assert.equal(code.length, 6);
});

test('加入不存在的房间 / 格式错误给出友好错误', async () => {
  const { FakePeer } = makeFakePeer();
  await assert.rejects(new Room({ PeerCtor: FakePeer }).join('ZZZZZZ'), /房间不存在/);
  await assert.rejects(new Room({ PeerCtor: FakePeer }).join('12'), /格式不正确/);
});

test('通过房间传文件 + 一对多广播 + 离开后列表更新', async () => {
  const { FakePeer } = makeFakePeer();
  const host = new Room({ PeerCtor: FakePeer, me: { name: 'H' } });
  await host.host('HHHHHH');
  const g1 = new Room({ PeerCtor: FakePeer, me: { name: 'G1' } });
  const g2 = new Room({ PeerCtor: FakePeer, me: { name: 'G2' } });
  const two = wait(host, 'peers', l => l.length === 2);
  await g1.join('HHHHHH'); await g2.join('HHHHHH');
  await two;
  const data = new Uint8Array(100_000).map((_, i) => i % 251);
  const file = new File([data], 'x.bin');
  const got = Promise.all([g1, g2].map(g => new Promise(r => g.engines()[0].on('file', (m, b) => r(b)))));
  await host.broadcastFiles([file]);
  const blobs = await got;
  const h = await sha256Hex(file);
  for (const b of blobs) assert.equal(await sha256Hex(b), h);
  const one = wait(host, 'peers', l => l.length === 1);
  g1.leave();
  await one;
});
