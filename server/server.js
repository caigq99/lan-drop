// 阶段 6：可自托管的信令服务器
// 一个进程同时提供：静态网页 + PeerJS 信令（WebSocket）+ 健康检查 + 前端自动配置
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { ExpressPeerServer } from 'peer';

const here = path.dirname(fileURLToPath(import.meta.url));
export const DEFAULT_ROOT = process.env.STATIC_DIR || path.resolve(here, '..');
const STATIC = ['index.html', 'style.css', 'icon.svg', 'manifest.webmanifest', 'sw.js', 'src', 'vendor'];

export function readConfig(env = process.env) {
  const num = (v, d) => (v === undefined || v === '' || Number.isNaN(Number(v)) ? d : Number(v));
  return {
    port: num(env.PORT, 8080),
    host: env.HOST || '0.0.0.0',
    peerPath: '/' + String(env.PEER_PATH || 'peerjs').replace(/^\/+|\/+$/g, ''),
    key: env.PEER_KEY || 'peerjs',
    proxied: env.PROXIED === '1' || env.PROXIED === 'true',
    aliveTimeout: num(env.ALIVE_TIMEOUT, 60000),
    concurrentLimit: num(env.CONCURRENT_LIMIT, 5000),
    serveStatic: env.SERVE_STATIC !== '0',
  };
}

export function createApp(cfg = readConfig(), root = DEFAULT_ROOT) {
  const app = express();
  const server = http.createServer(app);
  app.disable('x-powered-by');
  if (cfg.proxied) app.set('trust proxy', true);

  let peers = 0;
  app.get('/healthz', (_req, res) => res.json({ ok: true, peers, uptime: Math.round(process.uptime()) }));
  // 前端启动时读取它：存在即使用同源信令
  app.get('/signal.json', (_req, res) => {
    res.set('cache-control', 'no-store');
    res.json({ path: cfg.peerPath, key: cfg.key });
  });

  const peerServer = ExpressPeerServer(server, {
    path: '/', key: cfg.key, proxied: cfg.proxied, allow_discovery: false,
    alive_timeout: cfg.aliveTimeout, concurrent_limit: cfg.concurrentLimit,
  });
  peerServer.on('connection', () => peers++);
  peerServer.on('disconnect', () => (peers = Math.max(0, peers - 1)));
  app.use(cfg.peerPath, peerServer);

  if (cfg.serveStatic) {
    for (const name of STATIC) {
      const p = path.join(root, name);
      if (!fs.existsSync(p)) continue;
      if (fs.statSync(p).isDirectory()) app.use('/' + name, express.static(p, { dotfiles: 'deny' }));
      else app.get('/' + name, (_req, res) => res.sendFile(p));
    }
    app.get('/', (_req, res) => res.sendFile(path.join(root, 'index.html')));
  }
  app.use((_req, res) => res.status(404).json({ error: 'not found' }));
  const close = () => new Promise(r => { server.closeAllConnections?.(); server.close(() => r()); });
  return { app, server, peerServer, close, stats: () => ({ peers }) };
}

export function start(cfg = readConfig(), root = DEFAULT_ROOT) {
  const s = createApp(cfg, root);
  return new Promise(resolve => s.server.listen(cfg.port, cfg.host, () => resolve(s)));
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  const cfg = readConfig();
  const s = await start(cfg);
  console.log(`LAN Drop 已启动：http://${cfg.host}:${s.server.address().port}  信令路径 ${cfg.peerPath}`);
  const stop = () => s.close().then(() => process.exit(0));
  process.on('SIGTERM', stop); process.on('SIGINT', stop);
}
