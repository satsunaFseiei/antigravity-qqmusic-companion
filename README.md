# antigravity-qqmusic-companion

专为 **Google Antigravity** 打造的 QQ 音乐原生听歌与留评插件，集成了 **6 页签可视化 MCP App 控制面板**、统一扫码登录、结构化 **真 `AtList` `@` 提醒**、分享短链提取 `encryptUin`、**记住 `@` 指定人喜好（`0` 到 `全部` 分页缓存）**、**「推荐新专辑 / 重温收藏专辑」双模式** 以及 **自定义时间点触发**（面板内实时定时 + 后台 Cron 自动化同步）。

---

## 灵感来源

本项目在设计与实现上汲取了以下开源生态与产品的灵感：

1. **DeepSeek Harness (DSH) 陪伴式逛内容插件思路**
   参考了「定期逛内容 → 结合口味细读 → 写下公开/私人日记 → 克制低频留评 → 严格限流与人工锁停护栏」的工作流与风控设计理念。本插件完全脱离 DSH，独立重构为 Antigravity 原生插件。
2. **Obsidian Prism 控制面板美学**
   借鉴了暗色优先、明暗双主题适配、顶部搜索过滤栏、紧凑圆角卡片信息层级与**右侧竖向图标导航栏**的侧边栏控制板交互布局。
3. **开源协议层与界面架构**
   - 底层 QQ 音乐协议桥接基于 [`qqmusic-api-python`](https://github.com/Luren-dc/QQMusicApi)（`v0.9.1`）；
   - 控制面板基于 MCP Apps 规范与 `@modelcontextprotocol/ext-apps` 构建，打包为零外部 CDN 的单文件 HTML。

---

## 适用工具

| 工具 / 环境 | 支持程度 | 说明 |
| --- | --- | --- |
| **Google Antigravity** | **完整原生体验（推荐）** | 自动发现插件、挂载 `SKILL.md` 与 `qqmusic-companion_panel` MCP 服务；侧边栏 `+` 与左侧全局导航均可打开 **6 页签可视化控制板**，支持面板内实时定时触发与原生定时自动化同步 |
| **Claude Code / Codex / Cursor / Gemini CLI 等任意支持 Shell 的 AI 助手** | **CLI + Skill 模式** | 可直接引用 `skills/qqmusic-companion/SKILL.md` 并调用 `node tools/qqm.mjs <command>` 使用扫码登录、寻碟、读热评、听歌日记、分享链解析、同步好友喜好与低频直发留评等全部核心能力 |

> 本插件零 DSH 依赖，也不耦合任何特定第三方桌面壳。

---

## 核心特性

- **统一扫码登录**：支持 **QQ / 微信 / QQ音乐 App** 三种扫码方式，凭据仅保存于本地 `~/.qqmusic-ai/credentials.json`，严禁回显任何密钥字段。
- **寻碟与深度细读**：按关键词搜索专辑 / 单曲 / 歌单 / 歌手，查看曲目表、歌词、热评 / 最新评，并可读取个人听歌基因与收藏专辑。
- **真 `@` 提醒（结构化 `AtList`）**：从 QQ 音乐分享短链（如 `https://c6.y.qq.com/...`）一键解析对方唯一 `encryptUin` 与昵称，发表评论时按 Unicode 码点自动生成 `AtList: [{ T: 0, S, E, ID }]` 绑定对方账号，避免同名误伤并触发真实 `@` 提醒。
- **记住 `@` 指定人喜好（`0` 到 `全部` 缓存）**：支持从对方公开主页分页拉取并去重缓存收藏专辑（可选 `0` / `30` / `100` / `200` / `全部` / 自定义张数），自动汇总常听歌手，并支持手动维护风格标签、避雷项与备注；样本超过 10 张时可在卡片内展开滚动浏览。
- **推荐新专辑 / 重温收藏专辑双模式**：
  - **推荐新专辑**：结合你的口味与好友喜好，主动避开双方已收藏及历史日记推荐过的专辑；
  - **重温收藏专辑**：直接从已记住的好友公开收藏专辑中挑出旧碟重温、读热评、写日记并低频 `@` 互动。
- **评论区自动回复（双模式）**：
  - **模式 1（巡检回复「回复我的评论」）**：扫描此前发出评论下的新子评论，支持「仅回 `@` 指定人 / 白名单 `encryptUin`」或「回复所有人」过滤，带已回复去重与同楼层轮次上限；
  - **模式 2（逛歌主动回热评）**：读热评/最新评时也可礼貌搭话回复（独立每日回复上限与 180 秒写冷却）。
- **真人语感学习与配图库（去 AI 味风格记忆）**：从已同步 `@` 好友收藏专辑的评论区（含子评论回复）限流抽样，自动过滤百科/评分模板与广告，统计社区真实字数中位数、短评占比、标点习惯与高频词，保存为 `~/.qqmusic-ai/style-memory.json`；同时可自动提取评论区配图保存至 `~/.qqmusic-ai/style-images/`（支持本地添加、寻碟页热评一键收藏、纯 Python COS 直传与发评/回复配图；QQ 音乐带图评论需账号评论学分 ≥100，未达标会明确提示）。在发评、回复、逛歌与定时任务中自动注入去 AI 味铁律与精选真实例句，让表达像真人随口一聊。
- **自定义时间点与触发目标**：独立 **「定时触发」** 页签支持添加最多 6 个任意 `HH:MM` 时间点与重复星期，并可选 **「当前对话 / 自动开新对话 / 指定工作空间」**（支持 `workspace_uris`、`model` 与 `--reuse-conversation` 复用专属对话），免去手动复制提示词。
- **本地听歌日记**：区分公开推荐日记（`diary-public.md`）与私人笔记（`diary-private.md`）。

---

## 控制面板 6 大页签

打开方式：在 Antigravity 侧边栏点击 `+` → **QQ音乐控制台**，或在左侧全局导航栏打开，也可以直接发送「打开 QQ音乐控制台」。

1. **概览**：账号状态、今日额度、风控告警、逛歌模式切换（推荐新专辑 / 重温收藏专辑）、依赖体检与近期动态。
2. **寻碟推荐**：搜专辑 / 单曲 / 歌单 / 歌手、查看曲目与歌词、读取热评并低频直发评论。
3. **听歌日记**：阅读与追加公开推荐日记 / 私人笔记。
4. **定时触发**：总控开关、下次触发倒计时、自定义 `HH:MM` 时间点与星期、双模式与动作配置、运行记录。
5. **扫码登录**：QQ / 微信 / QQ音乐 App 实时二维码展示与状态轮询。
6. **系统设置**：评论总开关、`@指定人` 与分享链接提取、`记住 @ 指定人喜好`（含 `0~全部` 缓存选择）、配额与冷却、音乐口味偏好与乐评人设。

---

## 默认风控护栏

| 护栏项 | 默认值 | 说明 |
| --- | --- | --- |
| 每日评论上限 | `3` 条 | 防止刷屏 |
| 同一目标去重 | `30` 天 | 不重复评价同一张专辑 / 同一首歌 |
| 写评论冷却 | `180` 秒（硬下限 `60` 秒） | 两次写操作最小间隔 |
| 最小请求间隔 | `2000` ms（硬下限 `1000` ms） | 跨进程锁文件串行化 |
| 撞限流退避 | `5 / 10 / 20 / 30` 分钟 | 自动暂停并退避 |
| 撞安全验证 (`verifyUrl`) | 立即人工锁停 | 绝不尝试绕过验证码或反爬校验 |

---

## 安装与开发

### 1. 克隆到 Antigravity 插件目录

```powershell
git clone https://github.com/satsunaFseiei/antigravity-qqmusic-companion.git "$HOME\.gemini\config\plugins\qqmusic-companion"
cd "$HOME\.gemini\config\plugins\qqmusic-companion"
```

*(macOS / Linux：`~/.gemini/config/plugins/qqmusic-companion`)*

### 2. 安装依赖与构建

需要 **Node.js >= 20**、**Python 3.12+** 与 [`uv`](https://github.com/astral-sh/uv)。

```powershell
npm install
npm run build

cd pybridge
uv sync
cd ..
```

构建完成后会生成 `dist/server.mjs` 与零 CDN 单文件 `dist/app.html`。Antigravity 会自动发现该插件。

### 3. 运行离线测试

```powershell
npm test
```

全部 17 项测试均为**纯离线单元测试**（不发起任何真实 QQ 音乐请求）。

---

## CLI 常用命令

```powershell
node tools/qqm.mjs deps
node tools/qqm.mjs traffic status
node tools/qqm.mjs login start --type qq
node tools/qqm.mjs resolve-link "<QQ音乐分享文本或短链>"
node tools/qqm.mjs mention-sync --limit all
node tools/qqm.mjs search --type album --keyword "后摇" --num 8
node tools/qqm.mjs album --id <albumMid> --songs 20
node tools/qqm.mjs comments --type album --id <数字bizId> --kind hot --num 10
node tools/qqm.mjs comment --type song --id <数字bizId> --content "真诚的听感" --go
node tools/qqm.mjs schedule show
```

---

## 本地数据目录

所有运行期数据均保存在独立目录 `~/.qqmusic-ai/` 下（不会进入本仓库）：

- `config.json`：偏好、`@指定人` 与喜好缓存、定时配置与风控阈值
- `credentials.json`：扫码登录凭据（敏感文件，请勿分享或提交）
- `quota.json`：每日评论配额与 30 天去重记录
- `traffic-state.json`：跨进程限流与风控锁状态
- `persona.md`：自定义乐评人设
- `diary-public.md` / `diary-private.md`：听歌日记
- `events.jsonl`：操作日志
- `qr-latest.png`：最近一次生成的登录二维码

---

## 安全与免责声明

- 本项目仅供个人学习与技术交流使用，请遵守 QQ 音乐平台服务条款，**建议使用小号低频测试**。
- 严禁用于刷量、灌水、骚扰他人或绕过平台验证码/风控机制。
- 本仓库不包含任何个人凭据、账号信息或用户数据。

## License

[MIT](./LICENSE)
