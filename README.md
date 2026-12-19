# DeepSeek Harness 手机版（第 1 版）

DeepSeek Harness 手机版让手机和浏览器直接使用**你自己电脑上**正在运行的 DeepSeek Harness。手机上不单独运行模型，也不单独安装插件：会话、工作区和电脑上已安装插件的功能，都由电脑端的 DeepSeek Harness 提供，手机只负责显示和操作。

本仓库包含：

- iOS App 源码（主版本）
- Android App 源码
- 电脑端插件 `kwok-mobile-host`
- 电脑端局域网转发与网页代理源码
- 在 Windows 上编译 iOS 安装包的脚本

## 设计思路

1. **一个桌面宿主。** 电脑上只运行一个 DeepSeek Harness 桌面进程。手机端和网页端都连接到这同一个进程，看到的是同一份会话和数据，不会另外启动第二个 DeepSeek Harness 实例。
2. **界面沿用桌面网页。** App 打开后显示的就是 DeepSeek Harness 的桌面网页界面，布局和功能与电脑端、网页版一致。App 内置一份桌面网页前端，电脑端提供的页面则由电脑直接提供。
3. **电脑端插件负责手机接入。** 插件 `kwok-mobile-host` 作为 DeepSeek Harness 的插件加载进桌面进程，提供 `/kwok-mobile/v1/*` 接口：配对、设备凭据校验、插件清单，以及把桌面界面的 API 和实时通信转发给已配对的手机。
4. **配对一次，保存设备凭据。** 第一次使用时，在电脑端插件生成一个 6 位配对码，在 App 右上角「连接电脑」里输入。配对成功后，插件发给手机一份设备凭据，保存在手机的系统钥匙串中；之后打开 App 会用这份凭据重新连接。凭据可以在 App 里「解除配对」时吊销。
5. **局域网和公网都能用。**
   - 局域网：手机与电脑在同一个 Wi-Fi 下时，App 使用电脑的局域网地址。局域网地址不写死：App 依次尝试上次保存的地址、配对时电脑返回的地址、手动填写的地址，并会扫描手机当前所在的网段自动找到电脑，所以电脑 IP 变化后仍能找到。
   - 公网：通过 Cloudflare Tunnel 把电脑上的网页入口发布到自己的域名（公网域名由使用者自己配置，不写进源码），在外面也能打开。公网地址是配置项，可以换成自己的域名。
   - App 先找局域网，局域网不通时再使用公网地址。
6. **网页版保留。** 不装 App 时，也可以在手机或电脑浏览器中直接打开局域网网页地址或公网地址，使用同一个桌面界面。

### 连接结构

```
手机 App ─┐
          ├─ 局域网 ─ 电脑局域网网页入口 (38081) ─ 网页代理 ─┐
浏览器   ─┘                                              ├─ 同一个 DeepSeek Harness 桌面进程
          └─ 公网 HTTPS ─ Cloudflare Tunnel ─────────────┘        │
                                                                   └─ 插件 kwok-mobile-host（配对 / 设备凭据 / 转发）
手机 App ── 局域网 ─ 局域网转发 (38481) ─ 插件 kwok-mobile-host
```

端口说明：

| 端口 | 用途 |
| --- | --- |
| 38081 | 局域网网页入口，提供与桌面相同的网页界面（App 主界面和浏览器都使用它） |
| 38481 | 局域网插件入口，只转发 `/kwok-mobile/*` 到插件，用于配对和设备凭据接口 |

## 目录结构

```
.
├── README.md
├── ios/
│   ├── Info.plist            iOS 应用信息（名称 DeepSeek Harness，版本 1.0，build 1）
│   ├── KwokMobile/           Swift 源码（界面容器、连接与局域网发现、配对、设备凭据、附件）
│   └── Frontend/             内置的桌面网页前端
├── android/
│   ├── app/src/main/         Kotlin 源码与资源
│   └── ...                   Gradle 工程文件
├── plugin/                   电脑端插件 kwok-mobile-host（Node.js）
│   ├── src/
│   ├── test/
│   ├── cordis.patch.yml      插件加载配置
│   └── package.json
├── bridge/                   电脑端局域网转发与网页代理
│   ├── lan-forwarder.mjs     38481：局域网 → 插件，只转发 /kwok-mobile/*
│   ├── start-lan-bridge.ps1  启动 38481 转发
│   ├── stop-lan-bridge.ps1   停止 38481 转发
│   ├── new-pair-code.ps1     生成新的 6 位配对码
│   └── desktop-page-proxy.cs 38081：网页代理，把局域网/隧道请求转给桌面进程
├── shared/protocol/          配对与接口路径定义
└── scripts/                  Windows 上编译和打包 iOS 安装包的脚本
```

## 开发与编译

### 电脑端插件

需要 Node.js 20 或更高版本。

```bash
cd plugin
npm test                 # 运行插件测试
node src/standalone.mjs  # 仅在 127.0.0.1:38481 上单独试跑插件接口
node src/gen-pair.mjs    # 生成配对码
```

插件以 Cordis bundle 方式加载：`package.json` 中声明 `"dsh": { "bundle": { "patch": "./cordis.patch.yml" } }`，`cordis.patch.yml` 用 `- insert:` 加入 `kwok-mobile-host`。

### iOS

iOS 工程是 Swift + SwiftUI + WebKit 源码，最低 iOS 16.5，使用 Security、PhotosUI、UniformTypeIdentifiers、WebKit 框架。

- 在 macOS 上：用 Xcode 新建 iOS App 工程，把 `ios/KwokMobile/` 下的 Swift 文件加入工程，把 `ios/Frontend/` 作为资源目录加入，并用 `ios/Info.plist` 作为应用的 Info.plist。
- 在 Windows 上：`scripts/build-ios-windows.ps1` 使用 Windows 版 Swift 工具链和 IPA 构建工具编译，`scripts/package-ios-windows.ps1` 把 `ios/Frontend/` 和 `ios/Info.plist` 写入安装包并重新签名。两个脚本里的路径是 Windows 电脑上的工具目录，使用前按实际位置修改。

应用名称和版本：

- 名称：`DeepSeek Harness`（`CFBundleDisplayName`、`CFBundleName`）
- 版本：`1.0`（`CFBundleShortVersionString`），build `1`（`CFBundleVersion`）
- Bundle ID：`world.kwok.mobile`

### Android

Kotlin + Jetpack Compose 工程，minSdk 26，targetSdk 35。应用名 `DeepSeek Harness`，`versionName` `1.0`，`versionCode` `1`。

```bash
cd android
./gradlew assembleDebug
```

Android 版停留在较早的连接实现，没有跟上 iOS 第 1 版的局域网自动发现和网页入口逻辑。

## 安装与使用

### 1. 电脑端准备

1. 安装并启动桌面版 DeepSeek Harness。
2. 把 `plugin/` 目录作为插件 `kwok-mobile-host` 安装到 DeepSeek Harness，并重启桌面版使其加载。
3. 启动局域网插件转发（Windows PowerShell）：

   ```powershell
   cd bridge
   .\start-lan-bridge.ps1
   ```

   它在 38481 端口监听局域网，只转发 `/kwok-mobile/*`。
4. 启动 38081 网页代理：用 `bridge/desktop-page-proxy.cs` 编译出的程序，参数为 `<监听端口 38081> <桌面端口> <桌面认证端口> <cookie 名称> <cookie 值> [日志路径]`。桌面端口和认证信息在运行时传入，不保存在源码里。
5. 如需在外网使用，配置 Cloudflare Tunnel，把你的公网域名指向电脑本机的网页入口 `http://127.0.0.1:38081`，并建议在域名前启用 Cloudflare Access 访问控制。

### 2. 生成配对码

```powershell
cd bridge
.\new-pair-code.ps1
```

配对码写入 `PAIRING.txt`，是一次性的，默认 30 分钟内有效。`new-pair-code.ps1` 里写的是 Windows 电脑上的插件目录和数据目录，使用前按实际位置修改。

### 3. 安装 iOS App

1. 取得编译好的 IPA 安装包。
2. 用 iPhone 上已有的侧载工具（例如 SideStore，或在 LiveContainer 中导入）安装 IPA。
3. 首次打开时，按系统提示允许 App 访问局域网。

### 4. 连接电脑

1. 打开 App，主界面会自动寻找电脑：先找局域网，再尝试公网地址。
2. 点右上角「连接电脑」，填写电脑地址：
   - 局域网：电脑的局域网地址，例如 `电脑IP:38481`，也可以只填 IP，端口会自动对应；
   - 公网：你的公网地址，例如 `https://你的域名`。
3. 输入电脑端生成的 6 位配对码，点「配对」。
4. 配对成功后返回主界面，即可像在电脑上一样使用 DeepSeek Harness。

之后再打开 App，会使用已保存的设备凭据自动重新连接。「连接电脑」页面可以查看配对记录和当前连接状态、用已保存的配对重新连接，或「解除配对」。

### 5. 浏览器使用

在手机或电脑浏览器中打开：

- 局域网：`http://电脑IP:38081`
- 公网：你的公网地址，例如 `https://你的域名`

即可使用与桌面相同的网页界面。

## 安全说明

- 设备凭据只保存在手机系统钥匙串中；电脑端只保存凭据的摘要。
- 38481 局域网转发只放行 `/kwok-mobile/*`，其它路径返回 404。
- 配对码、设备凭据、桌面认证信息和隧道凭据都不要提交到仓库。
- 公网访问建议保留 Cloudflare Access 等访问控制。

## 第三方内容

`ios/Frontend/` 和 `android/app/src/main/assets/Frontend/` 是从已安装的 DeepSeek Harness 桌面版复制的网页前端（版本 0.2.2-rc.1），属于 DeepSeek Harness 本身的前端资源，其中包含的字体等第三方资源按其原有许可使用。
