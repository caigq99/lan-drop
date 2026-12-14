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
信令默认使用 PeerJS 公共服务（只用于握手）。

### 高级参数（URL）

| 参数 | 说明 |
| --- | --- |
| `?ps=host:port&path=/&secure=1` | 使用自建 [PeerJS Server](https://github.com/peers/peerjs-server) 作为信令 |
| `?lan=1` | 纯局域网模式，不使用 STUN |
| `?r=ABC123` | 打开即自动加入房间（二维码就是这个链接） |

## 项目结构

```
src/protocol.js   阶段1 帧编解码、分片、重组、校验、房间码
src/transfer.js   阶段2 传输引擎：流控、多文件、文本、取消
src/room.js       阶段3 房间与连接管理（PeerJS）
src/app.js        阶段4 界面逻辑
e2e/run.mjs       端到端测试：两个 Chromium 通过真实 WebRTC 互传
```

## 开发与测试

```bash
npm install && npm run vendor
npm test          # 单元测试（21 个）
npm run test:e2e  # 端到端测试（需要 Chromium：npx playwright-core install chromium）
npx serve .       # 本地预览（WebRTC 需要 https 或 localhost）
```

推送到 `main` 后，GitHub Actions 会先跑全部测试，通过后自动部署到 GitHub Pages。

## 限制

- 两台设备都需要保持页面打开；大文件在接收端先存于内存，建议单文件 < 2GB（手机端更低）
- 部分严格的企业/校园网络可能阻止 WebRTC 直连

## License

MIT
