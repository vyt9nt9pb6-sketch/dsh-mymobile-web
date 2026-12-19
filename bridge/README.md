# kwok-mobile-lan-bridge

仅把 `/kwok-mobile/*`（HTTP / SSE / WebSocket）从局域网转发到 DeepSeek Harness 回环上的 `kwok-mobile-host` 插件。

- 不注入桌面 cookie / 启动 token
- 不转发 `/api`、`/` 等其它路径（直接 404）
- 不对公网开隧道

## 脚本

- `start-lan-bridge.ps1` — 启动
- `stop-lan-bridge.ps1` — 停止
- `new-pair-code.ps1` — 刷新 6 位配对码到 `PAIRING.txt`

默认监听 `0.0.0.0:38481`，防火墙仅 Private 配置文件放行。
