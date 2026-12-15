# agent-gate · HarmonyOS PC 壳应用（ArkTS + ArkWeb）

这是 `agent-gate` 治理控制台的**鸿蒙 PC 原生壳**：原生窗口工具栏 + ArkWeb 内嵌控制台（`<网关>/ui/`），
业务页面完全复用网关服务端渲染的控制台，不在 App 内重复实现审批逻辑。

## 结构

```text
harmony/
├── AppScope/                 应用级配置（包名、版本、图标、名称）
├── entry/                    主模块（Stage 模型）
│   └── src/main/
│       ├── ets/entryability/EntryAbility.ets
│       ├── ets/pages/Index.ets        # 原生工具栏 + ArkWeb + 服务器地址设置
│       ├── module.json5               # deviceTypes: ["2in1","tablet"]；仅 INTERNET 权限
│       └── resources/...
├── build-profile.json5       工程构建配置（compatibleSdkVersion 5.0.0(12)）
├── hvigorfile.ts / oh-package.json5 / hvigor/
└── README.md
```

## 构建步骤（DevEco Studio）

1. 安装 DevEco Studio 5.0+ 与 HarmonyOS SDK（API 12+，建议最新稳定版）；
2. 用 DevEco Studio 打开本目录 `harmony/`，等待 Sync（若提示 SDK/hvigor 版本不同，按向导升级）；
3. 配置签名：登录华为开发者账号 → `File > Project Structure > Signing Configs` → 自动签名；
4. 选择 2in1 模拟器或鸿蒙 PC 真机运行 `entry`；
5. 首次启动输入网关地址（例如 `https://gate.example.com` 或局域网 `http://192.168.x.x:8787`）。

> 详细说明、HTTP/HTTPS 注意事项、上架 AppGallery 步骤与验收清单见 [`../docs/harmonyos-pc.md`](../docs/harmonyos-pc.md)。

## 说明与限制

- 本工程按 API 12+ 编写，**提交时未在鸿蒙环境编译/真机验证**（本机无 DevEco/SDK/真机）；首次打开若需调整 SDK 版本或 hvigor 配置属正常；
- 默认按 HTTPS 访问；内网 HTTP 需按 HarmonyOS 网络安全配置文档放行 cleartext，或使用 HTTPS 反向代理；
- 应用只在本机 `preferences` 保存服务器地址，不采集/上传业务数据；审批与审计数据只在网关侧；
- 上架华为应用市场前请确认隐私政策、权限说明与审核规范（纯 Web 壳可能被要求增加原生能力，详见文档）。
