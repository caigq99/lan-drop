// 阶段 6：信令服务器选择逻辑（纯函数，可单测）
// 信令服务器选择（优先级）：?ps=host:port 参数 > 同源自托管服务器（/signal.json）> PeerJS 公共信令
export function peerOptions(search, selfHosted, loc) {
  const p = new URLSearchParams(search);
  const o = { debug: 0, config: { iceServers: [{ urls: 'stun:stun.l.google.com:19302' }, { urls: 'stun:stun.cloudflare.com:3478' }] } };
  const ps = p.get('ps');
  if (ps) {
    const [host, port] = ps.split(':');
    Object.assign(o, { host, port: Number(port) || 443, path: p.get('path') || '/', secure: p.get('secure') !== '0' });
  } else if (selfHosted && loc) {
    const secure = loc.protocol === 'https:';
    Object.assign(o, { host: loc.hostname, port: Number(loc.port) || (secure ? 443 : 80), path: selfHosted.path || '/peerjs', key: selfHosted.key || 'peerjs', secure });
  }
  if (p.get('lan') === '1') o.config.iceServers = [];
  return o;
}
