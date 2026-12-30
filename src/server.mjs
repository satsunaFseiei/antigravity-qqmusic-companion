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
import { applyMention, buildAtList, computeMentionSummary, getRecommendModeLabel, normalizeRecommendMode, readConfig, sanitizeConfig, summarizeMentionAlbums, writeConfig } from "../tools/lib/config.mjs";
import { buildDiggerSeeds, DIGGER_DEFAULTS, rankDiggerCandidates } from "../tools/lib/digger.mjs";
import { getScheduleMeta, syncScheduleSidecar } from "../tools/lib/schedule.mjs";
import { fetchMentionAlbumsPaginated, parseCacheLimit } from "../tools/lib/mention-sync.mjs";
import { resolvePythonBridge } from "../tools/lib/runtime.mjs";
import { PLUGIN_ROOT, runBridge } from "../tools/lib/bridge.mjs";
import { defaultTrafficGuard, TrafficError } from "../tools/lib/traffic.mjs";
import { canCommentTarget, canReplyTarget, recordComment, recordReply, todayStats } from "../tools/lib/quota.mjs";
import { scanIncomingReplies } from "../tools/lib/reply-scan.mjs";
import {
  addLocalStyleImage,
  clearStyleMemory,
  downloadAndSaveCommentImage,
  formatStyleImagesSummary,
  learnStyleFromMentionAlbums,
  readStyleMemory,
  removeStyleImage,
  resolveStyleImageRef,
  saveStyleImageUploadedUrl,
  writeStyleMemory,
} from "../tools/lib/style-learn.mjs";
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

function compactStyleMemory(rawMem) {
  const images = Array.isArray(rawMem.images) ? rawMem.images : [];
  return {
    updatedAt: rawMem.updatedAt,
    sourceSummary: rawMem.sourceSummary,
    stats: rawMem.stats,
    customSummary: rawMem.customSummary,
    antiAiRules: rawMem.antiAiRules,
    sampleCount: rawMem.samples.length,
    imagesCount: images.length,
    previewSamples: rawMem.samples.slice(0, 15),
    previewImages: formatStyleImagesSummary(images, undefined, { withThumb: false, limit: 20 }),
  };
}

function buildStateSnapshot() {
  const config = readConfig();
  const credentials = readCredentialStatus();
  const traffic = defaultTrafficGuard.status(currentAccountKey());
  const quota = todayStats();
  const scheduleMeta = getScheduleMeta(config);
  const mentionSummary = computeMentionSummary(config.mention);
  const styleMemory = compactStyleMemory(readStyleMemory());
  const canCreateConversation = Boolean(process.env.ANTIGRAVITY_LS_ADDRESS && process.env.ANTIGRAVITY_CSRF_TOKEN);
  return {
    version: "0.1.0",
    configPath,
    dataDir,
    config,
    mentionSummary,
    styleMemory,
    scheduleMeta,
    canCreateConversation,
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
    name: "app_digger_scan",
    title: "Digger 小众淘碟扫描",
    description: "供控制台 UI 内部调用：结合口味与已选 @ 好友喜好，从相似独立音乐人与深层分页量化挖掘真小众高质量专辑。",
    inputSchema: {
      type: "object",
      properties: {
        keyword: { type: "string" },
        artists: { type: "string" },
        page: { type: "number" },
        minComments: { type: "number" },
        maxComments: { type: "number" },
        minTracks: { type: "number" },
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
    description: "供控制台 UI 内部调用：在配额、30天去重与风控保护下直接发表评论（支持附带已保存或本地配图及 @指定人）。",
    inputSchema: {
      type: "object",
      properties: {
        bizType: { type: "string", enum: ["song", "album", "playlist"] },
        bizId: { type: "number" },
        title: { type: "string" },
        content: { type: "string" },
        replyId: { type: "string" },
        rootId: { type: "string" },
        replyNick: { type: "string" },
        imageId: { type: "string" },
        imagePath: { type: "string" },
        picUrl: { type: "string" },
        picSize: { type: "string" },
      },
      required: ["bizId"],
      additionalProperties: false,
    },
    _meta: APP_ONLY_META,
  },
  {
    name: "app_scan_replies",
    title: "巡检评论区新回复",
    description: "供控制台 UI 内部调用：扫描我发过的评论下的新子评论并按规则筛选待回复列表。",
    inputSchema: {
      type: "object",
      properties: {
        limit: { type: "number" },
      },
      additionalProperties: false,
    },
    _meta: APP_ONLY_META,
  },
  {
    name: "app_learn_style",
    title: "从收藏评论区学习真人语感",
    description: "供控制台 UI 内部调用：限流抽样 @ 好友收藏专辑的热评与回复（含配图），清洗并保存为专属语感记忆。",
    inputSchema: {
      type: "object",
      properties: {
        albums: { type: "number" },
        perAlbum: { type: "number" },
        saveImages: { type: "boolean" },
        maxImages: { type: "number" },
        reset: { type: "boolean" },
      },
      additionalProperties: false,
    },
    _meta: APP_ONLY_META,
  },
  {
    name: "app_style_images_list",
    title: "查看已保存的评论区配图",
    description: "供控制台 UI 内部调用：返回已保存评论配图列表与安全缩略图 DataURL。",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
    _meta: APP_ONLY_META,
  },
  {
    name: "app_style_image_add",
    title: "添加评论配图",
    description: "供控制台 UI 内部调用：从本地文件路径或 QQ 音乐评论图片 URL 添加并保存到配图库。",
    inputSchema: {
      type: "object",
      properties: {
        filePath: { type: "string" },
        url: { type: "string" },
        picSize: { type: "string" },
        caption: { type: "string" },
        albumName: { type: "string" },
      },
      additionalProperties: false,
    },
    _meta: APP_ONLY_META,
  },
  {
    name: "app_style_image_delete",
    title: "删除已保存配图",
    description: "供控制台 UI 内部调用：从配图库中删除指定图片。",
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
    name: "app_style_image_upload",
    title: "预上传配图到 QQ 音乐 CDN",
    description: "供控制台 UI 内部调用：上传已保存配图到 QQ 音乐 comment COS 桶并缓存 CDN URL。",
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
    name: "app_save_style_summary",
    title: "保存真人语感提炼总结",
    description: "供控制台 UI 内部调用：更新 style-memory.json 中的自定义风格总结与去 AI 味规则。",
    inputSchema: {
      type: "object",
      properties: {
        customSummary: { type: "string" },
        antiAiRules: { type: "array", items: { type: "string" } },
      },
      required: ["customSummary"],
      additionalProperties: false,
    },
    _meta: APP_ONLY_META,
  },
  {
    name: "app_clear_style_memory",
    title: "清空真人语感记忆",
    description: "供控制台 UI 内部调用：清空已学习的评论区语料与统计。",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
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
    description: "供控制台 UI 内部调用：拉取单个或所有已勾选好友的公开收藏专辑并更新喜好摘要（limit: 0=清空缓存, -1=全部, 1..2000=指定张数）。",
    inputSchema: {
      type: "object",
      properties: {
        euin: { type: "string" },
        targetId: { type: "string" },
        syncAll: { type: "boolean" },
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
    description: "供控制台 UI 内部调用：保存自定义时间点/星期/模式与触发目标配置并同步生成 Antigravity 定时自动化 sidecar.json（不自动启用）。",
    inputSchema: {
      type: "object",
      properties: {
        schedule: { type: "object" },
        trigger: { type: "object" },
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
    name: "app_list_workspaces",
    title: "列出可用工作空间/项目与对话",
    description: "供控制台 UI 内部调用：查询本地 Antigravity 最近对话并聚合可用 projectId 列表。",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
    _meta: APP_ONLY_META,
  },
  {
    name: "app_trigger_agent_run",
    title: "在全屏视图或指定工作空间触发逛歌对话",
    description: "供控制台 UI 内部调用：通过本地 ConversationService 在指定工作空间/项目（或默认）创建新对话并自动开始执行任务。",
    inputSchema: {
      type: "object",
      properties: {
        prompt: { type: "string" },
        title: { type: "string" },
        projectId: { type: "string" },
        model: { type: "string" },
      },
      required: ["prompt"],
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
        const nextMention = { ...cur.mention, ...incomingMention };

        if (!Array.isArray(incomingMention.targets)) {
          if (incomingMention.name !== undefined || incomingMention.uid !== undefined) {
            delete nextMention.targets;
            delete nextMention.selectedIds;
          } else if (Array.isArray(cur.mention?.targets) && cur.mention.targets.length > 0) {
            const selSet = new Set(Array.isArray(incomingMention.selectedIds) ? incomingMention.selectedIds : (cur.mention?.selectedIds || []));
            const selectedBefore = cur.mention.targets.filter((t) => selSet.has(t.id));
            if (incomingMention.taste && typeof incomingMention.taste === "object") {
              if (selectedBefore.length === 1) {
                nextMention.targets = cur.mention.targets.map((t) =>
                  t.id === selectedBefore[0].id
                    ? { ...t, taste: { ...(t.taste || {}), ...incomingMention.taste } }
                    : t,
                );
              } else if (incomingMention.taste.recommendMode) {
                nextMention.targets = cur.mention.targets.map((t) =>
                  selSet.has(t.id)
                    ? { ...t, taste: { ...(t.taste || {}), recommendMode: incomingMention.taste.recommendMode } }
                    : t,
                );
              }
            }
          }
        }
        if (incomingMention.taste) {
          nextMention.taste = { ...(cur.mention?.taste || {}), ...incomingMention.taste };
        } else if (Array.isArray(incomingMention.targets)) {
          delete nextMention.taste;
        }

        const incomingRisk = { ...(args.config?.risk || {}) };
        if (args.config?.comment?.dailyLimit !== undefined) {
          const dl = Math.max(0, Math.min(20, Math.floor(Number(args.config.comment.dailyLimit) || 0)));
          if (incomingRisk.writeDaily === undefined) incomingRisk.writeDaily = Math.max(1, dl);
          if (incomingRisk.writeHourly === undefined) incomingRisk.writeHourly = Math.max(1, dl);
        }

        const next = sanitizeConfig({
          ...cur,
          ...(args.config || {}),
          preferences: { ...cur.preferences, ...(args.config?.preferences || {}) },
          comment: { ...cur.comment, ...(args.config?.comment || {}) },
          reply: { ...(cur.reply || {}), ...(args.config?.reply || {}) },
          styleLearn: { ...(cur.styleLearn || {}), ...(args.config?.styleLearn || {}) },
          mention: nextMention,
          schedule: { ...cur.schedule, ...(args.config?.schedule || {}) },
          trigger: { ...(cur.trigger || {}), ...(args.config?.trigger || {}) },
          risk: { ...cur.risk, ...incomingRisk },
          self: cur.self, // account metadata is managed by login flow only
        });
        writeConfig(next);
        appendLog({ kind: "config-saved", note: `mode=${next.comment.mode}, limit=${next.comment.dailyLimit}` });
        const warns = [];
        if (next.comment.mode === "direct") warns.push("已开启低频直发模式，请留意小号安全。");
        if (next.comment.dailyLimit > 5) warns.push("每日上限 > 5，可能触发平台风控。");
        return formatResult({ ok: true, config: next, mentionSummary: computeMentionSummary(next.mention), scheduleMeta: getScheduleMeta(next), warn: warns.join(" ") || null });
      }

      if (name === "app_save_persona") {
        const text = String(args.text ?? "");
        if (text.length > 20_000) return formatResult({ ok: false, error: "人设正文超过 20000 字上限" });
        await fs.mkdir(path.dirname(personaPath), { recursive: true });
        await fs.writeFile(personaPath, text, "utf8");
        try { fsSync.chmodSync(personaPath, 0o600); } catch {}
        const cur = readConfig();
        let scheduleMeta = getScheduleMeta(cur);
        if (scheduleMeta.sidecarExists || cur.schedule?.enabled) {
          scheduleMeta = syncScheduleSidecar(cur);
        }
        return formatResult({ ok: true, bytes: Buffer.byteLength(text, "utf8"), persona: text, scheduleMeta });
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

      if (name === "app_digger_scan") {
        const cur = readConfig();
        const mentionSummary = computeMentionSummary(cur.mention);
        const diaryText = readTextSafe(diaryPublicPath, 20_000);
        const opts = {
          keyword: String(args.keyword || ""),
          artists: String(args.artists || ""),
          diaryText,
          minComments: args.minComments ?? DIGGER_DEFAULTS.minComments,
          maxComments: args.maxComments ?? DIGGER_DEFAULTS.maxComments,
          minTracks: args.minTracks ?? DIGGER_DEFAULTS.minTracks,
        };
        const seeds = buildDiggerSeeds(cur, mentionSummary, opts);
        const bridgeArgs = [
          "--seeds", seeds.styleSeeds.join(","),
          "--artists", seeds.artistSeeds.join(","),
          "--page", String(Math.max(1, Math.min(10, Number(args.page) || DIGGER_DEFAULTS.deepPage))),
          "--limit", String(DIGGER_DEFAULTS.candidateLimit),
          "--min-comments", String(opts.minComments),
          "--max-comments", String(opts.maxComments),
          "--min-tracks", String(opts.minTracks),
          "--exclude-ids", seeds.excludeIds.join(","),
        ];
        const res = await defaultTrafficGuard.runGuarded({
          kind: "read",
          accountKey: acct,
          fn: () => runBridge("digger-scan", bridgeArgs, { timeoutMs: 90_000 }),
        });
        if (!res.ok) return formatResult(res);
        const ranked = rankDiggerCandidates(res.candidates || [], cur, mentionSummary, opts);
        return formatResult({
          ...ranked,
          items: ranked.picks,
          similarArtistsUsed: res.similarArtistsUsed || [],
          searchedSeeds: res.searchedSeeds || seeds.styleSeeds,
          scannedCount: res.scannedCount || 0,
          bridgeStats: res.filteredStats || {},
        });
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
        const replyId = String(args.replyId || "").trim();
        const rootId = String(args.rootId || replyId).trim();
        const replyNick = String(args.replyNick || "").trim();
        const isReply = Boolean(replyId);
        const rawContent = String(args.content || "").trim();
        const imageRef = String(args.imageId || args.imagePath || "").trim();
        let picUrl = String(args.picUrl || "").trim();
        let picSize = String(args.picSize || "").trim();
        if (!Number.isInteger(bizId) || bizId <= 0 || (!rawContent && !imageRef && !picUrl)) {
          return formatResult({ ok: false, error: "请提供有效的数字 bizId 和评论正文（或配图）" });
        }
        if (isReply && cfg.reply?.enabled === false) {
          return formatResult({ ok: false, error: "评论区自动回复已在系统设置中关闭。" });
        }
        const shouldMention = isReply ? Boolean(cfg.reply?.attachMentionOnReply) : true;
        const content = shouldMention ? applyMention(rawContent, cfg.mention) : rawContent;
        const atList = shouldMention ? buildAtList(content, cfg.mention) : [];
        const qCheck = isReply
          ? canReplyTarget({
              replyToCmId: replyId,
              rootCmId: rootId,
              dailyReplyLimit: Number(cfg.reply?.dailyLimit ?? 3),
              maxTurnsPerThread: Number(cfg.reply?.maxTurnsPerThread ?? 2),
            })
          : canCommentTarget({
              bizType,
              bizId,
              dailyLimit: Number(cfg.comment?.dailyLimit ?? 3),
              dedupDays: Number(cfg.comment?.dedupDays ?? 30),
            });
        if (!qCheck.ok) {
          return formatResult({ ok: false, error: qCheck.reason });
        }
        try {
          if (!picUrl && imageRef) {
            const resolved = resolveStyleImageRef(imageRef);
            if (!resolved || resolved.error) {
              return formatResult({ ok: false, error: resolved?.error || `未找到配图：${imageRef}` });
            }
            if (resolved.uploadedUrl) {
              picUrl = resolved.uploadedUrl;
              picSize = resolved.picSize || picSize;
            } else {
              const up = await runBridge("upload-comment-image", ["--file", resolved.file], { timeoutMs: 45_000 });
              if (!up?.ok || !up.cdnUrl) {
                return formatResult({ ok: false, error: up?.error || "上传评论图片失败" });
              }
              picUrl = up.cdnUrl;
              picSize = up.picSize || resolved.picSize || picSize;
              if (resolved.id) {
                saveStyleImageUploadedUrl({ id: resolved.id, uploadedUrl: picUrl, picSize, width: up.width || 0, height: up.height || 0 });
              }
            }
          }
          const opKey = `comment:${bizType}:${bizId}:${replyId}:${content}:${picUrl}`;
          const res = await defaultTrafficGuard.runGuarded({
            kind: "write",
            accountKey: acct,
            opKey,
            fn: () => {
              const postArgs = ["--biz-type", bizType, "--biz-id", String(bizId), "--content", content];
              if (replyId) postArgs.push("--reply-id", replyId);
              if (atList.length > 0) postArgs.push("--at-list", JSON.stringify(atList));
              if (picUrl) {
                postArgs.push("--pic-url", picUrl);
                if (picSize) postArgs.push("--pic-size", picSize);
              }
              return runBridge("comment-post", postArgs);
            },
          });
          if (!res.ok) {
            appendLog({ kind: "comment-failed", target: `${bizType}:${bizId}`, title, note: String(res.error || res.msg || "").slice(0, 120) });
            return formatResult({ ...res, traffic: defaultTrafficGuard.status(acct) });
          }
          const picNote = picUrl ? " [带图]" : "";
          if (isReply) {
            recordReply({ bizType, bizId, title, replyToCmId: replyId, rootCmId: rootId, cmId: res.cmId || "", nick: replyNick, content });
            appendLog({ kind: "reply-sent", target: `${bizType}:${bizId}`, title, cmId: res.cmId || "", note: `${replyNick ? `回复 ${replyNick}：` : ""}${content.slice(0, 60)}${picNote}` });
          } else {
            recordComment({ bizType, bizId, title, cmId: res.cmId || "", content });
            appendLog({ kind: "comment-sent", target: `${bizType}:${bizId}`, title, cmId: res.cmId || "", note: `${content.slice(0, 60)}${picNote}` });
          }
          return formatResult({ ...res, isReply, content, atList, picUrl: picUrl || null, picSize: picSize || null, quota: todayStats(), traffic: defaultTrafficGuard.status(acct) });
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

      if (name === "app_scan_replies") {
        const cur = readConfig();
        const maxTargets = Math.max(1, Math.min(20, Number(args.limit || 8)));
        const res = await scanIncomingReplies({
          config: cur,
          accountKey: acct,
          runBridge,
          trafficGuard: defaultTrafficGuard,
          maxTargets,
        });
        return formatResult({ ...res, quota: todayStats() });
      }

      if (name === "app_learn_style") {
        const cur = readConfig();
        const res = await learnStyleFromMentionAlbums({
          config: cur,
          accountKey: acct,
          runBridge,
          trafficGuard: defaultTrafficGuard,
          albumCount: args.albums,
          commentsPerAlbum: args.perAlbum,
          saveImages: args.saveImages,
          maxImages: args.maxImages,
          reset: Boolean(args.reset),
        });
        if (!res.ok) return formatResult(res);
        appendLog({
          kind: "style-learned",
          note: `抽样 ${res.albumsThisRun} 张专辑 · 新增 ${res.keptNew} 条语料、${res.imagesSavedNew || 0} 张配图（共 ${res.sampleCount} 条 / ${res.imagesCount || 0} 图）`,
        });
        const meta = getScheduleMeta(cur);
        if (meta.sidecarExists) syncScheduleSidecar(cur);
        return formatResult({
          ok: true,
          albumsThisRun: res.albumsThisRun,
          rawSeen: res.rawSeen,
          keptNew: res.keptNew,
          imagesSavedNew: res.imagesSavedNew || 0,
          imagesCount: res.imagesCount || 0,
          errors: res.errors,
          scheduleMeta: getScheduleMeta(cur),
          styleMemory: compactStyleMemory(res.memory),
        });
      }

      if (name === "app_style_images_list") {
        const mem = readStyleMemory();
        return formatResult({
          ok: true,
          imagesCount: mem.images.length,
          images: formatStyleImagesSummary(mem.images, undefined, { withThumb: true, limit: 60 }),
        });
      }

      if (name === "app_style_image_add") {
        if (args.url) {
          const dl = await downloadAndSaveCommentImage({
            url: String(args.url),
            picSize: String(args.picSize || ""),
            commentText: String(args.caption || ""),
            album: args.albumName ? { name: String(args.albumName) } : null,
          });
          if (!dl.ok) return formatResult(dl);
          const mem = readStyleMemory();
          if (!mem.images.some((x) => x.sha1 === dl.entry.sha1)) {
            mem.images.unshift(dl.entry);
            mem.updatedAt = new Date().toISOString();
            writeStyleMemory(mem);
          }
          return formatResult({
            ok: true,
            styleMemory: compactStyleMemory(mem),
            images: formatStyleImagesSummary(mem.images, undefined, { withThumb: true, limit: 60 }),
          });
        }
        const res = addLocalStyleImage({ filePath: String(args.filePath || ""), caption: String(args.caption || "") });
        if (!res.ok) return formatResult(res);
        return formatResult({
          ok: true,
          styleMemory: compactStyleMemory(res.memory),
          images: formatStyleImagesSummary(res.memory.images, undefined, { withThumb: true, limit: 60 }),
        });
      }

      if (name === "app_style_image_delete") {
        const res = removeStyleImage({ id: String(args.id || "") });
        if (!res.ok) return formatResult(res);
        return formatResult({
          ok: true,
          styleMemory: compactStyleMemory(res.memory),
          images: formatStyleImagesSummary(res.memory.images, undefined, { withThumb: true, limit: 60 }),
        });
      }

      if (name === "app_style_image_upload") {
        const resolved = resolveStyleImageRef(String(args.id || ""));
        if (!resolved || resolved.error) return formatResult({ ok: false, error: resolved?.error || "未找到配图" });
        if (resolved.uploadedUrl) {
          return formatResult({ ok: true, cdnUrl: resolved.uploadedUrl, picSize: resolved.picSize || "", cached: true });
        }
        const up = await runBridge("upload-comment-image", ["--file", resolved.file], { timeoutMs: 45_000 });
        if (!up?.ok || !up.cdnUrl) return formatResult({ ok: false, error: up?.error || "上传失败" });
        saveStyleImageUploadedUrl({ id: resolved.id, uploadedUrl: up.cdnUrl, picSize: up.picSize || "", width: up.width || 0, height: up.height || 0 });
        const mem = readStyleMemory();
        return formatResult({
          ok: true,
          cdnUrl: up.cdnUrl,
          picSize: up.picSize || "",
          styleMemory: compactStyleMemory(mem),
          images: formatStyleImagesSummary(mem.images, undefined, { withThumb: true, limit: 60 }),
        });
      }

      if (name === "app_save_style_summary") {
        const cur = readConfig();
        const mem = readStyleMemory();
        mem.customSummary = String(args.customSummary ?? "").trim().slice(0, 1000);
        if (Array.isArray(args.antiAiRules) && args.antiAiRules.length) {
          mem.antiAiRules = args.antiAiRules.map((s) => String(s).trim()).filter(Boolean).slice(0, 10);
        }
        mem.updatedAt = new Date().toISOString();
        writeStyleMemory(mem);
        const meta = getScheduleMeta(cur);
        if (meta.sidecarExists) syncScheduleSidecar(cur);
        return formatResult({
          ok: true,
          scheduleMeta: getScheduleMeta(cur),
          styleMemory: compactStyleMemory(mem),
        });
      }

      if (name === "app_clear_style_memory") {
        const empty = clearStyleMemory();
        return formatResult({
          ok: true,
          styleMemory: compactStyleMemory(empty),
        });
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
        const targets = Array.isArray(cfg.mention?.targets) ? [...cfg.mention.targets] : [];
        const selectedIds = Array.isArray(cfg.mention?.selectedIds) ? cfg.mention.selectedIds : [];
        const wantTargetId = String(args.targetId || "").trim();
        const wantEuin = String(args.euin || "").trim();
        const limit = parseCacheLimit(args.limit ?? args.num, cfg.mention?.taste?.cacheLimit ?? 30);

        let syncList = [];
        if (wantTargetId || wantEuin) {
          const hit = targets.find((t) => (wantTargetId && t.id === wantTargetId) || (wantEuin && t.uid === wantEuin));
          if (hit) {
            if (!hit.uid && !wantEuin) {
              return formatResult({ ok: false, error: `@${hit.name} 尚未填写 encryptUin，无法同步收藏。` });
            }
            syncList = [{ target: hit, euin: wantEuin || hit.uid }];
          } else if (wantEuin) {
            syncList = [{ target: null, euin: wantEuin }];
          } else {
            return formatResult({ ok: false, error: "未找到指定的 @ 对象。" });
          }
        } else {
          const selectedWithUid = targets.filter((t) => selectedIds.includes(t.id) && t.uid);
          if (args.syncAll || selectedWithUid.length > 0) {
            syncList = selectedWithUid.map((t) => ({ target: t, euin: t.uid }));
          }
        }

        if (syncList.length === 0) {
          return formatResult({ ok: false, error: "请先在「评论 @ 指定人」中添加并勾选带 encryptUin 的好友。" });
        }

        const syncedTargets = [];
        const warnings = [];
        let lastTotal = 0;
        let lastSyncedCount = 0;
        let totalPages = 0;

        for (const item of syncList) {
          const res = await fetchMentionAlbumsPaginated({
            euin: item.euin,
            limit,
            accountKey: acct,
            runBridge,
            trafficGuard: defaultTrafficGuard,
          });
          if (!res.ok) {
            if (syncList.length === 1) return formatResult(res);
            warnings.push(`@${item.target?.name || item.euin}：${res.error || "同步失败"}`);
            continue;
          }
          totalPages += res.pagesFetched || 0;
          if (res.partialWarning) warnings.push(`@${item.target?.name || item.euin}：${res.partialWarning}`);
          const prevTaste = item.target?.taste || cfg.mention?.taste || {};
          const prevTotal = prevTaste.favAlbumTotal || 0;
          const totalToSave = limit === 0 ? prevTotal : (res.total || prevTotal);
          const nextTaste = summarizeMentionAlbums(res.albums || [], totalToSave, prevTaste, limit);
          lastTotal = nextTaste.favAlbumTotal;
          lastSyncedCount = nextTaste.favAlbumsSample.length;
          if (item.target) {
            const idx = targets.findIndex((x) => x.id === item.target.id);
            if (idx >= 0) targets[idx] = { ...targets[idx], taste: nextTaste };
          } else {
            targets.push({ id: item.euin, name: item.euin, uid: item.euin, taste: nextTaste });
            if (!selectedIds.includes(item.euin)) selectedIds.push(item.euin);
          }
          syncedTargets.push({
            id: item.target?.id || item.euin,
            name: item.target?.name || item.euin,
            uid: item.euin,
            total: nextTaste.favAlbumTotal,
            syncedCount: nextTaste.favAlbumsSample.length,
          });
        }

        if (syncedTargets.length === 0) {
          return formatResult({ ok: false, error: warnings.join("；") || "同步收藏失败" });
        }

        const next = sanitizeConfig({
          ...cfg,
          mention: { ...(cfg.mention || {}), targets, selectedIds },
        });
        writeConfig(next);
        const mentionSummary = computeMentionSummary(next.mention);
        appendLog({
          kind: "mention-taste-synced",
          note: syncedTargets.map((s) => `@${s.name}(${s.total}张)`).join("、"),
        });
        return formatResult({
          ok: true,
          encryptUin: syncedTargets[0].uid,
          limit,
          total: syncedTargets.length === 1 ? lastTotal : (mentionSummary.shared?.totalFavSum ?? lastTotal),
          syncedCount: syncedTargets.length === 1 ? lastSyncedCount : (mentionSummary.shared?.unionSampleCount ?? lastSyncedCount),
          syncedTargets,
          pagesFetched: totalPages,
          partialWarning: warnings.length ? warnings.join("；") : null,
          config: next,
          mentionSummary,
          scheduleMeta: getScheduleMeta(next),
        });
      }

      if (name === "app_save_schedule") {
        const cur = readConfig();
        const incoming = args.schedule && typeof args.schedule === "object" ? args.schedule : {};
        const incomingTrigger = args.trigger && typeof args.trigger === "object" ? args.trigger : {};
        const incomingMode = incoming.mode ? normalizeRecommendMode(incoming.mode, cur.schedule?.mode || "discover_new") : null;
        const curSelSet = new Set(cur.mention?.selectedIds || []);
        const nextTargets = incomingMode && Array.isArray(cur.mention?.targets) && cur.mention.targets.length > 0
          ? cur.mention.targets.map((t) =>
              curSelSet.has(t.id) ? { ...t, taste: { ...(t.taste || {}), recommendMode: incomingMode } } : t,
            )
          : cur.mention?.targets;
        const next = sanitizeConfig({
          ...cur,
          schedule: {
            ...(cur.schedule || {}),
            ...incoming,
            lastTriggeredSlot: cur.schedule?.lastTriggeredSlot || "",
            lastTriggeredAt: cur.schedule?.lastTriggeredAt || "",
          },
          trigger: {
            ...(cur.trigger || {}),
            ...incomingTrigger,
          },
          mention: {
            ...(cur.mention || {}),
            ...(nextTargets ? { targets: nextTargets } : {}),
            taste: {
              ...(cur.mention?.taste || {}),
              ...(incomingMode ? { recommendMode: incomingMode } : {}),
            },
          },
        });
        writeConfig(next);
        const scheduleMeta = syncScheduleSidecar(next);
        appendLog({
          kind: "schedule-saved",
          note: `${scheduleMeta.daysLabel} ${scheduleMeta.times.join(",")} · ${getRecommendModeLabel(next.schedule.mode)}`,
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

      if (name === "app_list_workspaces") {
        const lsAddr = process.env.ANTIGRAVITY_LS_ADDRESS;
        const csrf = process.env.ANTIGRAVITY_CSRF_TOKEN;
        if (!lsAddr || !csrf) {
          return formatResult({ ok: true, available: false, projects: [], conversations: [] });
        }
        try {
          const resp = await fetch(`http://${lsAddr}/product.v1.ConversationService/ListConversations`, {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              "Connect-Protocol-Version": "1",
              "x-antigravity-csrf-token": csrf,
            },
            body: JSON.stringify({ pageSize: 30, includeArchived: false }),
            signal: AbortSignal.timeout(8_000),
          });
          if (!resp.ok) {
            return formatResult({ ok: true, available: false, projects: [], conversations: [], error: `HTTP ${resp.status}` });
          }
          const data = await resp.json().catch(() => ({}));
          const rawList = Array.isArray(data?.conversations) ? data.conversations : [];
          const projMap = new Map();
          const conversations = rawList.slice(0, 15).map((c) => {
            const projectId = String(c?.metadata?.projectId || "").trim();
            const title = String(c?.annotations?.title || c?.state?.summary || "").trim().slice(0, 48);
            const id = String(c?.id || "");
            if (projectId && projectId !== "outside-of-project") {
              if (!projMap.has(projectId)) {
                projMap.set(projectId, { projectId, latestTitle: title || projectId.slice(0, 8), count: 1 });
              } else {
                projMap.get(projectId).count++;
              }
            }
            return { id, projectId, title: title || id.slice(0, 8) };
          });
          return formatResult({
            ok: true,
            available: true,
            projects: [...projMap.values()],
            conversations,
          });
        } catch (err) {
          return formatResult({ ok: true, available: false, projects: [], conversations: [], error: String(err?.message || err) });
        }
      }

      if (name === "app_trigger_agent_run") {
        const cfg = readConfig();
        const prompt = String(args.prompt || "").trim();
        const title = String(args.title || "QQ音乐逛歌与留评").trim();
        const projectId = String(args.projectId ?? cfg.trigger?.projectId ?? "").trim();
        const model = ["flash", "pro", "flash_lite"].includes(args.model)
          ? args.model
          : (["flash", "pro", "flash_lite"].includes(cfg.trigger?.model) ? cfg.trigger.model : "flash");
        if (!prompt) return formatResult({ ok: false, fallbackCopy: false, error: "缺少触发指令" });
        const lsAddr = process.env.ANTIGRAVITY_LS_ADDRESS;
        const csrf = process.env.ANTIGRAVITY_CSRF_TOKEN;
        if (!lsAddr || !csrf) {
          return formatResult({
            ok: false,
            fallbackCopy: true,
            prompt,
            error: "当前视图无法直接新建对话，已为你准备指令文本。",
          });
        }
        try {
          const reqBody = {
            title,
            model,
            tags: ["qqmusic-companion"],
            prompt: [{ text: prompt }],
          };
          if (projectId && projectId !== "outside-of-project") {
            reqBody.projectId = projectId;
          }
          const resp = await fetch(`http://${lsAddr}/product.v1.ConversationService/CreateConversation`, {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              "Connect-Protocol-Version": "1",
              "x-antigravity-csrf-token": csrf,
            },
            body: JSON.stringify(reqBody),
            signal: AbortSignal.timeout(10_000),
          });
          if (!resp.ok) {
            return formatResult({
              ok: false,
              fallbackCopy: true,
              prompt,
              error: `新建对话返回 HTTP ${resp.status}`,
            });
          }
          const data = await resp.json().catch(() => ({}));
          const conversationId = data?.conversation?.id || "";
          appendLog({
            kind: "manual-triggered",
            note: `${title}${projectId ? ` · 项目 ${projectId.slice(0, 8)}` : ""}${conversationId ? ` (${conversationId.slice(0, 8)})` : ""}`,
          });
          return formatResult({ ok: true, conversationId, projectId, model, title });
        } catch (err) {
          return formatResult({
            ok: false,
            fallbackCopy: true,
            prompt,
            error: String(err?.message || err),
          });
        }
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
