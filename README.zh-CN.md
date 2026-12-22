# LoadStone

[English](README.md) | [简体中文](README.zh-CN.md)

面向 Minecraft 基岩版的轻量级服务器性能指标检查器，纯靠稳定版 `@minecraft/server` Script API 构建。无需实验性开关、不依赖 Beta API、不引入 `@minecraft/server-ui`；随 `.mcaddon` 附带仅含语言文件并声明 `"capabilities": ["pbr"]` 的多语言配套资源包，支持 `en_US`、`zh_CN`、`zh_TW`，不影响灵动视效。

设计灵感来自 Java 版 Spark，名称取自磁石 Lodestone 与服务器负载 Load 的双关：一块直接指向卡顿来源的指针。

## 能力与边界

LoadStone 如实反映基岩版稳定 Script API 的能力范围：

| 能力 | 状态 | 说明 |
| --- | --- | --- |
| 多窗口 TPS | 支持 | 锚定 `system.currentTick` 统计 5s、10s、1m、5m、15m 窗口 |
| 过载态 MSPT | 支持 | 单刻超过 50ms 预算后测得真实每刻耗时 |
| 低于 50ms 的健康态 MSPT | 接口未暴露 | 基岩版主循环会休眠凑满 50ms，健康态读数约 50ms |
| 实体总数自动刷新 | 支持 | 有玩家在线且 TPS/MSPT 均健康时每 15 秒刷新；卡顿时自动跳过 |
| 已加载区块实体热点 | 支持 | 使用 `system.runJob` 分帧聚合，避免 JS 循环阻塞单刻 |
| 全服实体类型总榜 | 支持 | 按数量排行并标注每种实体所在的维度 |
| 掉落物细分统计 | 支持 | 按物品 ID 统计组数与总数量，并定位最密集区块 |
| 玩家周边实体密度 | 支持 | 按可配置半径统计每位在线玩家周围的实体数量 |
| 尖峰告警与历史 | 支持 | 展示 MSPT 与超出 50ms 预算值，保留最近 10 次记录，严重尖峰自动写控制台日志 |
| 事件速率探针 | 支持 | 按需订阅生成、加载、死亡、受击、爆炸、活塞与投射物命中，平时零开销 |
| CPU 火焰图与堆内存 | 接口未暴露 | 脚本层性能剖析请使用 BDS 原生 `/script profiler start|stop` |
| 方块实体列表 | 接口未暴露 | 稳定版无法全局枚举漏斗、箱子、活塞等方块实体 |

## 命令列表

全部子命令均可通过 `/loadstone <子命令>` 执行并支持枚举 Tab 补全；同时保留 `/loadstone:health`、`/loadstone:monitor`、`/loadstone:probe`、`/tps`、`/mspt` 等独立别名，为二级参数提供原生枚举补全提示。

| 命令 | 权限 | 说明 |
| --- | --- | --- |
| `/tps [on\|off\|once]` | 所有人 | 开关 ActionBar 粗体蓝黄 TPS 或在聊天输出多窗口 TPS |
| `/mspt [on\|off\|once]` | 所有人 | 开关 ActionBar 粗体红黄 MSPT 或在聊天输出多窗口 MSPT |
| `/loadstone` 或 `/loadstone help` | 所有人 | 查看命令列表 |
| `/loadstone health` | 所有人 | 查看多窗口 TPS、MSPT、分维度实体数与尖峰概览 |
| `/loadstone entities [dimension] [limit]` | 所有人 | 查看全服或指定维度实体类型总榜及所在维度 |
| `/loadstone monitor [on\|off\|history\|set\|reset] [thresholdMs]` | 所有人 | 开关个人提醒或查看尖峰历史；`set` 与 `reset` 仅限管理员 |
| `/loadstone probe [start\|stop] [seconds]` | 所有人 | 按需开启 5 至 120 秒事件速率探针，默认 10 秒 |
| `/loadstone top [dimension] [limit]` | 管理员 | 扫描已加载区块实体热点并输出 `/tp` 中心坐标 |
| `/loadstone items [dimension] [limit]` | 管理员 | 统计掉落物明细与最密集区块坐标 |
| `/loadstone players [radius\|limit] [value]` | 管理员 | 统计在线玩家周围的实体密度排行 |

`dimension` 支持 `all`、`overworld`、`nether`、`the_end`。

### Realms 权限兼容

所有命令统一以 `CommandPermissionLevel.Any` 与 `cheatsRequired: false` 注册，管理员校验放在脚本层，同时识别 `player.playerPermissionLevel` 与 `player.commandPermissionLevel`。在关闭作弊的 Realms 中同样能正确识别管理员，同时防止普通玩家查询坐标类命令。

## 配色方案

- **ActionBar 快捷 HUD**：延续经典的粗体蓝黄基准，无绿色闪烁，仅在降速或超载时切换黄红预警。
- **聊天诊断报告**：对齐 `lucko/spark` 源码中的 `StatisticFormatter`、`HealthModule` 与 `TickMonitor` 风格——暗灰方括号前缀、金色章节标题、灰色标签、基于 50ms 地板对齐的绿黄红阈值，以及金色尖峰高亮。

## 兼容与避让契约

LoadStone 不内置特定第三方包的避让代码，遵循以下优先级：

`被兼容包 > LoadStone > 专用补丁 BP`

当其他包需要临时占用某个玩家的 ActionBar 时，服务端兼容补丁可使用以下任一方式暂停 LoadStone 写入：

1. 玩家 tag：添加 `loadstone_mute` 立即暂停，移除后恢复。
2. 定时 ScriptEvent：
   - `/scriptevent loadstone:mute 120` 暂停 120 tick，不填默认 120，传 `0` 清除。
   - `/scriptevent loadstone:unmute` 立即清除定时避让。

LoadStone 使用独立玩家 tag `loadstone_tps` 与 `loadstone_mspt`，避免与旧版 `tps_` / `mspt_` 包冲突；每秒同步取整后的 `tps` 与 `mspt` 分数到 `tps` 计分板。

## 安装

1. 独立使用：导入 `LoadStone_v1.0.0.mcaddon`，一次装好行为包与声明 `"capabilities": ["pbr"]` 的多语言配套资源包。
2. 整合服使用：若已将 `ls.*` 词条合并至自有资源包，只需导入纯行为包 `LoadStone_BP_v1.0.0.mcpack`。
3. 无需任何实验性开关。目标依赖 `@minecraft/server` `2.2.0`，`min_engine_version` `1.26.0`。

## 目录结构

```text
LoadStone/
├── manifest.json
├── pack_icon.png
├── LICENSE
├── README.md
├── README.zh-CN.md
├── resource_pack/
│   ├── manifest.json
│   ├── pack_icon.png
│   └── texts/
│       ├── languages.json
│       ├── en_US.lang
│       ├── zh_CN.lang
│       └── zh_TW.lang
└── scripts/
    ├── main.js      # 命令注册、ActionBar 主循环与避让契约
    ├── i18n.js      # RawMessage 多语言封装与控制台英文回退
    ├── metrics.js   # 锚定 system.currentTick 的多窗口采样与尖峰记录
    ├── scanner.js   # runJob 分帧区块、实体类型、掉落物与玩家密度扫描
    ├── probe.js     # 按需启停的事件速率探针，空闲零订阅
    └── format.js    # ActionBar 与 Spark 风格聊天报告排版
```

## 开源协议

采用 **MIT + NO CLAUDE License** — `MITNC-1.0`，SPDX 标识 `LicenseRef-MITNC-1.0`，完整条款见 [LICENSE](LICENSE)。
