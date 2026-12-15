# LAN Drop · 局域网快传

打开网页就能在手机、平板和电脑之间互传文件和文字。基于 **WebRTC 点对点直连**：文件不经过任何服务器，也不需要安装 App。

**在线使用：** https://caigq99.github.io/lan-drop/

## 功能

- 🏠 **房间**：一台设备创建房间，获得 6 位房间码 + 二维码；其他设备扫码或输入房间码即可加入（不含 I/O/0/1，避免看错）
- 📁 **文件**：多选、拖拽、粘贴（Ctrl/⌘+V）发送；64KB 分片 + 背压流控，大文件不卡内存发送端
- ✅ **完整性校验**：≤200MB 的文件传输后做 SHA-256 校验
- 💬 **文字 / 剪贴板**：发送文字和链接，一键复制
- 👥 **一对多**：房主发送的文件会同时发给房间里所有设备
- 📊 进度、实时速度、双向取消、图片预览
- 📱 PWA，可添加到主屏幕；自动深色模式
- 🐳 **可自托管**：Docker 一键部署网页 + 信令服务器，完全不依赖外部服务

## 使用方法

1. 电脑打开网页 → **创建房间**
2. 手机扫描二维码（或输入房间码）加入
3. 拖拽文件或输入文字，点击发送；接收端点 **保存**

## 工作原理

```
设备 A ──(信令：只交换连接信息)── PeerJS 信令服务器 ──── 设备 B
   └──────────── WebRTC DataChannel（DTLS 加密，文件直传）────────────┘
```

同一局域网内，WebRTC 会优先使用局域网地址直连，速度取决于你的 Wi-Fi/路由器。
信令默认使用 PeerJS 公共服务（只用于握手），也可以自托管（见下文）。

### 高级参数（URL）

| 参数 | 说明 |
| --- | --- |
| `?ps=host:port&path=/&secure=1` | 使用指定的 PeerJS 信令服务器 |
| `?lan=1` | 纯局域网模式，不使用 STUN |
| `?r=ABC123` | 打开即自动加入房间（二维码就是这个链接） |

## 自托管（Docker 一键部署）

默认使用 PeerJS 公共信令服务器，需要访问外网。如果想完全不依赖外部服务（比如内网、断网环境），可以把网页和信令服务器一起部署到局域网里的任意机器（NAS、软路由、树莓派、旧电脑）：

```bash
# 方式一：直接用预构建镜像
docker run -d --name lan-drop --restart unless-stopped -p 8080:8080 ghcr.io/caigq99/lan-drop:latest

# 方式二：docker compose
curl -O https://raw.githubusercontent.com/caigq99/lan-drop/main/docker-compose.yml
docker compose up -d

# 方式三：不用 Docker
npm install && npm run vendor && npm start
```

然后在同一局域网的设备上打开 `http://<这台机器的IP>:8080`。页面会通过 `/signal.json` 自动发现同源信令服务器，无需任何参数。

> 注意：PWA 安装、剪贴板等功能需要 `https` 或 `localhost`。WebRTC 在局域网 http 下可正常传输；如需完整体验，可放在 Caddy/Nginx 反代后启用 https，并设置 `PROXIED=1`（反代需支持 WebSocket）。

| 环境变量 | 默认值 | 说明 |
| --- | --- | --- |
| `PORT` | `8080` | 监听端口 |
| `HOST` | `0.0.0.0` | 监听地址 |
| `PEER_PATH` | `/peerjs` | 信令 WebSocket 路径 |
| `PEER_KEY` | `peerjs` | 信令 key |
| `PROXIED` | 关 | 位于反向代理后时设为 `1` |
| `ALIVE_TIMEOUT` | `60000` | 心跳超时（毫秒） |
| `CONCURRENT_LIMIT` | `5000` | 最大同时在线客户端 |
| `SERVE_STATIC` | 开 | 设为 `0` 时只提供信令，不提供网页 |

接口：`GET /healthz` 健康检查（含在线客户端数），`GET /signal.json` 前端自动配置。

信令选择优先级：`?ps=` 参数 > 同源自托管服务器 > PeerJS 公共服务器。

只想要信令、网页继续用 GitHub Pages？设置 `SERVE_STATIC=0`，然后打开 `https://caigq99.github.io/lan-drop/?ps=你的域名:443&path=/peerjs`（GitHub Pages 是 https，信令也必须是 https/wss）。

## 项目结构

```
src/protocol.js   阶段1 帧编解码、分片、重组、校验、房间码
src/transfer.js   阶段2 传输引擎：流控、多文件、文本、取消
src/room.js       阶段3 房间与连接管理（PeerJS）
src/app.js        阶段4 界面逻辑
src/signal.js     阶段6 信令服务器选择
server/server.js  阶段6 自托管信令 + 静态网页服务器
Dockerfile        阶段6 镜像（docker-compose.yml 一键部署）
e2e/run.mjs       端到端测试：两个 Chromium 通过真实 WebRTC 互传
e2e/selfhost.mjs  端到端测试：自托管模式自动发现信令并互传
```

## 开发与测试

```bash
npm install && npm run vendor
npm test          # 单元 + 服务器集成测试（32 个）
npm run test:e2e  # 端到端测试（需要 Chromium：npx playwright-core install chromium）
npm start         # 本地启动自托管服务器 http://localhost:8080
```

推送到 `main` 后，GitHub Actions 会先跑全部测试，通过后自动部署到 GitHub Pages；同时构建 Docker 镜像做冒烟测试并推送到 GHCR。

## 限制

- 两台设备都需要保持页面打开；大文件在接收端先存于内存，建议单文件 < 2GB（手机端更低）
- 部分严格的企业/校园网络可能阻止 WebRTC 直连

## License

MIT
