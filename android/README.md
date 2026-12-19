# KwokMobile (Android)

Kotlin + 源码骨架。本机无 JDK/Android SDK，**未编译、未上真机**。

## 结构

- ui/PairingScreen：配对页
- ui/MainShellScreen + FrontendContainer：连上后的容器；前端未取得
- network/：多地址、重连、ApiClient
- auth/：EncryptedSharedPreferences 存设备凭据
- plugins/：插件清单客户端
- attach/：系统 Photo Picker / SAF 接口

applicationId 暂用 world.kwok.mobile。
