# B站接口调研摘要

来源快照：`D:\应用\_tmp\downloads\bili-api-research-20261204-0004\`。未执行真实账号写操作。

## 登录与账号

- QR：`GET https://passport.bilibili.com/x/passport-login/web/qrcode/generate`；轮询 `.../web/qrcode/poll?qrcode_key=...`。
- `data.code`：86101 未扫、86090 待确认、86038 过期、0 成功；顶层 code=0 不是扫码完成。
- 保存 Set-Cookie 的 SESSDATA、bili_jct、DedeUserID、buvid3，另存 `data.refresh_token`；`data.url` 含凭据，不进日志。
- 设备 Cookie：`GET https://api.bilibili.com/x/frontend/finger/spi` → `b_3/b_4`。
- 账号核验：`GET https://api.bilibili.com/x/web-interface/nav`，要求 `data.isLogin=true`，以 mid 为 UID。
- Cookie 刷新端点：`cookie/info` → correspond RSA-OAEP-SHA256 → `cookie/refresh` → `confirm/refresh`。已在 `lib/cookie-refresh.mjs` 实现并完成模拟测试，尚未对真实账号执行刷新。

## @ 与回复

- `GET https://api.bilibili.com/x/msgfeed/at`：游标 `id + at_time`。
- `GET https://api.bilibili.com/x/msgfeed/reply`：游标 `id + reply_time`。
- 条目字段：`user.mid/nickname`、`business_id`（视频=1）、`subject_id`（aid）、`root_id`、`source_id`（当前 rpid）、`source_content`、`uri`。
- 回复定位：`parent=source_id`；root 优先 root_id，顶层则 root=parent=source_id。
- 首次只建基线；按 kind:id 与 rpid 去重；同秒多条不能只靠时间。

## 私信

- 会话：`api.vc.bilibili.com/session_svr/v1/session_svr/get_sessions`。
- 历史：`api.vc.bilibili.com/svr_sync/v1/svr_sync/fetch_session_msgs?talker_id=UID&session_type=1&size=20`。
- 消息新到旧；msg_type=1 时 content JSON 的 content 是正文；按 msg_key/msg_seqno 去重，跳过 sender_uid=self。
- 发送：`POST api.vc.bilibili.com/web_im/v1/web_im/send_msg`；查询做 WBI（w_sender_uid/w_receiver_id/w_dev_id），表单含 msg[...]、csrf 和 csrf_token。
- deviceId 每账号固定；成功必须拿 data.msg_key；正文 2000 字节；缺 msg_key 记 unconfirmed，不自动重发。

## 评论与视频

- 最新评论首选 WBI：`/x/v2/reply/wbi/main`，参数 type=1、oid=aid、mode=2、ps、plat=1、web_location=1315875、pagination_str={"offset":""}。
- 楼中楼：`/x/v2/reply/reply?type=1&oid=aid&root=ROOT&pn=1&ps=20&nohot=1`。
- 发表：`POST /x/v2/reply/add`；表单 type=1、oid、message、plat=1、csrf、csrf_token、ordering=heat、jsonp=jsonp、gaia_source=main_web、statistics。
- 回复一级：root=parent=目标 rpid；回复楼中楼：root=楼根、parent=当前目标。
- code=0 仅表示平台接受；成功取 rpid_str，再回读评论状态，公开可见另行核实。
- 视频：`/x/web-interface/view`；字幕优先 `/x/player/wbi/v2` WBI 签名，subtitle_url 立即完整下载。
- 大整数（msg_key、通知 ID 等）使用 *_str 或 JSON 解析前保护；列表字段均可为 null。

## 熔断

- -352/-412/-509/-799、HTTP 412/429：保留游标并账号级冷却。
- -111：CSRF 与 SESSDATA 不匹配。
- 评论 12015/12016/12025/12035/12051：验证码/敏感内容/过长/黑名单/重复。
- 私信 21007/21015/21020：过长/未绑手机/频率。
- 写操作超时、非 JSON、缺 rpid/msg_key：unknown/unconfirmed，先只读回查。
