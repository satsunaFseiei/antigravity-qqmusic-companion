---
name: qqmusic-companion
description: QQ音乐听歌与留评助手（Antigravity 原生插件）：扫码登录 QQ 音乐（QQ/微信/QQ音乐 App），按口味搜专辑和单曲、读歌词与热评、读取听歌口味基因、保存多个 @ 好友（支持单人 @ 与多人同时 @ 共同喜好交集分析）、支持推荐新专辑 / 重温收藏专辑 / Digger 淘碟（真小众高质量专辑挖掘）三模式与自定义时间点定时触发，并在低频直发与风控护栏下发表带真 @ 提醒的评论。当用户要求操控或接入 QQ 音乐、找专辑/找歌推荐、淘小众高质量冷门专辑、看热评、或在评论区留评时使用此技能。
---

# QQ音乐听歌与留评助手（Antigravity 插件）

本插件专为 **Antigravity** 使用，不依赖 DSH 或任何第三方宿主。底层基于预热的 `qqmusic-api-python` 虚拟环境，所有数据统一存放在 `~/.qqmusic-ai/`。

## 可视化控制面板（推荐优先使用）

本插件自带 Antigravity 原生 MCP App 控制面板（侧边栏 `+` 菜单和左侧全局栏均有「**QQ音乐控制台**」入口），包含右侧竖向图标导航栏 6 个页签：`概览`、`寻碟推荐`、`听歌日记`、`定时触发`、`扫码登录`、`系统设置`。

当用户希望：
- 打开控制板、直观管理设置/口味/@指定人/风控开关；
- 扫码登录 QQ 音乐（可直接看二维码并自动轮询）；
- 可视化搜专辑/单曲、读歌词与热评、低频直发评论、看听歌日记；
- 配置自定义时间点自动触发寻碟与留评；

请优先调用 MCP 工具 `open_qqmusic_panel`（可选参数 `tab`: `"overview" | "discover" | "diary" | "schedule" | "login" | "settings"`）。

## 统一 CLI 入口

```powershell
node "~/.gemini/config/plugins/qqmusic-companion/tools/qqm.mjs" <命令>
```

为简明起见，下文简写为 `qqm <命令>`。

## 核心工作流

### 1. 环境检查与扫码登录

1. 先检查状态：
   ```powershell
   qqm deps
   qqm traffic status
   ```
   若 `manualLock=true` 或 `paused=true`，**立即停手并向用户报告**，绝不重试。
2. 未登录或登录态过期时，询问用户偏好方式（推荐 `qq` / `wx` / `mobile`），然后生成二维码：
   ```powershell
   qqm login start --type qq
   ```
   返回 `{ ok, id, qrType, imagePath }`，二维码图片会保存到 `~/.qqmusic-ai/qr-latest.png`。
3. 把 `~/.qqmusic-ai/qr-latest.png` 拷贝到当前对话的 artifact 目录并在回复中展示（或用系统默认看图工具打开），请用户扫码确认（**建议先用小号测试**）。
4. 用户扫完后，轮询确认登录：
   ```powershell
   qqm login poll --id <id>
   ```
   - `status="waiting"`：尚未扫码，请提示用户扫码后再查；
   - `status="scanned"`：已扫码，提示用户在手机上点击确认；
   - `status="success"`：登录成功并已自动写入 `~/.qqmusic-ai/credentials.json`（**严禁读取或回显该文件内容**）。
   - 若用户取消，执行 `qqm login cancel --id <id>`。

### 2. 找专辑 / 找歌曲 / 深度推荐

1. 若已登录，可先看用户听歌基因与推荐：
   ```powershell
   qqm taste --num 15
   qqm recommend --kind guess --num 10
   qqm recommend --kind songlist --num 10
   ```
2. 按关键词搜专辑、歌曲、歌单或歌手（**优先推荐整张专辑时用 `--type album`**）：
   ```powershell
   qqm search --type album --keyword "城市流行" --num 8
   qqm search --type song --keyword "晴天" --num 8
   ```
   若用户开启 **Digger 淘碟模式** 或明确要**真正的小众高质量专辑**，请务必改用深度淘碟工具链，不要停留在 `search` 第一页热门结果：
   ```powershell
   # 从相似独立音乐人与深层分页量化筛碟（自动过滤评论 >800 的大众热门、评论 <3、曲目 <4、VA/翻唱/DJ 拼盘与已收藏）：
   qqm digger
   qqm digger --seed "Slowcore,Dream Pop" --artists "Galaxie 500" --max-comments 500 --min-tracks 6
   # 需要顺藤摸瓜找更多关联独立乐队与录音室专辑时：
   qqm singer-similar --keyword "乐队名" --num 10
   qqm singer-albums --mid <singerMid> --filter studio --num 15
   ```
3. 对挑出的 1–3 个候选做细读：
   ```powershell
   qqm album --id <albumMid或数字id> --songs 20
   qqm song --id <songMid或数字id>
   qqm comments --type album --id <数字bizId> --kind hot --num 10
   ```
4. 向用户呈现推荐时，列出**名称 + 歌手 + 发行时间/风格 + 具体推荐理由（编曲/歌词/听感亮点）+ H5 链接**，避免空洞套话。
5. 如用户希望记录本次听歌/荐碟体验，或准备写推荐/评论前，**务必先执行 `qqm persona` 读取 `~/.qqmusic-ai/persona.md`**：若存在专属乐评人设，撰写公开日记与评论正文时必须严格遵循人设语气、篇幅与结尾专属标签/署名规则，再写入本地日记：
   ```powershell
   qqm persona
   qqm diary append --kind public --text "..."
   qqm diary append --kind private --text "..."
   ```
   回看历史：`qqm diary read --kind public --tail 2000`。

### 3. 在评论区留评（低频直发 + 硬风控护栏）

`config.json` 固定为 `direct` 低频直发模式，受每日上限 `3` 条、同一目标 `30` 天去重、写操作冷却 `180` 秒（硬下限 `60` 秒）、防重复写与风控熔断保护。**每次起草评论前请先确保已通过 `qqm persona` 读取专属乐评人设**；若人设要求精简克制或结尾加专属标签/署名，务必完整体现在 `--content` 中（结尾标记请用自然词句如「整专已听。」，避免使用 `[xxx · YYYY-MM-DD]` 方括号日期模板以免触发平台机审仅自己可见）。

```powershell
# 先读取人设约束：
qqm persona
# 干跑预览（不发网络请求，确认拼接后的 @昵称 文本）：
qqm comment --type album --id <数字bizId> --mid <mid> --title "专辑名" --content "按人设语气写的真诚评论 + 专属标签"
# 真正发表（自动附带已启用的 @指定人）：
qqm comment --type album --id <数字bizId> --mid <mid> --title "专辑名" --content "按人设语气写的真诚评论 + 专属标签" --go
# 巡检我发过评论下的新子评论（仅回复满足 reply 规则的用户与轮次）：
qqm replies-scan --limit 8
# 盖楼回复某条评论（受 reply.enabled、每日回复上限、单条去重与同楼层轮次上限保护）：
qqm comment --type song --id <数字bizId> --reply-id <目标CmId> --root-id <根CmId> --reply-nick "昵称" --content "真诚的回复" --go
# 真人语感学习（从 @ 好友已同步收藏专辑评论区限流抽样，去 AI 味，并可同时提取保存评论区配图）：
qqm style learn --albums 10 --per-album 15 [--no-images]
qqm style show
qqm style prompt
qqm style summary --text "像深夜随手打的短句，只抓一个听感瞬间"
# 管理评论区配图库并在发评/回复时附带图片（注：带图需账号评论学分 ≥100，返回 20013 则说明暂未解锁）：
qqm style images list | add --file <本地图片路径> | add --url <QQ音乐评论图片URL> | remove --id <图片ID> | upload --id <图片ID>
qqm comment --type song --id <数字bizId> --content "真好听" --image <图片ID或本地路径> --go
```

### 4. 管理多个 `@` 指定人、共同喜好分析与三模式（推荐新专辑 / 重温收藏 / Digger 淘碟）

支持在名录（`config.mention.targets`）中保存多个好友档案：
- 勾选 **1 人** 时：单人 `@` 与单人口味/收藏避坑；
- 勾选 **2 人及以上** 时：自动附带多条真 `@`（`AtList`），并自动计算多人 **共同喜好交集**（共同风格、共同常听歌手、共同收藏专辑与合并避雷；若无直接交集则参考并集探索）。

```powershell
# 查看 @ 好友名录与当前勾选状态
qqm mention list
# 添加或更新好友到名录（加 --select 可直接勾选参与 @）
qqm mention add --name "好友昵称" --uid "<encryptUin>" --select
# 指定本次要 @ 的成员（支持单人 ID、逗号分隔多人 ID、all 全选、none 清空）
qqm mention select <id1,id2|all|none>
# 分析已勾选（或指定 --ids）多人的共同喜好交集
qqm mention analyze
# 从名录删除指定好友
qqm mention remove --id <targetId>

# 查看指定用户公开收藏专辑（不传 --euin 时默认取当前选中的第一位有 uid 的对象）
qqm user-albums --page 1 --num 30
# 同步收藏专辑：传 --id/--euin 同步单人；不传则依次同步所有已勾选且有 encryptUin 的好友（支持 0 / N / all）
qqm mention-sync --limit 30
qqm mention-sync --id <targetId> --limit 30
# 切换互动模式：discover_new（推荐新专辑）、revisit_fav（重温收藏专辑）或 digger（Digger 真小众高质量淘碟）
qqm config set --key mention.taste.recommendMode --value digger
```

### 5. 自定义时间点触发（同步 Antigravity 定时自动化）

```powershell
# 查看当前定时 Cron 与自包含指令预览
qqm schedule show
# 同步写入 ~/.gemini/config/sidecars/qqmusic-companion-schedule/sidecar.json（默认禁用，需用户手动开启）
qqm schedule sync
```

### 6. 配置与风控查询

```powershell
qqm config get
qqm config set --key comment.dailyLimit --value 3
# 查看或更新专属乐评人设（~/.qqmusic-ai/persona.md）：
qqm persona
qqm persona set --text "冷静克制的乐评腔调，结尾附专属标签"
# 配置单个 @ 指定人（兼容旧命令，或改用 qqm mention add/select 管理多人名录）：
qqm config set --key mention.enabled --value true
qqm config set --key mention.name --value "昵称"
qqm config set --key mention.uid --value "<encryptUin>"
qqm config set --key mention.position --value prefix
qqm traffic status
# 仅在用户确认已人工处理完验证码或限制后解锁：
qqm traffic resume --go
```

## 定时自动逛歌（可选）

如果用户希望每天固定时间自动去 QQ 音乐找专辑、写推荐日记并低频留评，可直接在控制台「定时触发」页签配置，或使用 Antigravity 原生 `/schedule`（读取 `automation` 技能）创建一个定时任务来调用本技能。

## 安全与风控铁律

- **绝不尝试绕过** `verifyUrl`、滑块、验证码或任何反爬校验；遇到 `QQM_MANUAL_LOCK` / `QQM_RATE_LIMITED` / `verifyUrl` 立刻停止后续请求并把链接/原因如实交给用户处理。
- **严禁读取、打印或拼接** `~/.qqmusic-ai/credentials.json` 中的任何密钥字段（`musickey`、`refresh_key`、`access_token` 等）。
- **克制发评**：宁可不发也不要为了凑数发空洞评论；严格遵守每日上限、30 天去重、写冷却与风控熔断保护。
