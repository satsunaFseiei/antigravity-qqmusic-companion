import fs from "node:fs/promises";
import fsSync from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import {
  CallToolRequestSchema,
  ListResourcesRequestSchema,
  ListToolsRequestSchema,
  ReadResourceRequestSchema,
} from "@modelcontextprotocol/sdk/types.js";
import {
  configPath,
  credentialsPath,
  dataDir,
  diaryPrivatePath,
  diaryPublicPath,
  logPath,
  personaPath,
  qrDirPath,
  qrImagePath,
} from "../tools/lib/paths.mjs";
import { applyMention, buildAtList, readConfig, sanitizeConfig, summarizeMentionAlbums, writeConfig } from "../tools/lib/config.mjs";
import { getScheduleMeta, syncScheduleSidecar } from "../tools/lib/schedule.mjs";
import { fetchMentionAlbumsPaginated, parseCacheLimit } from "../tools/lib/mention-sync.mjs";
import { resolvePythonBridge } from "../tools/lib/runtime.mjs";
import { PLUGIN_ROOT, runBridge } from "../tools/lib/bridge.mjs";
import { defaultTrafficGuard, TrafficError } from "../tools/lib/traffic.mjs";
import { canCommentTarget, recordComment, todayStats } from "../tools/lib/quota.mjs";
import { resolveShareLink } from "../tools/lib/share-link.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const APP_URI = "ui://qqmusic-companion/app.html";
const APP_MIME = "text/html;profile=mcp-app";
const VALID_TABS = new Set(["overview", "discover", "diary", "schedule", "login", "settings"]);

const OPEN_PANEL_META = {
  ui: { resourceUri: APP_URI },
  "com.google.antigravity/ui": {
    entrypoints: [
      { type: "aux_pane", title: "QQ音乐控制台", hideFloatingComposer: true },
      { type: "global", title: "QQ音乐控制台" },
    ],
  },
};

const APP_ONLY_META = {
  ui: { visibility: ["app"] },
};

const activeMobileWatchers = new Map();

function stopMobileWatcher(id) {
  const child = activeMobileWatchers.get(id);
  if (child) {
    try { child.kill(); } catch {}
    activeMobileWatchers.delete(id);
  }
}

function stopAllMobileWatchers() {
  for (const id of [...activeMobileWatchers.keys()]) stopMobileWatcher(id);
}

process.once("exit", stopAllMobileWatchers);
process.once("SIGINT", () => { stopAllMobileWatchers(); process.exit(0); });
process.once("SIGTERM", () => { stopAllMobileWatchers(); process.exit(0); });

function appendLog(entry) {
  try {
    fsSync.mkdirSync(path.dirname(logPath), { recursive: true });
    fsSync.appendFileSync(logPath, JSON.stringify({ at: new Date().toISOString(), ...entry }) + "\n", "utf8");
  } catch {}
}

function readCredentialStatus() {
  try {
    const raw = JSON.parse(fsSync.readFileSync(credentialsPath, "utf8"));
    const hasKey = Boolean(raw?.musickey);
    const nowSec = Math.floor(Date.now() / 1000);
    let expired = false;
    if (Number(raw?.expired_at) > 0) {
      expired = Number(raw.expired_at) <= nowSec;
    } else if (Number(raw?.musickey_create_time) > 0 && Number(raw?.key_expires_in) > 0) {
      expired = Number(raw.musickey_create_time) + Number(raw.key_expires_in) <= nowSec;
    } else if (!hasKey) {
      expired = true;
    }
    return {
      present: true,
      hasKey,
      musicid: Number(raw?.musicid || 0),
      loginType: Number(raw?.login_type ?? raw?.loginType ?? 0),
      expired,
    };
  } catch {
    return { present: false, hasKey: false, musicid: 0, loginType: 0, expired: true };
  }
}

function currentAccountKey() {
  const cs = readCredentialStatus();
  if (cs.musicid) return `qqm:${cs.musicid}`;
  const cfg = readConfig();
  if (cfg.self?.musicid) return `qqm:${cfg.self.musicid}`;
  return "anonymous";
}

function readTextSafe(filePath, maxTail = 16_000) {
  try {
    const text = fsSync.readFileSync(filePath, "utf8");
    return text.length > maxTail ? text.slice(-maxTail) : text;
  } catch {
    return "";
  }
}

function readRecentEvents(limit = 20) {
  try {
    const lines = fsSync.readFileSync(logPath, "utf8").trim().split(/\r?\n/).filter(Boolean);
    return lines
      .slice(-limit)
      .reverse()
      .map((line) => {
        try { return JSON.parse(line); } catch { return null; }
      })
      .filter(Boolean);
  } catch {
    return [];
  }
}

function inferH5Url(bizType, bizId, mid = "", explicitUrl = "") {
  if (explicitUrl) return String(explicitUrl);
  if (mid) {
    if (bizType === "album") return `https://i2.y.qq.com/a/album/${mid}`;
    if (bizType === "song") return `https://i2.y.qq.com/a/song/${mid}`;
  }
  if (bizType === "playlist" && bizId) return `https://i2.y.qq.com/a/playlist/${bizId}`;
  return "";
}

function buildStateSnapshot() {
  const config = readConfig();
  const credentials = readCredentialStatus();
  const traffic = defaultTrafficGuard.status(currentAccountKey());
  const quota = todayStats();
  const scheduleMeta = getScheduleMeta(config);
  return {
    version: "0.1.0",
    configPath,
    dataDir,
    config,
    scheduleMeta,
    account: config.self || { musicid: 0, name: "", encryptUin: "", loginType: 0 },
    credentials,
    traffic,
    quota,
    persona: readTextSafe(personaPath, 20_000),
    diaryPublic: readTextSafe(diaryPublicPath, 16_000),
    diaryPrivate: readTextSafe(diaryPrivatePath, 16_000),
    recentEvents: readRecentEvents(20),
  };
}

function qrSessionFile(id) {
  const safeId = String(id || "").replace(/[^a-zA-Z0-9_-]/g, "");
  return safeId ? path.join(qrDirPath, `${safeId}.json`) : "";
}

function formatResult(data, text = "ok") {
  return {
    content: [{ type: "text", text }],
    structuredContent: data,
  };
}

const TOOLS = [
  {
    name: "open_qqmusic_panel",
    title: "QQ音乐控制台",
    description:
      "在 Antigravity 侧边栏或全局导航打开 QQ 音乐控制面板，支持查看状态与风控、搜索专辑/歌曲并看歌词与热评、低频直发评论、阅读听歌日记、可视化扫码登录以及修改口味和风控设置。所有参数均可选。",
    inputSchema: {
      type: "object",
      properties: {
        tab: {
          type: "string",
          enum: ["overview", "discover", "diary", "schedule", "login", "settings"],
          description: "可选：打开后默认切换到的标签页。",
        },
      },
      additionalProperties: false,
    },
    _meta: OPEN_PANEL_META,
  },
  {
    name: "app_get_state",
    title: "获取控制台状态",
    description: "供 QQ 音乐控制台 UI 内部调用：读取配置、脱敏登录态、风控、配额、人设与日记。",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
    _meta: APP_ONLY_META,
  },
  {
    name: "app_save_config",
    title: "保存配置",
    description: "供控制台 UI 内部调用：校验并保存配置到 ~/.qqmusic-ai/config.json。",
    inputSchema: {
      type: "object",
      properties: {
        config: { type: "object" },
      },
      required: ["config"],
      additionalProperties: false,
    },
    _meta: APP_ONLY_META,
  },
  {
    name: "app_save_persona",
    title: "保存人设",
    description: "供控制台 UI 内部调用：保存 ~/.qqmusic-ai/persona.md。",
    inputSchema: {
      type: "object",
      properties: {
        text: { type: "string" },
      },
      required: ["text"],
      additionalProperties: false,
    },
    _meta: APP_ONLY_META,
  },
  {
    name: "app_deps",
    title: "环境体检",
    description: "供控制台 UI 内部调用：离线检查 Node、Python 桥接与 qqmusic-api-python 状态。",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
    _meta: APP_ONLY_META,
  },
  {
    name: "app_qr_start",
    title: "生成登录二维码",
    description: "供控制台 UI 内部调用：生成 QQ / 微信 / QQ音乐 App 登录二维码。",
    inputSchema: {
      type: "object",
      properties: {
        type: { type: "string", enum: ["qq", "wx", "mobile"] },
      },
      additionalProperties: false,
    },
    _meta: APP_ONLY_META,
  },
  {
    name: "app_qr_poll",
    title: "轮询登录二维码",
    description: "供控制台 UI 内部调用：检查扫码状态，成功后自动保存凭据。",
    inputSchema: {
      type: "object",
      properties: {
        id: { type: "string" },
      },
      required: ["id"],
      additionalProperties: false,
    },
    _meta: APP_ONLY_META,
  },
  {
    name: "app_qr_cancel",
    title: "取消二维码登录",
    description: "供控制台 UI 内部调用：取消当前二维码登录会话。",
    inputSchema: {
      type: "object",
      properties: {
        id: { type: "string" },
      },
      additionalProperties: false,
    },
    _meta: APP_ONLY_META,
  },
  {
    name: "app_whoami",
    title: "校验登录态",
    description: "供控制台 UI 内部调用：检查并按需刷新 QQ 音乐登录态。",
    inputSchema: {
      type: "object",
      properties: {
        refresh: { type: "boolean" },
      },
      additionalProperties: false,
    },
    _meta: APP_ONLY_META,
  },
  {
    name: "app_search",
    title: "搜索音乐",
    description: "供控制台 UI 内部调用：按关键词搜索专辑/单曲/歌单/歌手。",
    inputSchema: {
      type: "object",
      properties: {
        type: { type: "string", enum: ["album", "song", "songlist", "singer"] },
        keyword: { type: "string" },
        num: { type: "number" },
        page: { type: "number" },
      },
      required: ["keyword"],
      additionalProperties: false,
    },
    _meta: APP_ONLY_META,
  },
  {
    name: "app_recommend",
    title: "获取推荐",
    description: "供控制台 UI 内部调用：获取猜你喜欢 / 推荐歌单 / 新歌 / 雷达推荐。",
    inputSchema: {
      type: "object",
      properties: {
        kind: { type: "string", enum: ["guess", "songlist", "newsong", "radar", "home"] },
        num: { type: "number" },
      },
      additionalProperties: false,
    },
    _meta: APP_ONLY_META,
  },
  {
    name: "app_detail",
    title: "查看详情与热评",
    description: "供控制台 UI 内部调用：获取专辑曲目或歌曲歌词及热门评论。",
    inputSchema: {
      type: "object",
      properties: {
        kind: { type: "string", enum: ["album", "song"] },
        id: { type: "string" },
        bizId: { type: "number" },
      },
      required: ["kind", "id"],
      additionalProperties: false,
    },
    _meta: APP_ONLY_META,
  },
  {
    name: "app_comment_post",
    title: "发表评论",
    description: "供控制台 UI 内部调用：在配额、30天去重与风控保护下直接发表评论（自动附带已启用的 @指定人）。",
    inputSchema: {
      type: "object",
      properties: {
        bizType: { type: "string", enum: ["song", "album", "playlist"] },
        bizId: { type: "number" },
        title: { type: "string" },
        content: { type: "string" },
        replyId: { type: "string" },
      },
      required: ["bizId", "content"],
      additionalProperties: false,
    },
    _meta: APP_ONLY_META,
  },
  {
    name: "app_diary_append",
    title: "写入听歌日记",
    description: "供控制台 UI 内部调用：追加一条公开或私人听歌日记。",
    inputSchema: {
      type: "object",
      properties: {
        kind: { type: "string", enum: ["public", "private"] },
        text: { type: "string" },
      },
      required: ["text"],
      additionalProperties: false,
    },
    _meta: APP_ONLY_META,
  },
  {
    name: "app_resolve_share_link",
    title: "解析分享链接提取 encryptUin",
    description: "供控制台 UI 内部调用：从 QQ 音乐分享文本或短链中解析对方唯一的 encryptUin 与昵称。",
    inputSchema: {
      type: "object",
      properties: {
        text: { type: "string" },
      },
      required: ["text"],
      additionalProperties: false,
    },
    _meta: APP_ONLY_META,
  },
  {
    name: "app_sync_mention_taste",
    title: "同步 @ 指定人公开收藏专辑喜好",
    description: "供控制台 UI 内部调用：拉取对方公开收藏专辑并记住喜好摘要与样本（limit: 0=清空缓存, -1=全部, 1..2000=指定张数）。",
    inputSchema: {
      type: "object",
      properties: {
        euin: { type: "string" },
        num: { type: "number" },
        limit: { type: "number" },
      },
      additionalProperties: false,
    },
    _meta: APP_ONLY_META,
  },
  {
    name: "app_save_schedule",
    title: "保存并同步自定义定时触发",
    description: "供控制台 UI 内部调用：保存自定义时间点/星期/模式到配置并同步生成 Antigravity 定时自动化 sidecar.json（不自动启用）。",
    inputSchema: {
      type: "object",
      properties: {
        schedule: { type: "object" },
      },
      required: ["schedule"],
      additionalProperties: false,
    },
    _meta: APP_ONLY_META,
  },
  {
    name: "app_claim_schedule_slot",
    title: "认领定时触发时间槽（防重复）",
    description: "供控制台 UI 内部调用：防止同一分钟内重复自动触发。",
    inputSchema: {
      type: "object",
      properties: {
        slot: { type: "string" },
      },
      required: ["slot"],
      additionalProperties: false,
    },
    _meta: APP_ONLY_META,
  },
  {
    name: "app_traffic_resume",
    title: "解除风控锁",
    description: "供控制台 UI 内部调用：在用户人工处理后解除限流暂停或安全验证锁停。",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
    _meta: APP_ONLY_META,
  },
];

function createServer() {
  const server = new Server(
    { name: "qqmusic-companion-panel", version: "0.1.0" },
    { capabilities: { tools: {}, resources: {} } },
  );

  server.setRequestHandler(ListResourcesRequestSchema, async () => ({
    resources: [
      {
        uri: APP_URI,
        name: "QQ音乐控制台界面",
        description: "QQ 音乐听歌、待审草稿、寻碟、日记、扫码登录与风控设置面板",
        mimeType: APP_MIME,
        _meta: { ui: { prefersBorder: false } },
      },
    ],
  }));

  server.setRequestHandler(ReadResourceRequestSchema, async (req) => {
    if (req.params.uri !== APP_URI) {
      throw new Error(`Unknown resource URI: ${req.params.uri}`);
    }
    const htmlPath = process.env.QQMUSIC_APP_HTML || path.join(PLUGIN_ROOT, "dist", "app.html");
    const html = await fs.readFile(htmlPath, "utf-8");
    return {
      contents: [
        {
          uri: APP_URI,
          mimeType: APP_MIME,
          text: html,
          _meta: { ui: { prefersBorder: false } },
        },
      ],
    };
  });

  server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: TOOLS }));

  server.setRequestHandler(CallToolRequestSchema, async (req) => {
    const { name, arguments: args = {} } = req.params;
    const acct = currentAccountKey();

    try {
      if (name === "open_qqmusic_panel") {
        const snap = buildStateSnapshot();
        const initialTab = VALID_TABS.has(args.tab) ? args.tab : "overview";
        const acctLabel = snap.account?.musicid ? `${snap.account.name}（${snap.account.musicid}）` : "尚未扫码登录";
        const summary = `已打开 QQ音乐控制台（账号：${acctLabel} · 今日已发 ${snap.quota.commentsToday}/${snap.config.comment.dailyLimit} · 风控${snap.traffic.manualLock ? "人工锁停" : snap.traffic.paused ? "限流暂停" : "正常"}）。`;
        return formatResult({ initialTab, ...snap }, summary);
      }

      if (name === "app_get_state") {
        return formatResult(buildStateSnapshot());
      }

      if (name === "app_save_config") {
        const cur = readConfig();
        const incomingMention = args.config?.mention || {};
        const next = sanitizeConfig({
          ...cur,
          ...(args.config || {}),
          preferences: { ...cur.preferences, ...(args.config?.preferences || {}) },
          comment: { ...cur.comment, ...(args.config?.comment || {}) },
          mention: {
            ...cur.mention,
            ...incomingMention,
            taste: {
              ...(cur.mention?.taste || {}),
              ...(incomingMention.taste || {}),
            },
          },
          schedule: { ...cur.schedule, ...(args.config?.schedule || {}) },
          risk: { ...cur.risk, ...(args.config?.risk || {}) },
          self: cur.self, // account metadata is managed by login flow only
        });
        writeConfig(next);
        appendLog({ kind: "config-saved", note: `mode=${next.comment.mode}, limit=${next.comment.dailyLimit}` });
        const warns = [];
        if (next.comment.mode === "direct") warns.push("已开启低频直发模式，请留意小号安全。");
        if (next.comment.dailyLimit > 5) warns.push("每日上限 > 5，可能触发平台风控。");
        return formatResult({ ok: true, config: next, scheduleMeta: getScheduleMeta(next), warn: warns.join(" ") || null });
      }

      if (name === "app_save_persona") {
        const text = String(args.text ?? "");
        if (text.length > 20_000) return formatResult({ ok: false, error: "人设正文超过 20000 字上限" });
        await fs.mkdir(path.dirname(personaPath), { recursive: true });
        await fs.writeFile(personaPath, text, "utf8");
        try { fsSync.chmodSync(personaPath, 0o600); } catch {}
        return formatResult({ ok: true, bytes: Buffer.byteLength(text, "utf8") });
      }

      if (name === "app_deps") {
        const bridgeInfo = resolvePythonBridge(PLUGIN_ROOT);
        const py = await runBridge("deps", []);
        const items = [
          { name: "Node 运行时", ok: true, detail: process.version },
          { name: "Python 桥接", ok: fsSync.existsSync(bridgeInfo.script), detail: `${bridgeInfo.mode} · ${bridgeInfo.command}` },
          py.ok
            ? { name: "qqmusic-api-python", ok: true, detail: `v${py.qqmusicApiVersion} (Python ${py.python})` }
            : { name: "qqmusic-api-python", ok: false, detail: py.error || "桥接异常" },
          py.ok && py.credential?.present && py.credential?.valid
            ? { name: "QQ音乐登录态", ok: !py.credential.expired, detail: `musicid ${py.credential.musicid}${py.credential.expired ? " · 需刷新" : " · 有效"}` }
            : { name: "QQ音乐登录态", ok: false, detail: "尚未扫码登录" },
          { name: "数据目录", ok: true, detail: dataDir },
        ];
        const runtimeOk = items.filter((i) => i.name !== "QQ音乐登录态").every((i) => i.ok);
        return formatResult({ ok: items.every((i) => i.ok), runtimeOk, items });
      }

      if (name === "app_qr_start") {
        const qrType = ["qq", "wx", "mobile"].includes(args.type) ? args.type : "qq";
        stopAllMobileWatchers();
        const res = await runBridge("qr-start", ["--type", qrType, "--with-data-url"]);
        if (!res.ok) return formatResult(res);
        if (qrType === "mobile") {
          const bridge = resolvePythonBridge(PLUGIN_ROOT);
          const watchArgs = [
            ...bridge.prefixArgs,
            "--cred-file", credentialsPath,
            "--qr-dir", qrDirPath,
            "--qr-image", qrImagePath,
            "qr-mobile-watch",
            "--id", res.id,
            "--timeout", "180",
          ];
          const child = spawn(bridge.command, watchArgs, {
            env: { ...process.env, PYTHONIOENCODING: "utf-8", PYTHONUTF8: "1", QQM_AI_DATA_DIR: dataDir },
            stdio: "ignore",
            windowsHide: true,
          });
          activeMobileWatchers.set(res.id, child);
          child.on("exit", () => {
            if (activeMobileWatchers.get(res.id) === child) activeMobileWatchers.delete(res.id);
          });
        }
        return formatResult(res);
      }

      if (name === "app_qr_poll") {
        const id = String(args.id || "");
        const sf = qrSessionFile(id);
        if (!sf || !fsSync.existsSync(sf)) {
          return formatResult({ ok: false, id, status: "expired", error: "二维码会话已失效，请重新生成。" });
        }
        const rawSession = JSON.parse(fsSync.readFileSync(sf, "utf8"));
        if (rawSession.qrType === "mobile") {
          const status = String(rawSession.status || "waiting");
          if (status === "success" && rawSession.account) {
            stopMobileWatcher(id);
            const cur = readConfig();
            writeConfig({ ...cur, self: rawSession.account });
            appendLog({ kind: "login-success", note: `${rawSession.account.name} (${rawSession.account.musicid})` });
            try { fsSync.unlinkSync(sf); } catch {}
            return formatResult({ ok: true, id, qrType: "mobile", status: "success", account: rawSession.account });
          }
          if (["expired", "refused", "error"].includes(status)) {
            stopMobileWatcher(id);
            try { fsSync.unlinkSync(sf); } catch {}
          }
          return formatResult({ ok: status !== "error", id, qrType: "mobile", status, error: rawSession.error || null });
        }

        const cfg = readConfig();
        const pollArgs = ["--id", id];
        const res = await runBridge("qr-poll", pollArgs);
        if (res.status === "success" && res.account) {
          writeConfig({ ...cfg, self: res.account });
          appendLog({ kind: "login-success", note: `${res.account.name} (${res.account.musicid})` });
        }
        return formatResult(res);
      }

      if (name === "app_qr_cancel") {
        const id = String(args.id || "");
        if (id) {
          stopMobileWatcher(id);
          await runBridge("qr-cancel", ["--id", id]).catch(() => {});
        } else {
          stopAllMobileWatchers();
        }
        return formatResult({ ok: true, status: "cancelled" });
      }

      if (name === "app_whoami") {
        const res = await defaultTrafficGuard.runGuarded({
          kind: "read",
          accountKey: acct,
          fn: () => runBridge("whoami", args.refresh ? ["--refresh"] : []),
        });
        if (res.ok && res.account) {
          const cur = readConfig();
          writeConfig({ ...cur, self: res.account });
        }
        return formatResult(res);
      }

      if (name === "app_search") {
        const res = await defaultTrafficGuard.runGuarded({
          kind: "read",
          accountKey: acct,
          fn: () => runBridge("search", [
            "--type", args.type || "album",
            "--keyword", String(args.keyword || ""),
            "--num", String(args.num || 12),
            "--page", String(args.page || 1),
          ]),
        });
        return formatResult(res);
      }

      if (name === "app_recommend") {
        const res = await defaultTrafficGuard.runGuarded({
          kind: "read",
          accountKey: acct,
          fn: () => runBridge("recommend", ["--kind", args.kind || "guess", "--num", String(args.num || 12)]),
        });
        return formatResult(res);
      }

      if (name === "app_detail") {
        const kind = args.kind === "song" ? "song" : "album";
        const detail = await defaultTrafficGuard.runGuarded({
          kind: "read",
          accountKey: acct,
          fn: () => runBridge(kind === "album" ? "album-detail" : "song-detail", ["--id", String(args.id)]),
        });
        let comments = [];
        const numericId = Number(args.bizId || detail?.album?.id || detail?.song?.id || 0);
        if (detail.ok && numericId > 0) {
          try {
            const cm = await defaultTrafficGuard.runGuarded({
              kind: "read",
              accountKey: acct,
              fn: () => runBridge("comments", ["--biz-type", kind, "--biz-id", String(numericId), "--kind", "hot", "--num", "10"]),
            });
            if (cm.ok && Array.isArray(cm.comments)) comments = cm.comments;
          } catch {}
        }
        return formatResult({ ...detail, comments });
      }

      if (name === "app_comment_post") {
        const cfg = readConfig();
        if (cfg.comment?.enabled === false) {
          return formatResult({ ok: false, error: "评论功能已在系统设置中关闭。" });
        }
        const bizType = String(args.bizType || "album");
        const bizId = Number(args.bizId);
        const title = String(args.title || "");
        const replyId = String(args.replyId || "");
        const rawContent = String(args.content || "").trim();
        if (!Number.isInteger(bizId) || bizId <= 0 || !rawContent) {
          return formatResult({ ok: false, error: "请提供有效的数字 bizId 和评论正文" });
        }
        const content = applyMention(rawContent, cfg.mention);
        const atList = buildAtList(content, cfg.mention);
        const qCheck = canCommentTarget({
          bizType,
          bizId,
          dailyLimit: Number(cfg.comment?.dailyLimit ?? 3),
          dedupDays: Number(cfg.comment?.dedupDays ?? 30),
        });
        if (!qCheck.ok) {
          return formatResult({ ok: false, error: qCheck.reason });
        }
        try {
          const opKey = `comment:${bizType}:${bizId}:${replyId}:${content}`;
          const res = await defaultTrafficGuard.runGuarded({
            kind: "write",
            accountKey: acct,
            opKey,
            fn: () => {
              const postArgs = ["--biz-type", bizType, "--biz-id", String(bizId), "--content", content];
              if (replyId) postArgs.push("--reply-id", replyId);
              if (atList.length > 0) postArgs.push("--at-list", JSON.stringify(atList));
              return runBridge("comment-post", postArgs);
            },
          });
          if (!res.ok) {
            appendLog({ kind: "comment-failed", target: `${bizType}:${bizId}`, title, note: String(res.msg || res.error || "").slice(0, 100) });
            return formatResult({ ...res, traffic: defaultTrafficGuard.status(acct) });
          }
          recordComment({ bizType, bizId, title, cmId: res.cmId || "", content });
          appendLog({ kind: "comment-sent", target: `${bizType}:${bizId}`, title, cmId: res.cmId || "", note: content.slice(0, 60) });
          return formatResult({ ...res, content, atList, quota: todayStats(), traffic: defaultTrafficGuard.status(acct) });
        } catch (err) {
          if (err instanceof TrafficError) {
            return formatResult({
              ok: false,
              code: err.code,
              manual: err.manual,
              verifyUrl: err.verifyUrl,
              error: err.message,
              traffic: defaultTrafficGuard.status(acct),
            });
          }
          return formatResult({ ok: false, error: String(err?.message ?? err) });
        }
      }

      if (name === "app_diary_append") {
        const kind = args.kind === "private" ? "private" : "public";
        const text = String(args.text || "").trim();
        if (!text) return formatResult({ ok: false, error: "日记内容不能为空" });
        const file = kind === "private" ? diaryPrivatePath : diaryPublicPath;
        await fs.mkdir(path.dirname(file), { recursive: true });
        const stamp = new Date().toLocaleString("sv-SE");
        await fs.appendFile(file, `\n## ${stamp}\n\n${text}\n`, "utf8");
        appendLog({ kind: `diary-${kind}`, note: text.slice(0, 60) });
        return formatResult({
          ok: true,
          kind,
          diaryPublic: readTextSafe(diaryPublicPath, 16_000),
          diaryPrivate: readTextSafe(diaryPrivatePath, 16_000),
        });
      }

      if (name === "app_resolve_share_link") {
        const resolved = await resolveShareLink(String(args.text || ""));
        if (!resolved.ok) return formatResult(resolved);
        let userName = "";
        let avatar = "";
        let userLookupError = "";
        try {
          const info = await defaultTrafficGuard.runGuarded({
            kind: "read",
            accountKey: acct,
            fn: () => runBridge("user-info", ["--euin", resolved.encryptUin]),
          });
          if (info?.ok && info.user) {
            userName = info.user.name || "";
            avatar = info.user.avatar || "";
          } else if (info?.error) {
            userLookupError = String(info.error);
          }
        } catch (e) {
          userLookupError = String(e?.message || e);
        }
        return formatResult({ ...resolved, name: userName, avatar, userLookupError: userLookupError || null });
      }

      if (name === "app_sync_mention_taste") {
        const cfg = readConfig();
        const firstUid = String(cfg.mention?.uid || "").split(/[,，\s]+/).map((s) => s.trim()).filter(Boolean)[0] || "";
        const euin = String(args.euin || firstUid).trim();
        if (!euin) {
          return formatResult({ ok: false, error: "请先在「评论 @ 指定人」中解析或填写对方 encryptUin。" });
        }
        const limit = parseCacheLimit(args.limit ?? args.num, cfg.mention?.taste?.cacheLimit ?? 30);
        const res = await fetchMentionAlbumsPaginated({
          euin,
          limit,
          accountKey: acct,
          runBridge,
          trafficGuard: defaultTrafficGuard,
        });
        if (!res.ok) return formatResult(res);
        const prevTotal = cfg.mention?.taste?.favAlbumTotal || 0;
        const totalToSave = limit === 0 ? prevTotal : (res.total || prevTotal);
        const nextTaste = summarizeMentionAlbums(res.albums || [], totalToSave, cfg.mention?.taste || {}, limit);
        const next = sanitizeConfig({
          ...cfg,
          mention: { ...(cfg.mention || {}), taste: nextTaste },
        });
        writeConfig(next);
        appendLog({
          kind: "mention-taste-synced",
          note: `${next.mention.name || euin} · ${nextTaste.favAlbumTotal} 张收藏（缓存 ${nextTaste.favAlbumsSample.length} 张）`,
        });
        return formatResult({
          ok: true,
          encryptUin: euin,
          limit,
          total: nextTaste.favAlbumTotal,
          syncedCount: nextTaste.favAlbumsSample.length,
          pagesFetched: res.pagesFetched,
          partialWarning: res.partialWarning || null,
          config: next,
          scheduleMeta: getScheduleMeta(next),
        });
      }

      if (name === "app_save_schedule") {
        const cur = readConfig();
        const incoming = args.schedule && typeof args.schedule === "object" ? args.schedule : {};
        const next = sanitizeConfig({
          ...cur,
          schedule: {
            ...(cur.schedule || {}),
            ...incoming,
            lastTriggeredSlot: cur.schedule?.lastTriggeredSlot || "",
            lastTriggeredAt: cur.schedule?.lastTriggeredAt || "",
          },
          mention: {
            ...(cur.mention || {}),
            taste: {
              ...(cur.mention?.taste || {}),
              ...(incoming.mode ? { recommendMode: incoming.mode === "revisit_fav" ? "revisit_fav" : "discover_new" } : {}),
            },
          },
        });
        writeConfig(next);
        const scheduleMeta = syncScheduleSidecar(next);
        appendLog({
          kind: "schedule-saved",
          note: `${scheduleMeta.daysLabel} ${scheduleMeta.times.join(",")} · ${next.schedule.mode === "revisit_fav" ? "重温收藏专辑" : "推荐新专辑"}`,
        });
        return formatResult({ ok: true, config: next, scheduleMeta });
      }

      if (name === "app_claim_schedule_slot") {
        const slot = String(args.slot || "").trim();
        if (!slot) return formatResult({ ok: false, claimed: false, error: "缺少 slot" });
        const cur = readConfig();
        if (cur.schedule?.lastTriggeredSlot === slot) {
          return formatResult({ ok: true, claimed: false });
        }
        const nowIso = new Date().toISOString();
        const next = sanitizeConfig({
          ...cur,
          schedule: {
            ...(cur.schedule || {}),
            lastTriggeredSlot: slot,
            lastTriggeredAt: nowIso,
          },
        });
        writeConfig(next);
        appendLog({ kind: "schedule-triggered", note: slot });
        return formatResult({ ok: true, claimed: true, config: next });
      }

      if (name === "app_traffic_resume") {
        const res = await defaultTrafficGuard.resume();
        appendLog({ kind: "traffic-resumed", note: "控制台人工解除风控锁" });
        return formatResult({ ...res, traffic: defaultTrafficGuard.status(acct) });
      }

      throw new Error(`未知工具：${name}`);
    } catch (err) {
      if (err instanceof TrafficError) {
        return formatResult({
          ok: false,
          code: err.code,
          manual: err.manual,
          verifyUrl: err.verifyUrl,
          error: err.message,
          traffic: defaultTrafficGuard.status(acct),
        }, err.message);
      }
      const msg = err instanceof Error ? err.message : String(err);
      return { isError: true, content: [{ type: "text", text: `QQ音乐控制台错误：${msg}` }] };
    }
  });

  return server;
}

const server = createServer();
const transport = new StdioServerTransport();
await server.connect(transport);
