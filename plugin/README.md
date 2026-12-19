# kwok-mobile-host（方案 A 源码）

桌面版内自有插件：**只写源码，未安装到 World，未在 DSH 里加载。**

## 插件清单（按 2026-12-16 World 只读检查到的格式）

`package.json`：

    "dsh": { "bundle": { "patch": "./cordis.patch.yml" } }

`cordis.patch.yml`：

    - insert:
        - id: kwok-mobile-host
          name: kwok-mobile-host

旧草稿用过的 `dshPlugin` 字段在实查中不存在，已删除，不要再用。

## 两种运行方式

| | Cordis 插件入口 `src/index.mjs` | standalone 回环试跑 `src/standalone.mjs` |
| --- | --- | --- |
| 用途 | 装进桌面宿主后使用（未验证） | 只在 box 上试 API |
| 端口 | **不开端口**，挂到宿主 `ctx.webServer` | 自己监听 `127.0.0.1:38481` |
| 入口 | `export const name`、`export const inject = ['webServer']`、`export function apply(ctx)` | `node src/standalone.mjs` |
| 路由 | 通过 `ctx.webServer` 注册 `/kwok-mobile`，`ctx.effect` 清理 | 自己的 http server |
| 现状 | route 参数形状未核对，没有已验证的 adapter 时**不注册路由**，只记录原因 | 可运行 |

两种方式共用 `src/server.mjs` 里的 `createRequestHandler(store)`。

## 行为

- standalone 默认只监听 127.0.0.1:38481（环境变量 KWOK_MOBILE_HOST / KWOK_MOBILE_PORT 可改；非回环地址会被拒绝）。
- 实现草案 /kwok-mobile/v1/*：hello、pair、endpoints、device revoke、plugins 清单桩、sessions 等。
- 设备凭据存本地登记表（只存 SHA-256 摘要），不写进日志。
- 不把端口绑到 0.0.0.0，不主动开公网。
- `src/host-bridge.mjs`：记录了只读检查到的进程内接口名称（`ctx.get('sessionController')`、`pluginInventory/list` 只能 Remote、`createPeer`）。参数形状未核对，所以不调用宿主方法，仍返回 host-bridge-unwired。不读、不写任何凭据。
- `src/frontend-static.mjs`：从配置的 dist 目录提供静态前端的骨架，要求设备凭据，**默认关闭**。见 `../FRONTEND.md`。

## 本机试跑（共用电脑，不是 World）

    cd /workspace/kwok-mobile/plugin
    node src/standalone.mjs
    node src/gen-pair.mjs
    curl -s http://127.0.0.1:38481/kwok-mobile/v1/hello
    npm test

## 不要做的事

- 不要在 World 上安装本目录，除非 Kwok 明确同意。
- 不要改监听为公网地址。
- 不要为了让前端通过网页登录而复用桌面 cookie 或启动 token。
