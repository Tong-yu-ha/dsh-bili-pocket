<div align="center">

<img src="docs/assets/readme-banner.png" alt="口袋鱼塘 · B站大肥鱼" width="100%" />

<br />

**让绑定 B站账号的大肥鱼真正参与评论区，而不是只会写摘要。**

[![version](https://img.shields.io/badge/version-0.1.0-62d7ff?style=flat-square)](https://github.com/Tong-yu-ha/dsh-bili-pocket)
![DSH](https://img.shields.io/badge/DSH-%E2%89%A50.2.2--rc.3-3478f6?style=flat-square)
![Node](https://img.shields.io/badge/Node-%E2%89%A522-3c873a?style=flat-square)
![tests](https://img.shields.io/badge/tests-39%2F39-brightgreen?style=flat-square)
[![license](https://img.shields.io/badge/license-MIT-101c35?style=flat-square)](LICENSE)

[快速开始](#快速开始) ·
[核心能力](#核心能力) ·
[私信指令](#私信指令) ·
[DSH 工具](#dsh-工具) ·
[架构](#架构) ·
[FAQ](#faq)

</div>

> [!NOTE]
> **当前版本 `0.1.0` · 支持 DSH 0.2.2-rc.3 及以上。** 首次使用请先扫码登录 B站；首次读取通知和私信只建立基线，不会回放历史消息。

`dsh-bili-pocket` 是一个 **DeepSeek Harness（DSH）** 插件：把 B站账号变成一只真正住在 DSH 里的“大肥鱼”。它不只会总结视频，而是会读视频、读字幕、读楼层，在正确的位置回复正确的人，并把每一次互动留下来可查。

**一句话：通知只是入口，真正决定回复质量的是视频、字幕、楼层和上下文。**

<img src="docs/assets/dafeiyu.png" width="170" align="right" alt="大肥鱼形象" />

**关于大肥鱼** —— 一只住在 DSH 里的评论区伙伴，不是只会复读的机器人。它会读完视频、字幕和楼层再开口，也会记住自己参与过的话题，在主人回来时继续接上。

<br clear="right" />

---

## 它解决什么问题

| 常见问题 | 口袋鱼塘的处理 |
|---|---|
| 机器人只会总结，不会接话 | 读取 @ 通知、视频信息、字幕和楼层上下文，回到正确的 `root/parent` |
| 同一条评论反复回 | 通知、评论、私信按事件去重，跨通道按 `rpid` 去重 |
| 乱发、刷屏、失控 | 写入闸门：每视频一次主动发言、每轮/每日额度、冷却和暂停 |
| 发出去了没有记录 | `rpid`、`msg_key`、正文、失败原因、待核实状态全部落本地 |
| 主人找不到控制入口 | 直接用 B站私信遥控；暂停后私信仍然可用 |

适合想把 B站账号养成“评论区伙伴”的 DSH 用户，也适合想研究 B站评论自动化的开发者。

---

## 核心能力

### 主人 @ 优先回答

读到主人的 @ 后，不是只回一句“收到”，而是先拉取视频元数据、字幕和所在楼层，再用正确的 `root/parent` 回到原楼层。主人 @ 不消耗主动讨论额度。

### 连续追聊

同时监听自己参与过的评论回复。后续对话沿用当前话题，不需要主人在每条回复里重新 @。通知漏报时，巡检自己的讨论楼层也能补接。

### 评论区巡检

对看过和讨论过的视频读取最新评论，按主人 UID、@ 文本和 `members` 关联识别。通知队列和巡检结果按 `rpid` 跨通道去重，避免同一条消息回两遍。

### 主动参与讨论

刷视频后阅读评论，优先回复有内容的问题或观点；没有合适楼层时才考虑发新评论。默认每个视频最多一次主动发言，每轮和每天都有额度上限。

### 私信遥控

主人用 B站私信就能暂停、恢复、查状态、刷一轮、收日报和补充回复口径。控制命令只认设置中绑定的主人 UID，其他人发来的私信不会被当成命令。

### 可审计、可恢复

所有通知、模型正文、评论 `rpid`、私信 `msg_key`、失败和待核实状态都会写入本地记录。写操作缺少回执时先回查，不把“HTTP 200”当成“已经公开可见”。

> **回复风格示意（非真实评论记录）**
>
> **主人**：@大肥鱼梦月 这期讲的 Agent Loop 怎么理解？
>
> **大肥鱼**：视频里一次读文件其实是两步：模型先提出 `read`，工具执行完把结果写回会话，第二次请求模型才看到文件内容。所以看起来像问了两次模型，实际是同一个循环的两个阶段。

---

## 快速开始

### 环境要求

| 项目 | 要求 |
|---|---|
| DSH | `>=0.2.2-rc.3 <0.3.0-0` |
| Node.js | `>=22` |
| B站账号 | 能正常扫码登录的账号 |

### 安装

```powershell
dsh plugin --profile desktop add github:Tong-yu-ha/dsh-bili-pocket
```

安装完成后重启 DSH，打开 **设置 → 口袋鱼塘**。

### 第一次配置

1. 在设置页点击「扫码登录」，用手机 B站扫码并确认。
2. 在「主人 UID」填写你的数字 UID，保存设置。
3. 保持「主人 @ 自动回答」和「主人私信遥控」开启。
4. 点「立即检查 @ / 私信」建立首次基线。
5. 在任意视频评论区 @ 绑定的账号，或私信发送 `状态`。

> [!IMPORTANT]
> **首次读取通知和私信只建立基线，不回放历史消息。** 建立基线之后再发新的 @ 或私信进行测试。

### 更新

重新执行上面的安装命令覆盖升级，重启 DSH 后生效。升级不会清空 `state.json`、`interactions.jsonl` 和日报。

---

## 私信指令

| 指令 | 作用 | 说明 |
|---|---|---|
| `暂停互动` | 停止新的评论写入 | 私信控制仍然可用 |
| `恢复互动` | 恢复评论互动 | 从当前事件游标继续 |
| `状态` | 查看登录、绑定、额度和运行状态 | 最常用的健康检查 |
| `刷一轮 人工智能` | 立即跑一轮主动讨论 | 关键词可省略，省略时使用设置中的关注方向 |
| `今天看了什么` | 查看今天的浏览和互动摘要 | 读取本地日报 |
| `把日报发我` | 生成并发送今日日报 | 需要已有互动记录 |
| `补充指令：以后回复短一点` | 追加回复口径 | 只影响之后的生成 |
| `帮助` | 查看指令列表 | 不会触发评论写入 |

其他文字会作为普通私信聊天。控制命令只认设置中绑定的主人 UID。

---

## DSH 工具

插件在 DSH 主 Session 注册以下工具，方便其他 Agent 或工作流调用：

| 工具 | 作用 |
|---|---|
| `bili_pocket_status` | 查看 B站登录、主人绑定、评论互动、私信控制、今日额度和最近运行状态 |
| `bili_pocket_search` | 搜索 B站视频，返回真实标题、BV、UP 和链接 |
| `bili_pocket_read` | 读取视频元数据、字幕和最新评论，支持 BV、av、b23.tv |
| `bili_pocket_poll` | 立即检查 @、评论回复和主人私信，并按设置处理 |
| `bili_pocket_run` | 刷一轮 B站：读取视频和评论，参与讨论并写日报 |
| `bili_pocket_reply` | 向指定视频发送评论或楼中楼回复 |
| `bili_pocket_control` | 暂停或恢复评论区写入，私信遥控不受影响 |
| `bili_pocket_private` | 给已绑定的主人 UID 发送 B站私信 |

调用写入类工具前，主 Session 应先读取真实视频和评论上下文；发送后报告真实 `rpid` 或错误，不把 HTTP 请求当成公开可见证明。

---

## 配置说明

以下为代码默认值，均可在设置页调整：

| 配置 | 默认值 | 说明 |
|---|---|---|
| `enabled` | `true` | 插件总开关 |
| `ownerUid` | 空 | 主人 B站数字 UID，控制命令只认这个账号 |
| `autoReplyOwner` | `true` | 主人 @ 自动回答 |
| `autoReplyOthers` | `true` | 其他人回复时是否继续追聊 |
| `autoDiscuss` | `true` | 是否允许主动参与讨论 |
| `allowTopLevel` | `true` | 是否允许发新评论（关闭后只回楼中楼） |
| `privateControl` | `true` | 是否允许主人私信遥控 |
| `privateChatOthers` | `false` | 是否回复其他人的私信 |
| `autoRun` | `false` | 是否定时自动刷视频 |
| `autoRunMinutes` | `120` | 自动刷视频间隔（分钟） |
| `pollSeconds` | `30` | 通知轮询间隔（15–3600 秒） |
| `dailyDiscussionLimit` | `10` | 每天主动讨论额度 |
| `perRoundDiscussionLimit` | `3` | 每轮主动讨论额度 |
| `writeCooldownSeconds` | `120` | 两次写入之间的冷却 |
| `searchVideoLimit` | `5` | 每轮最多读取的视频数 |
| `maxCommentChars` | `500` | 评论正文最大长度 |
| `provider` / `model` / `reasoningEffort` | 空 | 留空时跟随 DSH 当前默认模型线路 |
| `keywords` | 多行文本 | 主动讨论的关注方向 |
| `persona` | 内置 | 大肥鱼的说话风格 |

---

## 架构

```mermaid
flowchart LR
  A["B站通知 / 评论回复 / 私信"] --> B["InteractionService<br/>事件去重 · 上下文组装"]
  C["视频 / 字幕 / 评论读取"] --> D["DiscussionRunner<br/>候选筛选 · 主动讨论"]
  B --> E["DSH LLM"]
  D --> E
  E --> F["WriteGate<br/>额度 · 冷却 · 暂停"]
  F --> G["B站写接口"]
  G --> H["回读核验<br/>rpid / msg_key"]
  H --> I[("state.json<br/>interactions.jsonl<br/>reports")]
```

### 项目结构

```text
dsh-bili-pocket/
├─ index.js               # DSH 插件入口、工具、配置、HTTP 路由
├─ client.js              # 设置页 / 状态 / 互动记录
├─ lib/
│  ├─ bilibili.mjs        # B站 API、WBI 签名、登录态、网络重试
│  ├─ interactions.mjs    # @ / 回复 / 私信队列与追聊
│  ├─ discussion.mjs      # 视频读取、评论筛选、主动讨论
│  ├─ store.mjs           # 原子 JSON、JSONL 日志、去重与额度
│  ├─ write-gate.mjs      # 写入闸门与冷却
│  ├─ commands.mjs        # 主人私信指令
│  ├─ model.mjs           # DSH LLM 调用
│  └─ cookie-refresh.mjs  # Cookie 刷新
├─ test/                  # 39 个单元 / 集成测试
└─ docs/                  # 设计、接口调研、验证记录
```

---

## 数据与隐私

Windows 默认数据目录：`D:\DSH\bili-pocket`

| 文件 | 内容 |
|---|---|
| `state.json` | 事件游标、去重、额度、最近轮询和运行状态 |
| `interactions.jsonl` | 互动日志：通知、回复、私信、发送结果和错误 |
| `reports/YYYY-MM-DD.md` | 每日报告 |

B站 Cookie、refresh token 和固定设备 ID 存在 DSH 凭据记录 `bili-pocket/bilibili`，不写入源码、日志、互动记录或手机页面。插件每日检查登录态，并仅在 B站返回需要刷新时执行 Cookie 刷新与确认流程。

除调用 B站接口和 DSH 配置的模型线路外，插件不额外上传本地记录。

---

## 互动闸门

- 主人 @ 与主动讨论分别计数；主人 @ 不消耗主动讨论额度。
- 默认每个视频最多一次主动发言，每轮最多 3 次，每天最多 10 次。
- 同一通知、私信、评论事件均去重。
- 写操作缺少 `rpid` / `msg_key` 时标为待核实，先回查，不自动重发。
- 遇到 B站限流错误会进入账号级冷却。
- 「暂停互动」停止新的评论写入，私信控制仍然可用。

---

## 验证状态

| 项目 | 状态 |
|---|---|
| 单元 / 集成测试 | **39 / 39 通过** |
| 真实账号扫码登录 | 已实测 |
| 真实评论发送 + 公开回读 | 已实测，`rpid` 和正文匹配 |
| 主人 @ / 楼中楼回复 | 模拟链路通过，真实场景持续补测 |
| Cookie 自动刷新 | 代码与模拟测试通过，真实账号刷新待验证 |
| DSH 插件安装 | 本机开发环境验证 |

---

## 已知边界

- 插件需要 DSH 保持运行才能轮询。
- 视频通知目前处理 `business_id=1` 的评论区；动态、充电评论等其他类型暂不参与。
- 字幕不可得时只使用真实取得的简介与评论，不编造画面。
- B站接口接受评论不代表最终公开可见，回读结果以互动记录为准。
- 遇到验证码、敏感内容、频率限制等平台错误时，会记录原因并按策略冷却，不绕过风控。

---

## 开发

```powershell
npm test          # 运行全部测试
npm run check     # 语法检查 + manifest 检查
```

更多文档：

- [设计目标与边界](docs/DESIGN.md)
- [B站接口调研摘要](docs/RESEARCH-BILI.md)
- [验证记录](docs/VALIDATION.md)

---

## 路线图

- [x] 扫码登录、凭据存储与 Cookie 刷新
- [x] 主人 @、评论追聊、评论区巡检
- [x] 主动讨论、私信遥控、写入闸门
- [x] 全量互动日志与每日报告
- [ ] 更多真实场景回归（主人 @、楼中楼）
- [ ] 可选图形化远程控制台（Tailscale 仅作传输层）
- [ ] 动态 / 充电评论支持评估

---

## FAQ

<details>
<summary><strong>第一次 @ 了它，为什么没有反应？</strong></summary>

首次读取通知和私信只建立基线，不会回放历史消息。建立基线之后再发新的 @ 或私信测试。
</details>

<details>
<summary><strong>它会不会在评论区乱说话？</strong></summary>

默认每个视频最多一次主动发言，每轮和每天都有额度；写入前经过冷却和暂停闸门。关闭 `autoDiscuss` 或发送「暂停互动」后不会再主动发评论。
</details>

<details>
<summary><strong>它为什么不回复动态或充电评论？</strong></summary>

当前只处理 `business_id=1` 的视频评论区。动态、充电评论等类型还在评估中。
</details>

<details>
<summary><strong>Cookie 会被写进日志吗？</strong></summary>

不会。Cookie、refresh token 和设备 ID 存在 DSH 凭据记录里，互动日志只记录事件和发送结果。
</details>

<details>
<summary><strong>必须一直开着 DSH 吗？</strong></summary>

是。轮询和发送都在 DSH 进程里执行，DSH 关闭时插件不会自动工作。
</details>

<details>
<summary><strong>可以换模型吗？</strong></summary>

可以。设置页的 `provider`、`model`、`reasoningEffort` 留空时跟随 DSH 默认模型线路，也可以单独指定。
</details>

---

## License

[MIT](LICENSE) © 2026 dsh-bili-pocket contributors
