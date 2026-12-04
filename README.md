# 口袋鱼塘 · B站大肥鱼

`dsh-bili-pocket` 是一个 DeepSeek Harness（DSH）插件：让绑定 B站账号的大肥鱼真正参与评论区，而不只是生成摘要。

> 当前版本：0.1.0，开发验证阶段。真实账号的互动测试需要使用者扫码后进行。

## 核心能力

- **主人 @ 优先回答**：读取 @ 通知、视频信息和楼层上下文，用正确的 `root/parent` 回到原楼层。
- **连续追聊**：同时监听评论回复，后续对话沿用当前话题；巡检自己的讨论楼层，通知漏报时也能补接。
- **评论区巡检**：对看过和讨论过的视频读取最新评论，按主人 UID、@ 文本和 members 关联识别；与通知队列按 rpid 跨通道去重。
- **主动参与讨论**：刷视频后阅读评论，优先回复有内容的问题或观点；没有合适楼层时可发新评论。
- **私信遥控**：主人用 B站私信暂停、恢复、查状态、刷一轮、收日报和补充回复口径。
- **真实记录**：通知、模型正文、评论 rpid、私信 msg_key、失败和待核实状态均落本地。
- **DSH 工具**：搜索、读取、轮询、刷一轮、评论、暂停/恢复和主人私信均可在主 Session 调用。

## 安装

DSH 0.2.2-rc.3，Node.js 22 或更新版本。

### GitHub

```powershell
dsh plugin --profile desktop add github:Tong-yu-ha/dsh-bili-pocket
```

### 本地源码

```powershell
dsh plugin --profile desktop add "link:<插件源码目录的绝对路径>"
```

安装后重启 DSH，打开 **设置 → 口袋鱼塘**。

## 第一次使用

1. 在设置页点击「扫码登录」，用手机 B站扫码并确认。
2. 在「主人 UID」填写你的数字 UID，保存设置。
3. 保持「主人 @ 自动回答」和「主人私信遥控」开启。
4. 点「立即检查 @ / 私信」建立首次基线。
5. 在任意视频评论区 @ 绑定的账号，或私信发送 `状态`。

**首次读取通知和私信只建立基线，不回放历史消息。** 建立基线之后再发新的 @ 或私信进行测试。

## 私信指令

```text
暂停互动
恢复互动
状态
刷一轮 人工智能
今天看了什么
把日报发我
补充指令：以后回复短一点
帮助
```

其他文字会作为普通私信聊天。控制命令只认设置中绑定的主人 UID。

## 互动闸门

- 主人 @ 与主动讨论分别计数；主人 @ 不消耗主动讨论额度。
- 默认每个视频最多一次主动发言，每轮最多 3 次，每天最多 10 次。
- 同一通知、私信、评论事件均去重。
- 写操作缺少 rpid/msg_key 时标为待核实，先回查，不自动重发。
- 遇到 B站限流错误会进入账号级冷却。
- 「暂停互动」停止新的评论写入，私信控制仍然可用。

## 数据与凭据

Windows 默认数据目录：`D:\DSH\bili-pocket`

- `state.json`：事件游标、去重、额度和运行状态。
- `interactions.jsonl`：互动日志。
- `reports/YYYY-MM-DD.md`：每日报告。

B站 Cookie、refresh token 和固定设备 ID 存在 DSH 凭据记录 `bili-pocket/bilibili`，不写入源码或互动日志。插件每日检查登录态，并仅在 B站返回需要刷新时执行 Cookie 刷新与确认流程。

## 模型

默认调用 DSH 当前的默认模型线路。也可以在设置页单独填写 provider、model 和 reasoning effort。

## Tailscale

核心功能不依赖 Tailscale。B站私信已经能完成远程控制和通知；Tailscale 仅作为后续可选图形管理页的私网传输方式。

## 开发

```powershell
node --test test/*.test.mjs
node scripts/check-manifest.mjs
node --check index.js
node --check client.js
```

仓库：<https://github.com/Tong-yu-ha/dsh-bili-pocket>

## 当前验证边界

插件需要 DSH 保持运行才能轮询。视频通知目前处理 `business_id=1` 的评论区；动态、充电评论等其他类型暂不参与。字幕不可得时只使用真实取得的简介与评论，不编造画面。B站接口接受评论不代表最终公开可见，回读结果以互动记录为准。

## License

MIT
