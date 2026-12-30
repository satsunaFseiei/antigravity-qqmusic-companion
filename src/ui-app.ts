import {
  App,
  applyDocumentTheme,
  applyHostStyleVariables,
} from "@modelcontextprotocol/ext-apps";

type TabId = "overview" | "discover" | "diary" | "schedule" | "login" | "settings";
type RecommendMode = "discover_new" | "revisit_fav" | "digger";

function normalizeMode(raw: any): RecommendMode {
  if (raw === "revisit_fav" || raw === "digger") return raw;
  return "discover_new";
}

function getModeLabel(mode: RecommendMode): string {
  if (mode === "revisit_fav") return "重温收藏专辑";
  if (mode === "digger") return "Digger 淘碟";
  return "推荐新专辑";
}

function getModeTitleText(mode: RecommendMode): string {
  if (mode === "revisit_fav") return "QQ音乐重温收藏专辑";
  if (mode === "digger") return "QQ音乐 Digger 淘碟";
  return "QQ音乐推荐新专辑";
}

interface MentionTaste {
  like: string[];
  artists: string[];
  dislike: string[];
  notes: string;
  recommendMode: RecommendMode;
  cacheLimit: number;
  favAlbumTotal: number;
  favAlbumsSample: Array<{ id: number; mid: string; name: string; singer: string }>;
  syncedAt: string;
}

interface MentionTarget {
  id: string;
  name: string;
  uid: string;
  taste?: MentionTaste;
}

interface MentionSummary {
  enabled: boolean;
  mode: "none" | "single" | "multi";
  targetCount: number;
  selectedCount: number;
  selectedTargets: Array<{
    id: string;
    name: string;
    uid: string;
    favAlbumTotal: number;
    sampleCount: number;
    like: string[];
    artists: string[];
    dislike: string[];
    syncedAt: string;
  }>;
  shared: {
    memberCount: number;
    memberNames: string[];
    commonLikes: Array<{ tag: string; count: number; memberNames: string[] }>;
    unionLikes: string[];
    commonArtists: Array<{ name: string; count: number; albumHits: number; memberNames: string[] }>;
    commonAlbums: Array<{ id: number; mid: string; name: string; singer: string; count: number; memberNames: string[] }>;
    sharedDislike: string[];
    totalFavSum: number;
    unionSampleCount: number;
    summaryText: string;
  } | null;
}

interface ScheduleConfig {
  enabled: boolean;
  timezone: string;
  times: string[];
  days: number[];
  mode: RecommendMode;
  action: "discover_and_diary" | "discover_and_comment";
  useMentionTaste: boolean;
  customNote: string;
  sidecarId: string;
  lastTriggeredSlot?: string;
  lastTriggeredAt?: string;
}

interface ScheduleMeta {
  sidecarId: string;
  sidecarPath: string;
  sidecarExists: boolean;
  cron: string;
  daysLabel: string;
  times: string[];
  multiMinuteWarning: string | null;
  promptPreview: string;
}

interface TriggerConfig {
  targetMode: "current" | "auto_new" | "workspace_new";
  projectId: string;
  workspaceUri: string;
  reuseConversation: boolean;
  model: "flash" | "pro" | "flash_lite";
}

interface ReplyConfig {
  enabled: boolean;
  replyToIncoming: boolean;
  proactiveHotReply: boolean;
  whoFilter: "mention_only" | "everyone";
  whitelistUins: string[];
  dailyLimit: number;
  maxTurnsPerThread: number;
  attachMentionOnReply: boolean;
}

interface StyleLearnConfig {
  enabled: boolean;
  albumSampleCount: number;
  commentsPerAlbum: number;
  injectExamples: number;
  maxReplyChars: number;
  avoidAiCliches: boolean;
  saveImages?: boolean;
  maxImages?: number;
}

interface StyleImageItem {
  id: string;
  fileName: string;
  mime: string;
  width: number;
  height: number;
  picSize: string;
  sizeBytes: number;
  source: string;
  uploadedUrl: string;
  commentText: string;
  albumName?: string;
  singer?: string;
  praiseNum?: number;
  createdAt?: string;
  dataUrl?: string;
}

interface StyleMemorySnapshot {
  updatedAt: string;
  sourceSummary: { albumsScanned: number; albumNames: string[]; rawSeen: number; keptCount: number; imagesCount?: number; targetNames: string[] };
  stats: {
    sampleCount: number;
    medianLength: number;
    p25Length: number;
    p75Length: number;
    shortRatio: number;
    multilineRatio: number;
    punctuationStyle: string;
    topPhrases: string[];
  };
  customSummary: string;
  antiAiRules: string[];
  sampleCount: number;
  imagesCount?: number;
  previewSamples: Array<{ text: string; kind: string; albumName?: string; singer?: string; praiseNum?: number }>;
  previewImages?: StyleImageItem[];
}

interface StateSnapshot {
  version: string;
  configPath: string;
  dataDir: string;
  config: {
    self?: { musicid: number; name: string; encryptUin: string; loginType: number };
    preferences: { like: string[]; artists: string[]; dislike: string[]; preferKind: "album" | "song" };
    comment: { enabled: boolean; mode: "direct"; dailyLimit: number; dedupDays: number };
    reply?: ReplyConfig;
    styleLearn?: StyleLearnConfig;
    mention?: {
      enabled: boolean;
      name: string;
      uid: string;
      position: "prefix" | "suffix";
      targets?: MentionTarget[];
      selectedIds?: string[];
      taste?: MentionTaste;
    };
    schedule?: ScheduleConfig;
    trigger?: TriggerConfig;
    risk: { minGapMs: number; readHourly: number; readDaily: number; writeHourly: number; writeDaily: number; writeGapSec: number };
  };
  mentionSummary?: MentionSummary;
  styleMemory?: StyleMemorySnapshot;
  scheduleMeta?: ScheduleMeta;
  canCreateConversation?: boolean;
  account: { musicid: number; name: string; encryptUin: string; loginType: number };
  credentials: { present: boolean; hasKey: boolean; musicid: number; expired: boolean };
  traffic: {
    paused: boolean;
    pausedUntil: string | null;
    pauseReason: string | null;
    manualLock: boolean;
    manual: { reason?: string; verifyUrl?: string } | null;
    readToday: number;
    writeToday: number;
    limits: { readDaily: number; writeDaily: number; minGapMs: number; writeGapSec: number };
  };
  quota: { today: string; commentsToday: number; totalTargets: number; repliesToday?: number; totalReplied?: number; recentReplies?: Array<any> };
  persona: string;
  diaryPublic: string;
  diaryPrivate: string;
  recentEvents: Array<{ at: string; kind: string; title?: string; note?: string; target?: string }>;
}

const ICONS = {
  overview: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/></svg>`,
  discover: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="2.5"/><path d="M12 3a9 9 0 0 1 9 9"/></svg>`,
  diary: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20"/><path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z"/></svg>`,
  schedule: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><polyline points="12 7 12 12 15.5 14"/></svg>`,
  login: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><path d="M14 14h3v3h-3zM18 18h3v3h-3zM18 14h3M14 21h3"/></svg>`,
  settings: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><line x1="4" y1="7" x2="20" y2="7"/><line x1="4" y1="12" x2="20" y2="12"/><line x1="4" y1="17" x2="20" y2="17"/><circle cx="8" cy="7" r="2" fill="var(--bg-rail)"/><circle cx="16" cy="12" r="2" fill="var(--bg-rail)"/><circle cx="10" cy="17" r="2" fill="var(--bg-rail)"/></svg>`,
  sun: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M4.93 19.07l1.41-1.41M17.66 6.34l1.41-1.41"/></svg>`,
  moon: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/></svg>`,
  refresh: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12a9 9 0 1 1-2.64-6.36L21 8"/><polyline points="21 3 21 8 16 8"/></svg>`,
  search: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="11" cy="11" r="7"/><line x1="21" y1="21" x2="16.65" y2="16.65"/></svg>`,
};

const TAB_META: Array<{ id: TabId; title: string; placeholder: string }> = [
  { id: "overview", title: "概览", placeholder: "快捷搜索专辑或歌曲（回车跳转寻碟）..." },
  { id: "discover", title: "寻碟推荐", placeholder: "输入关键词搜索专辑、歌曲、歌单..." },
  { id: "diary", title: "听歌日记", placeholder: "筛选日记内容..." },
  { id: "schedule", title: "定时触发", placeholder: "控制板开启时可按自定义时间点直接触发..." },
  { id: "login", title: "扫码登录", placeholder: "QQ / 微信 / QQ音乐 App 扫码登录..." },
  { id: "settings", title: "系统", placeholder: "搜索全部设置项..." },
];

const app = new App({ name: "QQ音乐控制台", version: "0.1.0" }, {});

let theme: "dark" | "light" = "dark";
let activeTab: TabId = "overview";
let state: StateSnapshot | null = null;
let searchQuery = "";
let toastTimer: number | null = null;
let canSendMessage = false;
let canOpenLink = true;

// Transient view state
let depsResult: { ok: boolean; runtimeOk: boolean; items: Array<{ name: string; ok: boolean; detail: string }> } | null = null;
let discoverType: "album" | "song" | "songlist" | "singer" = "album";
let discoverItems: Array<any> = [];
let discoverDetail: any = null;
let diaryKind: "public" | "private" = "public";
let qrType: "qq" | "wx" | "mobile" = "qq";
let qrSession: { id?: string; qrType?: string; status?: string; image?: string; error?: string } | null = null;
let qrPollTimer: number | null = null;
let busyKey = "";
let scheduleDraft: ScheduleConfig | null = null;
let scheduleWatchTimer: number | null = null;
let expandMentionAlbums = false;
let mentionCacheLimitDraft: number | null = null;
let editingMentionTargetId: string | null = null;
let mentionFormNameDraft = "";
let mentionFormUidDraft = "";
let activeTasteTargetId: string | null = null;
let lastFallbackPrompt = "";
let triggerDraft: TriggerConfig | null = null;
let workspaceListCache: Array<{ projectId: string; latestTitle: string; count: number }> | null = null;
let discoverReplyTarget: { id: string; rootId: string; nick: string; content: string } | null = null;
let discoverSelectedImageId = "";
let replyScanResult: { checkedTargets: number; trackedCount: number; pendingReplies: Array<any>; errors?: Array<any> } | null = null;
let expandStyleSamples = false;
let styleImagesCache: StyleImageItem[] = [];
let styleImagesLoaded = false;

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props: Record<string, any> | null = {},
  ...children: Array<Node | string | null | undefined | false>
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v === null || v === undefined || v === false) continue;
    if (k === "class") node.className = String(v);
    else if (k === "text") node.textContent = String(v);
    else if (k.startsWith("on") && typeof v === "function") node.addEventListener(k.slice(2).toLowerCase(), v);
    else if (k === "checked" || k === "disabled" || k === "value" || k === "selected") (node as any)[k] = v;
    else node.setAttribute(k, String(v));
  }
  for (const c of children) {
    if (c === null || c === undefined || c === false) continue;
    node.appendChild(typeof c === "string" ? document.createTextNode(c) : c);
  }
  return node;
}

function showToast(msg: string, kind: "ok" | "err" | "info" = "info", verifyUrl = "") {
  const root = document.getElementById("toastRoot");
  if (!root) return;
  root.innerHTML = "";
  const toast = el("div", { class: `toast ${kind === "info" ? "" : kind}` },
    el("span", { text: msg }),
    verifyUrl
      ? el("button", { class: "link-btn", text: "打开验证页", onclick: () => openExternal(verifyUrl) })
      : null,
  );
  root.appendChild(toast);
  if (toastTimer) window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => { root.innerHTML = ""; }, 4500);
}

async function openExternal(url: string) {
  if (!url) return;
  try {
    if (canOpenLink) await app.openLink({ url });
    else window.open(url, "_blank", "noopener,noreferrer");
  } catch {
    showToast("无法打开链接：" + url, "err");
  }
}

async function callTool<T = any>(name: string, args: Record<string, any> = {}): Promise<T> {
  const res = await app.callServerTool({ name, arguments: args });
  if (res.isError) {
    const errText = res.content?.find((c: any) => c.type === "text")?.text || "调用失败";
    throw new Error(errText);
  }
  return (res.structuredContent ?? {}) as T;
}

async function refreshState(silent = false) {
  try {
    state = await callTool<StateSnapshot>("app_get_state");
    render();
  } catch (e: any) {
    if (!silent) showToast(`刷新失败：${e.message || e}`, "err");
  }
}

function applyTheme(next: "dark" | "light") {
  theme = next;
  document.documentElement.setAttribute("data-theme", next);
  applyDocumentTheme(next);
  const btn = document.getElementById("btnTheme");
  if (btn) btn.innerHTML = next === "dark" ? ICONS.sun : ICONS.moon;
}

function stopQrPoll() {
  if (qrPollTimer !== null) {
    window.clearTimeout(qrPollTimer);
    qrPollTimer = null;
  }
}

function formatTime(iso: string) {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso.slice(0, 16);
  return `${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")} ${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}

function eventLabel(kind: string) {
  const map: Record<string, string> = {
    "login-success": "扫码登录成功",
    "draft-added": "新增草稿",
    "draft-queued": "草稿入队",
    "draft-dropped": "否决草稿",
    "comment-sent": "已发表评论",
    "reply-sent": "已回复评论",
    "comment-failed": "评论发送失败",
    "diary-public": "更新公开日记",
    "diary-private": "更新私人笔记",
    "config-saved": "保存配置",
    "traffic-resumed": "解除风控锁",
    "mention-taste-synced": "同步 @ 对象喜好",
    "schedule-saved": "同步定时触发",
    "schedule-triggered": "定时自动触发",
    "manual-triggered": "手动触发逛歌",
    "style-learned": "学习真人语感",
  };
  return map[kind] || kind;
}

async function copyTextSafe(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {}
  try {
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand("copy");
    document.body.removeChild(ta);
    return ok;
  } catch {
    return false;
  }
}

function ensureTriggerDraft(cfg: StateSnapshot["config"]): TriggerConfig {
  if (triggerDraft) return triggerDraft;
  const t = cfg.trigger;
  triggerDraft = {
    targetMode: t?.targetMode === "current" || t?.targetMode === "workspace_new" ? t.targetMode : "auto_new",
    projectId: t?.projectId || "",
    workspaceUri: t?.workspaceUri || "",
    reuseConversation: t?.reuseConversation !== false,
    model: t?.model === "pro" || t?.model === "flash_lite" ? t.model : "flash",
  };
  return triggerDraft;
}

async function sendNewViaHost(prompt: string): Promise<boolean> {
  if (!canSendMessage) return false;
  try {
    await (app as any).sendMessage({
      role: "user",
      content: [{ type: "text", text: prompt }],
      _meta: { "com.google.antigravity/message": { target: "new" } },
    });
    return true;
  } catch {
    return false;
  }
}

async function askAgent(prompt: string, title = "QQ音乐逛歌与留评") {
  const trig = state?.config?.trigger || {
    targetMode: "auto_new",
    projectId: "",
    workspaceUri: "",
    reuseConversation: true,
    model: "flash",
  };
  const mode = trig.targetMode || "auto_new";

  if (mode === "current" && canSendMessage) {
    try {
      await app.sendMessage({ role: "user", content: [{ type: "text", text: prompt }] });
      lastFallbackPrompt = "";
      showToast("已发送到当前对话", "ok");
      return;
    } catch (e: any) {
      showToast("发送到当前对话失败：" + (e?.message || e), "err");
      return;
    }
  }

  if (mode === "auto_new" && canSendMessage) {
    const ok = await sendNewViaHost(prompt);
    if (ok) {
      lastFallbackPrompt = "";
      showToast("已在当前工作空间自动开启新对话执行", "ok");
      await refreshState(true);
      return;
    }
  }

  try {
    const res = await callTool<any>("app_trigger_agent_run", {
      prompt,
      title,
      projectId: mode === "workspace_new" ? (trig.projectId || "") : "",
      model: trig.model || "flash",
    });
    if (res?.ok) {
      lastFallbackPrompt = "";
      const where = res.projectId ? `（项目 ${String(res.projectId).slice(0, 8)}）` : "";
      showToast(`已开启新对话并开始执行${where}`, "ok");
      await refreshState(true);
      return;
    }
    if (canSendMessage) {
      const ok = await sendNewViaHost(prompt);
      if (ok) {
        lastFallbackPrompt = "";
        showToast("已降级为当前工作空间自动开启新对话执行", "ok");
        return;
      }
    }
    if (res?.fallbackCopy) {
      lastFallbackPrompt = prompt;
      const copied = await copyTextSafe(prompt);
      showToast(
        copied
          ? "已复制指令到剪贴板，请在对话中粘贴发送"
          : "无法自动新建对话，请点击下方复制指令",
        "info",
      );
      render();
      return;
    }
    showToast(res?.error || "触发失败", "err");
  } catch (e: any) {
    lastFallbackPrompt = prompt;
    const copied = await copyTextSafe(prompt);
    showToast(
      copied
        ? "已复制指令到剪贴板，请在对话中粘贴发送"
        : `触发失败：${e?.message || e}`,
      copied ? "info" : "err",
    );
    render();
  }
}

function getSelectedTargets(cfg: StateSnapshot["config"]): MentionTarget[] {
  const targets = Array.isArray(cfg.mention?.targets) ? cfg.mention!.targets! : [];
  const selectedIds = Array.isArray(cfg.mention?.selectedIds) ? cfg.mention!.selectedIds! : [];
  const byId = new Map(targets.map((t) => [t.id, t]));
  const selected = selectedIds.map((id) => byId.get(id)).filter(Boolean) as MentionTarget[];
  if (selected.length > 0) return selected;
  const legacyName = (cfg.mention?.name || "").replace(/^@+/, "").trim();
  if (legacyName || cfg.mention?.uid) {
    return [{ id: cfg.mention?.uid || legacyName, name: legacyName || cfg.mention?.uid || "", uid: cfg.mention?.uid || "", taste: cfg.mention?.taste }];
  }
  return [];
}

function formatMentionDisplay(cfg: StateSnapshot["config"]): string {
  const sel = getSelectedTargets(cfg);
  if (sel.length > 0) return sel.map((t) => `@${t.name}`).join(" ");
  const raw = (cfg.mention?.name || "").replace(/^@+/, "").trim();
  return raw ? `@${raw}` : "";
}

function buildCommentActionClause(cfg: StateSnapshot["config"]): string {
  if (!cfg.comment?.enabled) {
    return "（当前已关闭评论功能，只写公开日记即可，不要留评）。";
  }
  const tags = formatMentionDisplay(cfg);
  const mentionHint = cfg.mention?.enabled && tags
    ? `，并按配置自动附带 ${tags}`
    : "";
  return `，并直接发表 1 条真诚评论（通过 qqm comment --go，严格遵守每日上限、冷却与风控保护）${mentionHint}。`;
}

function buildPersonaClause(): string {
  const p = String(state?.persona || "").trim();
  if (!p) return "";
  return `。起草评论与公开日记时必须严格遵循我的【专属乐评人设】（若要求结尾打上专属签名/标签，务必加在评论末尾）：「${p.slice(0, 600)}」（注意：结尾标记请用自然词句如「整专已听。」，避免使用 [xxx · YYYY-MM-DD] 方括号日期模板以免触发平台机审仅自己可见）`;
}

function buildStyleClauseFromState(): string {
  const sCfg = state?.config?.styleLearn;
  if (sCfg && sCfg.enabled === false) return "";
  const mem = state?.styleMemory;
  const maxChars = sCfg?.maxReplyChars ?? 45;
  const parts: string[] = [`字数控制在约 ${Math.min(maxChars, mem?.stats?.p75Length || maxChars)} 字以内（参考上限 ${maxChars} 字）`];
  if (mem?.stats?.sampleCount) {
    parts.push(`语料统计（${mem.stats.sampleCount} 条）：中位 ${mem.stats.medianLength} 字，${Math.round(mem.stats.shortRatio * 100)}% 在 40 字内，${mem.stats.punctuationStyle || "口语短句为主"}`);
  }
  if (mem?.customSummary) {
    parts.push(`风格提炼：${mem.customSummary.slice(0, 300)}`);
  }
  if (sCfg?.avoidAiCliches !== false && mem?.antiAiRules?.length) {
    parts.push(`去 AI 味铁律：${mem.antiAiRules.slice(0, 4).join("；")}`);
  }
  if (mem?.previewSamples?.length) {
    const ex = mem.previewSamples
      .slice(0, 6)
      .map((s) => `「${String(s.text).replace(/\s+/g, " ").trim().slice(0, 60)}」`)
      .join(" ");
    parts.push(`社区真实例句（只学语气与节奏，不照抄）：${ex}`);
  }
  return `。请严格遵守【真人语感记忆】：${parts.join("。")}`;
}

function buildQuickPrompt(cfg: StateSnapshot["config"], modeOverride?: RecommendMode): string {
  const mode = normalizeMode(modeOverride || cfg.mention?.taste?.recommendMode || cfg.schedule?.mode);
  const selected = getSelectedTargets(cfg);
  const tagsText = selected.map((t) => `@${t.name}`).join("、");
  const isMulti = selected.length >= 2;
  const shared = state?.mentionSummary?.shared;
  const taste = cfg.mention?.taste;
  const tasteBits: string[] = [];
  if (isMulti && shared) {
    if (shared.commonLikes.length) tasteBits.push(`共同风格：${shared.commonLikes.slice(0, 6).map((x) => `${x.tag}(${x.count}人)`).join(" / ")}`);
    else if (shared.unionLikes.length) tasteBits.push(`风格并集：${shared.unionLikes.slice(0, 8).join(" / ")}`);
    if (shared.commonArtists.length) tasteBits.push(`共同常听：${shared.commonArtists.slice(0, 6).map((x) => x.name).join("、")}`);
    if (shared.commonAlbums.length) tasteBits.push(`共藏专辑：${shared.commonAlbums.slice(0, 4).map((a) => `《${a.name}》`).join("、")}`);
    if (shared.sharedDislike.length) tasteBits.push(`合并避雷：${shared.sharedDislike.join(" / ")}`);
  } else if (tagsText && taste) {
    if (taste.like?.length) tasteBits.push(`风格：${taste.like.join(" / ")}`);
    if (taste.artists?.length) tasteBits.push(`常听：${taste.artists.slice(0, 8).join("、")}`);
    if (taste.dislike?.length) tasteBits.push(`避雷：${taste.dislike.join(" / ")}`);
    if (taste.notes) tasteBits.push(`备注：${taste.notes}`);
  }
  const clause = buildCommentActionClause(cfg);
  const personaClause = buildPersonaClause();
  const styleClause = buildStyleClauseFromState();
  const replyCfg = cfg.reply;
  const replyParts: string[] = [];
  if (replyCfg?.enabled) {
    const whoTip = replyCfg.whoFilter === "everyone" ? "所有人" : "已配置的 @ 指定人或白名单用户";
    if (replyCfg.replyToIncoming !== false) {
      replyParts.push(`先运行 qqm replies-scan 巡检新回复（仅筛选${whoTip}，单楼层最多 ${replyCfg.maxTurnsPerThread ?? 2} 轮），有合适新回复就用 qqm comment --reply-id <replyToCmId> --root-id <rootCmId> --go 真诚回复`);
    }
    if (replyCfg.proactiveHotReply !== false) {
      replyParts.push(`逛歌读热评时遇到有共鸣的热评或好友评论也可挑 1 条用 --reply-id 礼貌搭话（遵守每日回复上限 ${replyCfg.dailyLimit ?? 3} 条）`);
    }
  }
  const replyClause = replyParts.length ? `。另外开启了自动回复：${replyParts.join("；")}` : "";
  if (mode === "revisit_fav") {
    const who = tagsText || "目标好友";
    const multiTip = isMulti ? "（优先挑大家共同收藏或共同常听歌手的旧专）" : "";
    const tasteLine = tasteBits.length ? `（参考喜好：${tasteBits.join("；")}）` : "";
    return `请用 qqmusic-companion 插件检查状态，进入【重温收藏专辑】模式：从已记住的 ${who} 公开收藏专辑${multiTip}${tasteLine}中挑出 2 张值得重温的旧专（必要时可用 qqm user-albums 翻页），读取热评后把重温推荐写入公开日记${clause}${replyClause}${personaClause}${styleClause}`;
  }
  if (mode === "digger") {
    const refLine = tasteBits.length
      ? (isMulti
        ? `，结合多人（${tagsText}）共同喜好交集（${tasteBits.join("；")}）`
        : `，结合 ${tagsText} 的喜好（${tasteBits.join("；")}）`)
      : "";
    return `请用 qqmusic-companion 插件检查状态，进入【Digger 淘碟（真小众高质量专辑挖掘）】模式：务必先运行 qqm digger（通过相似独立音乐人裂变与深层分页量化筛碟），按我的口味${refLine}，严格筛选「真正小众且高质量」的专辑（专辑评论数 3~800 条、曲目 ≥ 4 首优先全长专辑、绝不推荐大众爆款/翻唱/DJ拼盘/口水热歌，并避开已收藏与历史日记推荐），挑选 2 张冷门佳作细读曲目、厂牌/流派与乐评，把深度推荐写入公开日记${clause}${replyClause}${personaClause}${styleClause}`;
  }
  const preferText = cfg.preferences?.preferKind === "song" ? "单曲" : "值得整专听的专辑";
  const refLine = tasteBits.length
    ? (isMulti
      ? `，并结合多人（${tagsText}）共同喜好分析（${tasteBits.join("；")}）避开多方已收藏`
      : `，并结合 ${tagsText} 的喜好（${tasteBits.join("；")}）避开双方已收藏`)
    : "";
  return `请用 qqmusic-companion 插件检查状态，进入【推荐新专辑】模式：按我的口味${refLine}，找 2 张${preferText}，读取热评后把推荐写入公开日记${clause}${replyClause}${personaClause}${styleClause}`;
}

function ensureScheduleDraft(cfg: StateSnapshot["config"]): ScheduleConfig {
  if (scheduleDraft) return scheduleDraft;
  const s = cfg.schedule;
  scheduleDraft = {
    enabled: Boolean(s?.enabled),
    timezone: s?.timezone || "Asia/Shanghai",
    times: Array.isArray(s?.times) && s!.times.length ? [...s!.times] : ["21:30"],
    days: Array.isArray(s?.days) && s!.days.length ? [...s!.days] : [0, 1, 2, 3, 4, 5, 6],
    mode: normalizeMode(s?.mode),
    action: s?.action === "discover_and_diary" ? "discover_and_diary" : "discover_and_comment",
    useMentionTaste: s?.useMentionTaste !== false,
    customNote: s?.customNote || "",
    sidecarId: s?.sidecarId || "qqmusic-companion-schedule",
  };
  return scheduleDraft;
}

function formatDaysShort(days: number[]): string {
  const clean = [...new Set(days)].sort((a, b) => a - b);
  if (!clean.length || clean.length === 7) return "每天";
  const key = clean.join(",");
  if (key === "1,2,3,4,5") return "工作日";
  if (key === "0,6") return "周末";
  const names = ["日", "一", "二", "三", "四", "五", "六"];
  return `周${clean.map((d) => names[d]).join("/")}`;
}

function computeNextTrigger(sched: ScheduleConfig): string {
  if (!sched.enabled) return "未开启（打开上方总开关后在控制板内自动触发）";
  const days = sched.days?.length ? sched.days : [0, 1, 2, 3, 4, 5, 6];
  const times = (sched.times?.length ? sched.times : ["21:30"])
    .map((t) => {
      const m = t.match(/^(\d{2}):(\d{2})$/);
      return m ? { h: Number(m[1]), min: Number(m[2]), text: t } : null;
    })
    .filter(Boolean) as Array<{ h: number; min: number; text: string }>;
  times.sort((a, b) => (a.h !== b.h ? a.h - b.h : a.min - b.min));
  const now = new Date();
  for (let offset = 0; offset <= 7; offset++) {
    const base = new Date(now.getFullYear(), now.getMonth(), now.getDate() + offset, 0, 0, 0, 0);
    if (!days.includes(base.getDay())) continue;
    for (const tm of times) {
      const cand = new Date(base.getFullYear(), base.getMonth(), base.getDate(), tm.h, tm.min, 0, 0);
      const diffMs = cand.getTime() - now.getTime();
      if (diffMs > 10_000) {
        const diffMin = Math.round(diffMs / 60_000);
        const hLeft = Math.floor(diffMin / 60);
        const mLeft = diffMin % 60;
        const leftText = hLeft > 0 ? `${hLeft} 小时 ${mLeft} 分钟后` : `${Math.max(1, mLeft)} 分钟后`;
        const dayPrefix = offset === 0 ? "今天" : offset === 1 ? "明天" : `${cand.getMonth() + 1}-${cand.getDate()}`;
        return `${dayPrefix} ${tm.text}（约 ${leftText}）`;
      }
    }
  }
  return "等待下一个匹配时间点";
}

function startScheduleWatcher() {
  if (scheduleWatchTimer !== null) return;
  scheduleWatchTimer = window.setInterval(async () => {
    if (!state?.config?.schedule?.enabled || !(canSendMessage || state?.canCreateConversation)) return;
    const sched = state.config.schedule;
    const now = new Date();
    const dow = now.getDay();
    const days = sched.days?.length ? sched.days : [0, 1, 2, 3, 4, 5, 6];
    if (!days.includes(dow)) return;
    const hhmm = `${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}`;
    if (!sched.times?.includes(hhmm)) return;
    const ymd = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
    const slot = `${ymd} ${hhmm}`;
    if (sched.lastTriggeredSlot === slot) return;
    try {
      const claimed = await callTool<any>("app_claim_schedule_slot", { slot });
      if (claimed?.ok && claimed.claimed && state) {
        state.config = claimed.config || state.config;
        showToast(`定时时间到（${hhmm}），正在自动执行寻碟任务`, "ok");
        await askAgent(buildQuickPrompt(state.config, sched.mode));
        await refreshState(true);
      }
    } catch {
      // silent retry on next tick
    }
  }, 15_000);
}

function makeSwitch(checked: boolean, onToggle: (next: boolean) => void) {
  return el("button", {
    type: "button",
    class: "switch",
    role: "switch",
    "aria-checked": String(checked),
    onclick: () => onToggle(!checked),
  });
}

async function saveConfigPatch(patch: Record<string, any>, message = "设置已保存") {
  try {
    const res = await callTool<any>("app_save_config", { config: patch });
    if (res.ok && state) {
      state.config = res.config;
      if (res.mentionSummary) state.mentionSummary = res.mentionSummary;
      if (res.scheduleMeta) state.scheduleMeta = res.scheduleMeta;
      showToast(res.warn ? `${message}（${res.warn}）` : message, res.warn ? "info" : "ok");
      render();
    }
  } catch (e: any) {
    showToast(`保存失败：${e.message || e}`, "err");
  }
}

/* ─────────────────────────── Tabs ─────────────────────────── */

function renderOverview(container: HTMLElement) {
  if (!state) return;
  const { account, traffic, quota, config, recentEvents } = state;

  if (traffic.manualLock) {
    container.appendChild(
      el("div", { class: "alert" },
        el("span", { text: `安全验证锁停：${traffic.manual?.reason || "需人工完成安全验证"}` }),
        el("div", { class: "btn-row" },
          traffic.manual?.verifyUrl
            ? el("button", { class: "btn btn-sm", text: "验证页", onclick: () => openExternal(traffic.manual!.verifyUrl!) })
            : null,
          el("button", {
            class: "btn btn-sm btn-danger",
            text: "人工处理后解锁",
            onclick: async () => {
              await callTool("app_traffic_resume");
              showToast("已解除风控锁", "ok");
              await refreshState(true);
            },
          }),
        ),
      ),
    );
  } else if (traffic.paused) {
    container.appendChild(
      el("div", { class: "alert warn" },
        el("span", { text: `限流退避暂停至 ${formatTime(traffic.pausedUntil || "")}` }),
        el("button", {
          class: "btn btn-sm",
          text: "立即解除",
          onclick: async () => {
            await callTool("app_traffic_resume");
            showToast("已解除暂停", "ok");
            await refreshState(true);
          },
        }),
      ),
    );
  }

  container.appendChild(
    el("div", { class: "stats" },
      el("div", {
        class: "stat",
        style: "cursor:pointer",
        title: "点击前往系统设置调整每日评论上限",
        onclick: () => {
          switchTab("settings");
          window.setTimeout(() => {
            document.getElementById("quotaCard")?.scrollIntoView({ behavior: "smooth", block: "center" });
            (document.getElementById("dailyLimitInput") as HTMLInputElement | null)?.focus();
          }, 50);
        },
      },
        el("div", { class: "stat-k", text: "今日主评 / 回复 ↗" }),
        el("div", { class: "stat-v", text: `${quota.commentsToday}/${config.comment.dailyLimit} · 回 ${quota.repliesToday ?? 0}/${config.reply?.dailyLimit ?? 3}` }),
      ),
      el("div", { class: "stat" },
        el("div", { class: "stat-k", text: "今日读取请求" }),
        el("div", { class: "stat-v", text: `${traffic.readToday}` }),
      ),
      el("div", { class: "stat" },
        el("div", { class: "stat-k", text: "累计已评目标" }),
        el("div", { class: "stat-v", text: `${quota.totalTargets}` }),
      ),
    ),
  );

  // Account & Guard card
  const curMode: RecommendMode = normalizeMode(config.mention?.taste?.recommendMode);
  const selTargets = getSelectedTargets(config);
  const favTotal = config.mention?.taste?.favAlbumTotal || 0;
  const schedInfo = state.scheduleMeta
    ? ` · 定时：${state.scheduleMeta.daysLabel} ${state.scheduleMeta.times.join("/")}`
    : "";
  const tasteInfo = selTargets.length >= 2
    ? ` · 已选多人 ${selTargets.map((t) => `@${t.name}`).join(" ")}（合计 ${favTotal} 张收藏）`
    : selTargets.length === 1 && favTotal > 0
      ? ` · 已记住 @${selTargets[0].name} ${favTotal} 张收藏`
      : "";

  const styleCount = state.styleMemory?.sampleCount || 0;
  const imgCount = state.styleMemory?.imagesCount || 0;
  const styleTip = styleCount > 0 || imgCount > 0
    ? ` · 已学 ${styleCount} 条真人语感${imgCount > 0 ? ` / ${imgCount} 图` : ""}`
    : "";

  container.appendChild(
    el("div", { class: "card" },
      el("div", { class: "card-head" },
        el("div", { class: "card-title", text: "账号与风控状态" }),
        el("button", {
          class: "btn btn-sm",
          text: account?.musicid ? "管理登录" : "去扫码登录",
          onclick: () => switchTab("login"),
        }),
      ),
      el("div", {
        class: "pill-row",
        text: account?.musicid
          ? `账号：${account.name || "已登录"} (${account.musicid}) · 低频直发 · 写冷却：${config.risk.writeGapSec}s${tasteInfo}${styleTip}${schedInfo}`
          : `未登录 · 低频直发 · 扫码后可读取听歌基因与留评${schedInfo}`,
      }),
      el("div", { class: "row", style: "padding:4px 0 10px; border-bottom:none" },
        el("div", { class: "row-label", text: "逛歌模式" }),
        el("div", { class: "seg" },
          ...(
            [
              { id: "discover_new", label: "推荐新专辑" },
              { id: "revisit_fav", label: "重温收藏专辑" },
              { id: "digger", label: "Digger 淘碟" },
            ] as const
          ).map((opt) =>
            el("button", {
              class: `seg-btn ${curMode === opt.id ? "active" : ""}`,
              text: opt.label,
              onclick: () => {
                if (scheduleDraft) scheduleDraft.mode = opt.id;
                return saveConfigPatch(
                  { mention: { taste: { recommendMode: opt.id } }, schedule: { mode: opt.id } },
                  `已切换为「${opt.label}」模式`,
                );
              },
            }),
          ),
        ),
      ),
      el("div", { class: "row", style: "padding:0 0 10px; border-bottom:none" },
        el("div", { class: "row-label", text: "触发方式" }),
        el("div", { class: "seg" },
          ...(
            [
              { id: "current", label: "当前对话" },
              { id: "auto_new", label: "自动开新对话" },
              { id: "workspace_new", label: "指定工作空间" },
            ] as const
          ).map((opt) =>
            el("button", {
              class: `seg-btn ${(config.trigger?.targetMode || "auto_new") === opt.id ? "active" : ""}`,
              text: opt.label,
              onclick: () => {
                if (triggerDraft) triggerDraft.targetMode = opt.id;
                return saveConfigPatch({ trigger: { targetMode: opt.id } }, `触发方式已切为「${opt.label}」`);
              },
            }),
          ),
        ),
      ),
      el("div", { class: "btn-row" },
        el("button", {
          class: "btn btn-primary",
          text: curMode === "revisit_fav" ? "重温收藏逛一次" : curMode === "digger" ? "Digger 淘一次" : "推荐新专辑逛一次",
          onclick: () => askAgent(
            buildQuickPrompt(config, curMode),
            getModeTitleText(curMode),
          ),
        }),
        el("button", {
          class: "btn",
          text: busyKey === "deps" ? "体检中…" : "依赖体检",
          disabled: busyKey === "deps",
          onclick: async () => {
            busyKey = "deps"; render();
            try {
              depsResult = await callTool("app_deps");
              showToast(depsResult?.runtimeOk ? "运行环境就绪" : "存在异常项", depsResult?.runtimeOk ? "ok" : "err");
            } catch (e: any) { showToast(e.message, "err"); }
            busyKey = ""; render();
          },
        }),
        el("button", { class: "btn", text: "去寻碟", onclick: () => switchTab("discover") }),
        config.reply?.enabled
          ? el("button", {
              class: "btn",
              text: busyKey === "scanReply" ? "巡检中…" : "巡检新回复",
              disabled: busyKey === "scanReply",
              onclick: async () => {
                busyKey = "scanReply"; render();
                try {
                  const res = await callTool<any>("app_scan_replies", { limit: 8 });
                  if (res?.ok) {
                    replyScanResult = res;
                    if (res.quota && state) state.quota = res.quota;
                    showToast(`巡检完成：${res.checkedTargets} 个目标，待回复 ${res.pendingReplies?.length || 0} 条`, "ok");
                    if (res.pendingReplies?.length) switchTab("settings");
                  } else {
                    showToast(res?.error || "巡检失败", "err");
                  }
                } catch (e: any) { showToast(e?.message || e, "err"); }
                busyKey = ""; render();
              },
            })
          : null,
        el("button", { class: "btn", text: "定时触发", onclick: () => switchTab("schedule") }),
        el("button", { class: "btn", text: "写日记", onclick: () => switchTab("diary") }),
      ),
      lastFallbackPrompt
        ? el("div", { class: "item", style: "margin-top:10px" },
            el("div", { class: "row", style: "padding:0 0 6px; border-bottom:none" },
              el("span", { class: "row-label", text: "指令已备好（可粘贴到任意对话发送，或在对话侧边栏 + 打开直发）" }),
              el("button", {
                class: "btn btn-sm",
                text: "复制指令",
                onclick: async () => {
                  const ok = await copyTextSafe(lastFallbackPrompt);
                  showToast(ok ? "已复制指令" : "复制失败，请手动选中复制", ok ? "ok" : "err");
                },
              }),
            ),
            el("div", { class: "row-hint", style: "user-select:text; word-break:break-word", text: lastFallbackPrompt }),
          )
        : null,
      depsResult
        ? el("div", { class: "item", style: "margin-top:10px" },
            ...depsResult.items.map((it) =>
              el("div", { class: "row", style: "padding:5px 0" },
                el("span", { text: `${it.ok ? "✓" : "✗"} ${it.name}` }),
                el("span", { class: "row-hint", text: it.detail }),
              ),
            ),
          )
        : null,
    ),
  );

  // Recent events card
  const eventsCard = el("div", { class: "card" },
    el("div", { class: "card-head" },
      el("div", { class: "card-title", text: "最近动态" }),
      el("span", { class: "row-hint", text: `${recentEvents.length} 条` }),
    ),
  );
  if (!recentEvents.length) {
    eventsCard.appendChild(el("div", { class: "empty", text: "暂无操作记录。试试先去「扫码登录」或「寻碟推荐」。" }));
  } else {
    const list = el("div", { class: "event-list" });
    for (const ev of recentEvents.slice(0, 10)) {
      list.appendChild(
        el("div", { class: "event-row" },
          el("span", { text: `${eventLabel(ev.kind)}${ev.title ? " · " + ev.title : ""}${ev.note ? "：" + ev.note : ""}` }),
          el("span", { class: "event-time", text: formatTime(ev.at) }),
        ),
      );
    }
    eventsCard.appendChild(list);
  }
  container.appendChild(eventsCard);
}

let discoverDiggerMeta: any = null;

async function runDiscoverSearch(keyword?: string) {
  const kw = (keyword ?? searchQuery).trim();
  if (!kw) { showToast("请输入搜索关键词", "info"); return; }
  busyKey = "search"; discoverDetail = null; discoverDiggerMeta = null; render();
  try {
    const res = await callTool<any>("app_search", { type: discoverType, keyword: kw, num: 12 });
    if (res.ok) {
      discoverItems = res.items || [];
      showToast(`找到 ${discoverItems.length} 条结果`, "ok");
    } else {
      showToast(res.error || "搜索失败", "err");
    }
  } catch (e: any) { showToast(e.message, "err"); }
  busyKey = ""; render();
}

async function runDiscoverRecommend(kind: "guess" | "songlist" | "newsong") {
  busyKey = "rec"; discoverDetail = null; discoverDiggerMeta = null; render();
  try {
    const res = await callTool<any>("app_recommend", { kind, num: 12 });
    if (res.ok) {
      discoverItems = res.items || [];
      showToast(`已加载推荐（${discoverItems.length} 条）`, "ok");
    } else {
      showToast(res.error || "推荐获取失败", "err");
    }
  } catch (e: any) { showToast(e.message, "err"); }
  busyKey = ""; render();
}

async function runDiscoverDigger() {
  busyKey = "digger"; discoverDetail = null; discoverDiggerMeta = null; render();
  try {
    const res = await callTool<any>("app_digger_scan", {
      keyword: searchQuery.trim() || undefined,
      page: 2,
      minComments: 3,
      maxComments: 800,
      minTracks: 4,
    });
    if (res.ok) {
      discoverItems = res.items || [];
      discoverDiggerMeta = res;
      if (discoverItems.length) {
        showToast(`Digger 淘到 ${discoverItems.length} 张真小众专辑`, "ok");
      } else {
        showToast("本次深挖暂未命中符合门槛的专辑，可换个小众风格词再试", "info");
      }
    } else {
      showToast(res.error || "Digger 淘碟失败", "err", res.verifyUrl || "");
    }
  } catch (e: any) { showToast(e.message, "err"); }
  busyKey = ""; render();
}

async function loadDiscoverDetail(item: any) {
  if (item.kind !== "album" && item.kind !== "song") return;
  busyKey = "detail"; render();
  try {
    const res = await callTool<any>("app_detail", { kind: item.kind, id: item.mid || String(item.id), bizId: item.id });
    if (res.ok) discoverDetail = res;
    else showToast(res.error || "加载详情失败", "err");
  } catch (e: any) { showToast(e.message, "err"); }
  busyKey = ""; render();
}

async function loadStyleImages(force = false): Promise<void> {
  if (styleImagesLoaded && !force) return;
  try {
    const res = await callTool<any>("app_style_images_list");
    if (res?.ok && Array.isArray(res.images)) {
      styleImagesCache = res.images;
      styleImagesLoaded = true;
      render();
    }
  } catch {}
}

function renderDiscover(container: HTMLElement) {
  const bar = el("div", { class: "card" },
    el("div", { class: "btn-row", style: "justify-content:space-between" },
      el("div", { class: "seg" },
        ...(["album", "song", "songlist", "singer"] as const).map((t) =>
          el("button", {
            class: `seg-btn ${discoverType === t ? "active" : ""}`,
            text: t === "album" ? "专辑" : t === "song" ? "单曲" : t === "songlist" ? "歌单" : "歌手",
            onclick: () => { discoverType = t; render(); },
          }),
        ),
      ),
      el("button", {
        class: "btn btn-primary btn-sm",
        text: busyKey === "search" ? "搜索中…" : "搜索",
        disabled: busyKey === "search",
        onclick: () => runDiscoverSearch(),
      }),
    ),
    el("div", { class: "btn-row", style: "margin-top:8px" },
      el("button", { class: "btn btn-sm", text: "猜你喜欢", disabled: busyKey === "rec" || busyKey === "digger", onclick: () => runDiscoverRecommend("guess") }),
      el("button", { class: "btn btn-sm", text: "推荐歌单", disabled: busyKey === "rec" || busyKey === "digger", onclick: () => runDiscoverRecommend("songlist") }),
      el("button", { class: "btn btn-sm", text: "最新歌曲", disabled: busyKey === "rec" || busyKey === "digger", onclick: () => runDiscoverRecommend("newsong") }),
      el("button", {
        class: "btn btn-sm",
        text: busyKey === "digger" ? "Digger 淘碟中…" : "Digger 淘碟",
        disabled: busyKey === "rec" || busyKey === "digger",
        title: "结合个人与 @ 好友风格，跳过大众榜单定量筛选评论 3~800 条的真小众高质量专辑",
        onclick: () => runDiscoverDigger(),
      }),
    ),
  );
  container.appendChild(bar);

  if (discoverDetail) {
    const isAlbum = Boolean(discoverDetail.album);
    const meta = isAlbum ? discoverDetail.album : discoverDetail.song;
    const cmText = el("textarea", {
      class: "textarea",
      rows: 3,
      placeholder: discoverReplyTarget
        ? `写一条真诚的回复给 @${discoverReplyTarget.nick || "听友"}...`
        : "写一条真诚、有具体听感的评论...",
    });
    const detCard = el("div", { class: "card" },
      el("div", { class: "card-head" },
        el("div", null,
          el("div", { class: "item-title", text: meta.name || "" }),
          el("div", { class: "item-sub", text: `${meta.singer || ""} ${meta.publicTime ? "· " + meta.publicTime : ""}` }),
        ),
        el("div", { class: "btn-row" },
          meta.h5Url ? el("button", { class: "link-btn", text: "打开 ↗", onclick: () => openExternal(meta.h5Url) }) : null,
          el("button", { class: "btn btn-sm", text: "返回列表", onclick: () => { discoverDetail = null; discoverReplyTarget = null; render(); } }),
        ),
      ),
      isAlbum && meta.desc ? el("div", { class: "row-hint", style: "margin-bottom:8px", text: meta.desc.slice(0, 260) }) : null,
      isAlbum && Array.isArray(discoverDetail.songs) && discoverDetail.songs.length
        ? el("div", { class: "item" },
            el("div", { class: "row-label", style: "margin-bottom:4px", text: `曲目（前 ${Math.min(10, discoverDetail.songs.length)} 首）` }),
            ...discoverDetail.songs.slice(0, 10).map((s: any, idx: number) =>
              el("div", { class: "row-hint", text: `${idx + 1}. ${s.name}` }),
            ),
          )
        : null,
      !isAlbum && discoverDetail.lyric
        ? el("div", { class: "diary-view", style: "margin-top:8px; max-height:160px", text: discoverDetail.lyric.slice(0, 1200) })
        : null,
      el("div", { class: "row-col", style: "margin-top:8px" },
        el("div", { style: "display:flex; align-items:center; justify-content:space-between; gap:8px" },
          el("div", { class: "row-label", text: discoverReplyTarget ? `正在回复 @${discoverReplyTarget.nick || "听友"}` : "发表评论" }),
          discoverReplyTarget
            ? el("button", { class: "link-btn", text: "取消回复", onclick: () => { discoverReplyTarget = null; render(); } })
            : null,
        ),
        discoverReplyTarget
          ? el("div", { class: "pill-row", text: `原评论：${discoverReplyTarget.content.slice(0, 80)}` })
          : null,
        cmText,
        (() => {
          const imgs = styleImagesCache.length ? styleImagesCache : (state?.styleMemory?.previewImages || []);
          const picked = imgs.find((i) => i.id === discoverSelectedImageId) || null;
          if (!imgs.length && !discoverSelectedImageId) return null;
          const imgSel = el("select", {
            class: "select",
            style: "min-width:150px; height:28px; font-size:11.5px",
            onchange: (e: Event) => {
              discoverSelectedImageId = (e.target as HTMLSelectElement).value;
              render();
            },
          },
            el("option", { value: "", text: "不附带配图", selected: !discoverSelectedImageId }),
            ...imgs.map((img) =>
              el("option", {
                value: img.id,
                text: `${img.commentText ? img.commentText.slice(0, 14) : (img.albumName || img.id)}${img.picSize ? ` (${img.picSize})` : ""}`,
                selected: img.id === discoverSelectedImageId,
              }),
            ),
          );
          return el("div", { class: "style-img-picker" },
            picked?.dataUrl ? el("img", { class: "style-img-mini", src: picked.dataUrl, alt: picked.commentText || picked.id }) : null,
            el("span", { class: "row-hint", style: "margin:0", text: "可选配图：" }),
            imgSel,
            picked
              ? el("button", { class: "link-btn", text: "清除", onclick: () => { discoverSelectedImageId = ""; render(); } })
              : null,
          );
        })(),
        el("div", { class: "btn-row" },
          el("button", {
            class: "btn btn-primary btn-sm",
            text: busyKey === "post" ? "发送中…" : (discoverReplyTarget ? "发送回复" : "直接发表评论"),
            disabled: busyKey === "post",
            onclick: async () => {
              if (!cmText.value.trim() && !discoverSelectedImageId) { showToast("请先输入正文或选择配图", "err"); return; }
              busyKey = "post"; render();
              try {
                const payload: Record<string, any> = {
                  bizType: isAlbum ? "album" : "song",
                  bizId: meta.id,
                  title: meta.name,
                  content: cmText.value.trim(),
                };
                if (discoverReplyTarget) {
                  payload.replyId = discoverReplyTarget.id;
                  payload.rootId = discoverReplyTarget.rootId;
                  payload.replyNick = discoverReplyTarget.nick;
                }
                if (discoverSelectedImageId) {
                  payload.imageId = discoverSelectedImageId;
                }
                const res = await callTool<any>("app_comment_post", payload);
                if (state && res.quota) state.quota = res.quota;
                if (state && res.traffic) state.traffic = res.traffic;
                if (res.ok) {
                  cmText.value = "";
                  discoverSelectedImageId = "";
                  const wasReply = Boolean(discoverReplyTarget);
                  discoverReplyTarget = null;
                  showToast(`${wasReply ? "已回复评论" : "已发表评论"}${res.picUrl ? "（带图）" : ""}（cmId=${res.cmId || "ok"}）`, "ok");
                } else {
                  const errText = res.noImagePermission
                    ? `无法带图：${res.hint || res.msg || "无图片权限（评论学分需达100）"}`
                    : (res.error || res.msg || "未知错误");
                  showToast(`发送失败：${errText}`, "err", res.verifyUrl || "");
                }
              } catch (e: any) {
                showToast(`发送失败：${e?.message || e}`, "err");
              } finally {
                busyKey = ""; render();
              }
            },
          }),
          canSendMessage
            ? el("button", {
                class: "btn btn-sm",
                text: "让 AI 写评直发",
                onclick: () => {
                  const cfg = state?.config;
                  const target = `${isAlbum ? "专辑" : "单曲"}《${meta.name}》（${meta.singer}，bizId=${meta.id}，mid=${meta.mid}）`;
                  const tags = cfg ? formatMentionDisplay(cfg) : "";
                  const mentionHint = cfg?.mention?.enabled && tags
                    ? `，并按配置自动附带 ${tags}`
                    : "";
                  const action = cfg?.comment?.enabled === false
                    ? "写一段推荐摘要写入公开日记（当前已关闭评论，不要发表）"
                    : `通过 qqm comment --go 直接发表 1 条真诚不浮夸的评论${mentionHint}`;
                  return askAgent(`请帮我基于${target}的热评和特色，${action}${buildPersonaClause()}${buildStyleClauseFromState()}。`);
                },
              })
            : null,
        ),
      ),
      Array.isArray(discoverDetail.comments) && discoverDetail.comments.length
        ? el("div", { style: "margin-top:10px" },
            el("div", { class: "row-label", text: "热评氛围" }),
            ...discoverDetail.comments.slice(0, 6).map((c: any) =>
              el("div", { class: "item" },
                el("div", { class: "item-top" },
                  el("span", { class: "row-label", text: c.nick || "听友" }),
                  el("div", { style: "display:flex; gap:8px; align-items:center" },
                    el("span", { class: "row-hint", text: `👍 ${c.praiseNum || 0}` }),
                    c.id
                      ? el("button", {
                          class: "link-btn",
                          text: "回复",
                          onclick: () => {
                            discoverReplyTarget = {
                              id: c.id,
                              rootId: c.id,
                              nick: c.nick || "听友",
                              content: String(c.content || ""),
                            };
                            render();
                          },
                        })
                      : null,
                  ),
                ),
                el("div", { class: "row-hint", style: "color:var(--text-2); margin-top:4px", text: c.content || (c.pic ? "[图片评论]" : "") }),
                c.pic
                  ? el("div", { class: "btn-row", style: "margin-top:4px" },
                      el("span", { class: "title-badge", text: `含配图${c.picSize ? ` ${c.picSize}` : ""}` }),
                      el("button", {
                        class: "link-btn",
                        text: "收藏此图",
                        onclick: async () => {
                          const res = await callTool<any>("app_style_image_add", {
                            url: c.pic,
                            picSize: c.picSize || "",
                            caption: String(c.content || "").slice(0, 60),
                            albumName: meta.name || "",
                          });
                          if (res?.ok && state) {
                            state.styleMemory = res.styleMemory;
                            styleImagesCache = res.images || [];
                            styleImagesLoaded = true;
                            showToast("已收藏到真人配图库", "ok");
                            render();
                          } else {
                            showToast(res?.error || "收藏图片失败", "err");
                          }
                        },
                      }),
                    )
                  : null,
              ),
            ),
          )
        : null,
    );
    container.appendChild(detCard);
    return;
  }

  if (!discoverItems.length) {
    container.appendChild(el("div", { class: "card" }, el("div", { class: "empty", text: "在上方搜索框输入关键词回车，或点击「猜你喜欢 / 推荐歌单」。" })));
    return;
  }

  const listCard = el("div", { class: "card" },
    el("div", { class: "card-head" },
      el("div", { class: "card-title", text: discoverDiggerMeta ? `Digger 真小众矿脉（${discoverItems.length}）` : `结果（${discoverItems.length}）` }),
    ),
    discoverDiggerMeta
      ? el("div", {
          class: "pill-row",
          text: `种子：${(discoverDiggerMeta.seedsUsed?.styleSeeds || []).slice(0, 4).join(" / ") || "独立挖掘"}${discoverDiggerMeta.similarArtistsUsed?.length ? ` · 相似关联：${discoverDiggerMeta.similarArtistsUsed.slice(0, 3).join("、")}` : ""} · 已过滤大众热门 ${(discoverDiggerMeta.bridgeStats?.tooMainstream || 0) + (discoverDiggerMeta.stats?.tooMainstream || 0)} 张`,
        })
      : null,
  );
  for (const it of discoverItems) {
    const canInspect = it.kind === "album" || it.kind === "song";
    const isDiggerPick = typeof it.diggerScore === "number";
    const diggerBadge = isDiggerPick
      ? `${it.diggerTier || "小众"} · 评分 ${it.diggerScore}`
      : (it.kind === "album" ? "专辑" : it.kind === "song" ? "单曲" : it.kind === "playlist" ? "歌单" : "歌手");
    const subParts = [
      it.singer || "",
      it.publicTime || "",
      it.album ? `《${it.album}》` : "",
      typeof it.commentCount === "number" ? `评论 ${it.commentCount} 条` : "",
      typeof it.totalSongs === "number" && it.totalSongs > 0 ? `${it.totalSongs} 曲` : "",
      it.company || it.genre || "",
    ].filter(Boolean);
    listCard.appendChild(
      el("div", { class: "item" },
        el("div", { class: "item-top" },
          el("div", null,
            el("span", { class: "item-title", text: it.name || "" }),
            el("span", { class: "tag", text: diggerBadge }),
          ),
          el("div", { class: "btn-row" },
            canInspect ? el("button", { class: "btn btn-sm", text: "详情 / 热评", onclick: () => loadDiscoverDetail(it) }) : null,
            it.h5Url ? el("button", { class: "link-btn", text: "打开 ↗", onclick: () => openExternal(it.h5Url) }) : null,
          ),
        ),
        el("div", { class: "item-sub", text: subParts.join(" · ") }),
        Array.isArray(it.diggerReasons) && it.diggerReasons.length
          ? el("div", { class: "row-hint", style: "margin-top:3px", text: `淘碟依据：${it.diggerReasons.join(" / ")}` })
          : null,
      ),
    );
  }
  container.appendChild(listCard);
}

function renderDiary(container: HTMLElement) {
  if (!state) return;
  const text = diaryKind === "public" ? state.diaryPublic : state.diaryPrivate;
  const q = searchQuery.trim().toLowerCase();
  const display = q
    ? text.split(/\n(?=## )/).filter((sec) => sec.toLowerCase().includes(q)).join("\n")
    : text;

  const ta = el("textarea", { class: "textarea", rows: 3, placeholder: diaryKind === "public" ? "记录今天的推荐与听感..." : "记录私人听歌笔记..." });

  container.appendChild(
    el("div", { class: "card" },
      el("div", { class: "card-head" },
        el("div", { class: "seg" },
          el("button", { class: `seg-btn ${diaryKind === "public" ? "active" : ""}`, text: "公开推荐日记", onclick: () => { diaryKind = "public"; render(); } }),
          el("button", { class: `seg-btn ${diaryKind === "private" ? "active" : ""}`, text: "私人听歌笔记", onclick: () => { diaryKind = "private"; render(); } }),
        ),
      ),
      el("div", { class: "diary-view", text: display || "还没有记录。可以在下方追加第一条听歌日记。" }),
      el("div", { class: "row-col", style: "margin-top:10px" },
        ta,
        el("div", { class: "btn-row", style: "justify-content:flex-end" },
          el("button", {
            class: "btn btn-primary btn-sm",
            text: "追加到日记",
            onclick: async () => {
              if (!ta.value.trim()) { showToast("内容不能为空", "err"); return; }
              const res = await callTool<any>("app_diary_append", { kind: diaryKind, text: ta.value.trim() });
              if (res.ok && state) {
                state.diaryPublic = res.diaryPublic;
                state.diaryPrivate = res.diaryPrivate;
                ta.value = "";
                showToast("已写入听歌日记", "ok");
                render();
              }
            },
          }),
        ),
      ),
    ),
  );
}

async function startQr() {
  stopQrPoll();
  busyKey = "qr";
  qrSession = { status: "starting", qrType };
  render();
  try {
    const res = await callTool<any>("app_qr_start", { type: qrType });
    if (!res.ok) {
      qrSession = { status: "error", error: res.error || "生成二维码失败" };
      busyKey = ""; render(); return;
    }
    qrSession = res;
    busyKey = ""; render();
    const pollId = res.id;
    const poll = async () => {
      try {
        const pr = await callTool<any>("app_qr_poll", { id: pollId });
        if (!qrSession || qrSession.id !== pollId) return;
        qrSession = { ...qrSession, ...pr };
        if (pr.status === "success" && pr.account) {
          stopQrPoll();
          showToast(`登录成功：${pr.account.name}`, "ok");
          await refreshState(true);
          return;
        }
        if (!pr.ok && pr.error) {
          stopQrPoll();
          qrSession = { ...qrSession, status: "error", error: pr.error };
          showToast(`登录检查失败：${pr.error}`, "err");
          render();
          return;
        }
        if (pr.status === "waiting" || pr.status === "scanned") {
          render();
          qrPollTimer = window.setTimeout(poll, 2000);
        } else {
          stopQrPoll();
          render();
        }
      } catch (e: any) {
        stopQrPoll();
        qrSession = { status: "error", error: e.message || "轮询失败" };
        render();
      }
    };
    qrPollTimer = window.setTimeout(poll, 2000);
  } catch (e: any) {
    qrSession = { status: "error", error: e.message || "生成失败" };
    busyKey = ""; render();
  }
}

function renderLogin(container: HTMLElement) {
  if (!state) return;
  const { account, credentials } = state;
  const statusText: Record<string, string> = {
    starting: "正在生成二维码…",
    waiting: `请使用手机 ${qrType === "wx" ? "微信" : qrType === "mobile" ? "QQ音乐 App" : "QQ"} 扫码登录（建议先用小号测试）`,
    scanned: "已扫码，请在手机上点击确认登录",
    expired: "二维码已过期，请重新生成",
    refused: "已在手机端拒绝登录",
    cancelled: "已取消本次登录",
    success: "登录成功，凭据已安全保存至本地",
  };

  container.appendChild(
    el("div", { class: "card" },
      el("div", { class: "card-head" },
        el("div", { class: "card-title", text: "当前账号" }),
        el("span", { class: `title-badge ${credentials.present && !credentials.expired ? "ok" : "warn"}`, text: credentials.present ? (credentials.expired ? "可能过期" : "已保存凭据") : "未登录" }),
      ),
      el("div", {
        class: "pill-row",
        text: account?.musicid ? `${account.name || "QQ音乐用户"} · musicid ${account.musicid}` : "尚未绑定 QQ 音乐账号",
      }),
      el("div", { class: "btn-row" },
        el("button", {
          class: "btn btn-sm",
          text: "校验并刷新登录态",
          disabled: !credentials.present || busyKey === "whoami",
          onclick: async () => {
            busyKey = "whoami"; render();
            try {
              const res = await callTool<any>("app_whoami", { refresh: true });
              if (res.ok) { showToast(`登录有效：${res.account.name}`, "ok"); await refreshState(true); }
              else showToast(res.error || "登录态无效，请重新扫码", "err");
            } catch (e: any) { showToast(e.message, "err"); }
            busyKey = ""; render();
          },
        }),
      ),
    ),
  );

  const qrCard = el("div", { class: "card" },
    el("div", { class: "card-head" },
      el("div", { class: "card-title", text: "扫码登录" }),
    ),
    el("div", { class: "btn-row" },
      el("div", { class: "seg" },
        el("button", { class: `seg-btn ${qrType === "qq" ? "active" : ""}`, text: "QQ 扫码", onclick: () => { qrType = "qq"; render(); } }),
        el("button", { class: `seg-btn ${qrType === "wx" ? "active" : ""}`, text: "微信扫码", onclick: () => { qrType = "wx"; render(); } }),
        el("button", { class: `seg-btn ${qrType === "mobile" ? "active" : ""}`, text: "QQ音乐 App", onclick: () => { qrType = "mobile"; render(); } }),
      ),
      el("button", {
        class: "btn btn-primary btn-sm",
        text: busyKey === "qr" ? "生成中…" : qrSession?.image ? "重新生成" : "生成二维码",
        disabled: busyKey === "qr",
        onclick: startQr,
      }),
      qrSession?.id && (qrSession.status === "waiting" || qrSession.status === "scanned")
        ? el("button", {
            class: "btn btn-sm",
            text: "取消",
            onclick: async () => {
              const id = qrSession?.id;
              stopQrPoll();
              if (id) await callTool("app_qr_cancel", { id }).catch(() => {});
              qrSession = { status: "cancelled" };
              render();
            },
          })
        : null,
    ),
  );

  if (qrSession) {
    qrCard.appendChild(
      el("div", { class: "qr-wrap" },
        qrSession.image ? el("img", { class: "qr-img", src: qrSession.image, alt: "QQ音乐登录二维码" }) : null,
        el("div", {
          class: qrSession.error ? "alert" : "row-hint",
          style: qrSession.error ? "width:100%; margin:0; justify-content:center" : "text-align:center",
          text: qrSession.error || statusText[qrSession.status || ""] || "",
        }),
      ),
    );
  }
  qrCard.appendChild(
    el("div", { class: "row-hint", style: "margin-top:8px", text: "凭据仅本地存放在 ~/.qqmusic-ai/credentials.json，绝不回显给模型。" }),
  );
  container.appendChild(qrCard);
}

function renderSettings(container: HTMLElement) {
  if (!state) return;
  const { config, traffic, quota, dataDir, version } = state;
  const q = searchQuery.trim().toLowerCase();
  const match = (s: string) => !q || s.toLowerCase().includes(q);

  // Card 1: Storage & Runtime (Obsidian Prism style)
  if (match("存储 状态 风控 配额 体检 解锁 runtime storage traffic")) {
    container.appendChild(
      el("div", { class: "card" },
        el("div", { class: "card-head" },
          el("div", { class: "card-title", text: "运行与风控护栏" }),
          el("button", { class: "btn btn-sm", text: "刷新", onclick: () => refreshState() }),
        ),
        el("div", {
          class: "pill-row",
          text: `今日读 ${traffic.readToday}/${traffic.limits.readDaily} · 写 ${traffic.writeToday}/${traffic.limits.writeDaily} · 已评 ${quota.commentsToday}/${config.comment.dailyLimit} · 数据目录 ~/.qqmusic-ai`,
        }),
        el("div", { class: "row" },
          el("div", null,
            el("div", { class: "row-label", text: "允许写评论" }),
            el("div", { class: "row-hint", text: "关闭后仅用于搜专辑、读歌词与记日记" }),
          ),
          makeSwitch(config.comment.enabled, (v) => saveConfigPatch({ comment: { enabled: v } })),
        ),
        el("div", { class: "btn-row", style: "margin-top:8px" },
          el("button", {
            class: "btn btn-sm",
            text: "解除风控锁 / 重置退避",
            disabled: !traffic.manualLock && !traffic.paused,
            onclick: async () => {
              await callTool("app_traffic_resume");
              showToast("已解除风控锁", "ok");
              await refreshState(true);
            },
          }),
        ),
      ),
    );
  }

  // Card 2: @ Mention multi-target roster configuration
  if (match("提及 @ 指定人 艾特 好友 多人 mention at 评论 通知")) {
    const mention = config.mention ?? { enabled: false, name: "", uid: "", position: "prefix", targets: [], selectedIds: [] };
    const targets: MentionTarget[] = Array.isArray(mention.targets) ? [...mention.targets] : [];
    const selectedIds: string[] = Array.isArray(mention.selectedIds) ? [...mention.selectedIds] : [];
    const selSet = new Set(selectedIds);
    const selectedTargets = getSelectedTargets(config);

    const nameInp = el("input", {
      class: "input",
      style: "width:100%",
      value: mentionFormNameDraft,
      placeholder: "好友昵称（例如：乐迷A）",
    });
    const uidInp = el("input", {
      class: "input",
      style: "width:100%",
      value: mentionFormUidDraft,
      placeholder: "对方 encryptUin（触发真 @ 提醒与同步收藏必填）",
    });
    nameInp.addEventListener("input", () => { mentionFormNameDraft = nameInp.value; });
    uidInp.addEventListener("input", () => { mentionFormUidDraft = uidInp.value; });

    const posSel = el("select", {
      class: "select",
      onchange: () => saveConfigPatch({
        mention: {
          enabled: mention.enabled,
          position: posSel.value === "suffix" ? "suffix" : "prefix",
        },
      }, "已更新 @ 插入位置"),
    },
      el("option", { value: "prefix", text: "开头：@昵称 正文", selected: mention.position !== "suffix" }),
      el("option", { value: "suffix", text: "末尾：正文 @昵称", selected: mention.position === "suffix" }),
    );

    const previewTags = selectedTargets.map((t) => `@${t.name}`);
    const previewEl = el("div", {
      class: "pill-row",
      text: !previewTags.length
        ? "预览：当前未勾选任何 @ 对象（请从下方列表勾选单人或多人）"
        : mention.position === "suffix"
          ? `预览：这张专辑的编曲太扎实了 ${previewTags.join(" ")}`
          : `预览：${previewTags.join(" ")} 这张专辑的编曲太扎实了`,
    });

    const shareInp = el("input", {
      class: "input",
      style: "flex:1; min-width:0",
      placeholder: "粘贴 QQ 音乐主页分享文本或短链（如 https://c6.y.qq.com/...）",
    });
    const shareBtn = el("button", {
      class: "btn btn-sm",
      text: "解析填入",
      onclick: async () => {
        const raw = shareInp.value.trim();
        if (!raw) { showToast("请先粘贴 QQ 音乐分享链接或完整分享文本", "info"); return; }
        shareBtn.disabled = true;
        shareBtn.textContent = "解析中…";
        try {
          const res = await callTool<any>("app_resolve_share_link", { text: raw });
          if (!res.ok) {
            showToast(res.error || "解析失败", "err");
            return;
          }
          mentionFormUidDraft = res.encryptUin || "";
          uidInp.value = mentionFormUidDraft;
          if (res.name) {
            mentionFormNameDraft = res.name;
            nameInp.value = res.name;
          }
          shareInp.value = "";
          showToast(`已解析：${res.name || "未获取到昵称"}（${res.encryptUin}），请点击「${editingMentionTargetId ? "保存修改" : "添加并勾选"}」`, "ok");
        } catch (e: any) {
          showToast(`解析失败：${e?.message || e}`, "err");
        } finally {
          shareBtn.disabled = false;
          shareBtn.textContent = "解析填入";
        }
      },
    });

    const saveTargetForm = async () => {
      const cleanName = nameInp.value.trim().replace(/^@+/, "");
      const cleanUid = uidInp.value.trim();
      if (!cleanName && !cleanUid) {
        showToast("请至少填写好友昵称或 encryptUin", "info");
        return;
      }
      const nextTargets = [...targets];
      const nextSel = [...selectedIds];
      if (editingMentionTargetId) {
        const idx = nextTargets.findIndex((t) => t.id === editingMentionTargetId);
        if (idx >= 0) {
          nextTargets[idx] = { ...nextTargets[idx], name: cleanName || cleanUid, uid: cleanUid };
        }
        editingMentionTargetId = null;
      } else {
        const existIdx = nextTargets.findIndex((t) => (cleanUid && t.uid === cleanUid) || (cleanName && t.name === cleanName));
        if (existIdx >= 0) {
          const cur = nextTargets[existIdx];
          nextTargets[existIdx] = { ...cur, name: cleanName || cur.name, uid: cleanUid || cur.uid };
          if (!nextSel.includes(cur.id)) nextSel.push(cur.id);
        } else {
          let newId = cleanUid || `name:${cleanName}`;
          let suf = 2;
          while (nextTargets.some((t) => t.id === newId)) newId = `${cleanUid || `name:${cleanName}`}_${suf++}`;
          nextTargets.push({ id: newId, name: cleanName || cleanUid, uid: cleanUid });
          if (!nextSel.includes(newId)) nextSel.push(newId);
        }
      }
      mentionFormNameDraft = "";
      mentionFormUidDraft = "";
      await saveConfigPatch({
        mention: { enabled: mention.enabled || nextSel.length > 0, targets: nextTargets, selectedIds: nextSel },
      }, "已保存 @ 好友列表");
    };

    const rosterEl = targets.length
      ? el("div", { class: "row-col", style: "gap:6px" },
          el("div", { style: "display:flex; align-items:center; justify-content:space-between; gap:8px; flex-wrap:wrap" },
            el("div", { class: "row-label", text: `已保存好友（${targets.length} 位 · 已勾选 ${selectedTargets.length} 位${selectedTargets.length >= 2 ? " · 多人联合模式" : ""}）` }),
            el("div", { class: "btn-row" },
              el("button", {
                class: "btn btn-sm",
                text: "全选多人",
                disabled: selectedTargets.length === targets.length,
                onclick: () => saveConfigPatch({ mention: { targets, selectedIds: targets.map((t) => t.id) } }, `已全选 ${targets.length} 位好友`),
              }),
              el("button", {
                class: "btn btn-sm",
                text: "清空勾选",
                disabled: selectedTargets.length === 0,
                onclick: () => saveConfigPatch({ mention: { targets, selectedIds: [] } }, "已清空 @ 勾选"),
              }),
            ),
          ),
          ...targets.map((t) => {
            const isChecked = selSet.has(t.id);
            const albumCnt = t.taste?.favAlbumTotal || 0;
            const uidLabel = t.uid ? `${t.uid.slice(0, 12)}${t.uid.length > 12 ? "…" : ""}` : "未填 encryptUin";
            const subText = `${uidLabel} · ${albumCnt > 0 ? `${albumCnt} 张收藏` : "未同步收藏"}`;
            const toggleTarget = () => {
              const nextSel = isChecked
                ? selectedIds.filter((id) => id !== t.id)
                : [...selectedIds, t.id];
              return saveConfigPatch({ mention: { targets, selectedIds: nextSel } }, isChecked ? `已取消勾选 @${t.name}` : `已勾选 @${t.name}`);
            };
            return el("div", { class: `target-item ${isChecked ? "active" : ""}` },
              el("label", { class: "target-left" },
                el("input", { type: "checkbox", checked: isChecked, onchange: toggleTarget }),
                el("div", { class: "target-meta" },
                  el("div", { class: "target-name", text: `@${t.name}` }),
                  el("div", { class: "target-sub", text: subText }),
                ),
              ),
              el("div", { class: "btn-row", style: "flex-shrink:0" },
                t.uid
                  ? el("button", {
                      class: "btn btn-sm",
                      text: busyKey === `sync:${t.id}` ? "同步中…" : "同步",
                      disabled: Boolean(busyKey),
                      onclick: async () => {
                        const lim = typeof t.taste?.cacheLimit === "number" ? t.taste.cacheLimit : 30;
                        busyKey = `sync:${t.id}`; render();
                        try {
                          const res = await callTool<any>("app_sync_mention_taste", { targetId: t.id, limit: lim });
                          if (!res.ok) showToast(res.error || "同步失败", "err");
                          else {
                            if (state && res.config) state.config = res.config;
                            if (state && res.mentionSummary) state.mentionSummary = res.mentionSummary;
                            if (state && res.scheduleMeta) state.scheduleMeta = res.scheduleMeta;
                            showToast(`已同步 @${t.name} ${res.total} 张收藏`, "ok");
                          }
                        } catch (e: any) {
                          showToast(`同步失败：${e?.message || e}`, "err");
                        }
                        busyKey = ""; render();
                      },
                    })
                  : null,
                el("button", {
                  class: "btn btn-sm",
                  text: "编辑",
                  onclick: () => {
                    editingMentionTargetId = t.id;
                    mentionFormNameDraft = t.name;
                    mentionFormUidDraft = t.uid;
                    render();
                  },
                }),
                el("button", {
                  class: "btn btn-sm btn-danger",
                  text: "删除",
                  onclick: () => {
                    const remain = targets.filter((x) => x.id !== t.id);
                    const nextSel = selectedIds.filter((id) => id !== t.id);
                    if (editingMentionTargetId === t.id) {
                      editingMentionTargetId = null;
                      mentionFormNameDraft = "";
                      mentionFormUidDraft = "";
                    }
                    return saveConfigPatch({ mention: { targets: remain, selectedIds: nextSel } }, `已删除 @${t.name}`);
                  },
                }),
              ),
            );
          }),
        )
      : el("div", { class: "row-hint", text: "暂无已保存的 @ 好友，请在下方粘贴分享链接或手动添加。" });

    const selBadgeText = selectedTargets.length >= 2
      ? `多人 ${selectedTargets.length} 位`
      : selectedTargets.length === 1
        ? `单人 @${selectedTargets[0].name}`
        : "未选择";

    container.appendChild(
      el("div", { class: "card" },
        el("div", { class: "card-head" },
          el("div", { style: "display:flex; align-items:center; gap:6px" },
            el("div", { class: "card-title", text: "评论 @ 对象管理" }),
            el("span", { class: `title-badge ${selectedTargets.length ? "ok" : ""}`, text: selBadgeText }),
          ),
          makeSwitch(Boolean(mention.enabled), (v) => saveConfigPatch({
            mention: { enabled: v },
          }, v ? "已开启自动 @ 对象" : "已关闭自动 @ 对象")),
        ),
        el("div", { class: "row" },
          el("div", null,
            el("div", { class: "row-label", text: "插入位置" }),
            el("div", { class: "row-hint", text: "支持同时勾选 1 位（单人 @）或多位好友（多人 @）" }),
          ),
          posSel,
        ),
        rosterEl,
        el("div", { class: "row-col" },
          el("div", { class: "row-label", text: editingMentionTargetId ? "编辑 @ 好友信息" : "添加新的 @ 好友（或从分享链接提取）" }),
          el("div", { style: "display:flex; gap:8px; align-items:center" }, shareInp, shareBtn),
          nameInp,
          uidInp,
          el("div", { class: "btn-row" },
            el("button", {
              class: "btn btn-sm btn-primary",
              text: editingMentionTargetId ? "保存修改" : "添加到列表并勾选",
              onclick: saveTargetForm,
            }),
            editingMentionTargetId
              ? el("button", {
                  class: "btn btn-sm",
                  text: "取消编辑",
                  onclick: () => {
                    editingMentionTargetId = null;
                    mentionFormNameDraft = "";
                    mentionFormUidDraft = "";
                    render();
                  },
                })
              : null,
          ),
        ),
        previewEl,
        el("div", { class: "row-hint", text: "说明：勾选 1 位时按单人喜好推荐并 @；勾选多位时自动生成真 AtList 联合 @，并在下方分析多人的共同喜好与共藏专辑。" }),
      ),
    );
  }

  // Card 2b: Remember @mentioned user taste (single or multi-person shared taste analysis)
  if (match("记住 喜好 口味 收藏 重温 新专辑 同步 缓存 共同 mention taste revisit cache shared")) {
    const mention = config.mention ?? { enabled: false, name: "", uid: "", position: "prefix", targets: [], selectedIds: [] };
    const selectedTargets = getSelectedTargets(config);
    const isMulti = selectedTargets.length >= 2;
    const shared = state.mentionSummary?.shared;
    const selSet = new Set(mention.selectedIds || []);

    const activeTarget = selectedTargets.find((t) => t.id === activeTasteTargetId) || selectedTargets[0] || null;
    const taste: MentionTaste = activeTarget?.taste ?? mention.taste ?? {
      like: [],
      artists: [],
      dislike: [],
      notes: "",
      recommendMode: "discover_new",
      cacheLimit: 30,
      favAlbumTotal: 0,
      favAlbumsSample: [],
      syncedAt: "",
    };
    const activeLimit = mentionCacheLimitDraft !== null
      ? mentionCacheLimitDraft
      : (typeof taste.cacheLimit === "number" ? taste.cacheLimit : 30);

    const effectiveMode: RecommendMode = normalizeMode(mention.taste?.recommendMode || taste.recommendMode);

    const modeSel = el("select", { class: "select" },
      el("option", { value: "discover_new", text: "推荐新专辑（避开已收藏）", selected: effectiveMode === "discover_new" }),
      el("option", { value: "revisit_fav", text: isMulti ? "重温共同收藏 / 精选旧专" : "重温收藏专辑（挑 TA 的旧碟）", selected: effectiveMode === "revisit_fav" }),
      el("option", { value: "digger", text: "Digger 淘碟（真小众高质量专辑）", selected: effectiveMode === "digger" }),
    );
    const likeInp = el("input", { class: "input", style: "width:100%", value: (taste.like || []).join("，"), placeholder: "如：Midwest Emo，后摇，独立摇滚，Krautrock" });
    const artInp = el("input", { class: "input", style: "width:100%", value: (taste.artists || []).join("，"), placeholder: "同步收藏后自动填充，也可手动增删" });
    const disInp = el("input", { class: "input", style: "width:100%", value: (taste.dislike || []).join("，"), placeholder: "逗号分隔，如：口水歌，DJ串烧" });
    const noteTa = el("textarea", { class: "textarea", rows: 2, value: taste.notes || "", placeholder: "例如：偏爱整专听感，喜欢深夜氛围感强、吉他层次丰富的乐队……" });

    const presetLimits = new Set([0, 30, 100, 200, -1]);
    const isCustomLimit = !presetLimits.has(activeLimit);
    const limitSel = el("select", { class: "select" },
      el("option", { value: "0", text: "不缓存 (0 张)", selected: activeLimit === 0 }),
      el("option", { value: "30", text: "30 张", selected: activeLimit === 30 }),
      el("option", { value: "100", text: "100 张", selected: activeLimit === 100 }),
      el("option", { value: "200", text: "200 张", selected: activeLimit === 200 }),
      el("option", { value: "-1", text: taste.favAlbumTotal > 0 ? `全部收藏 (${taste.favAlbumTotal} 张)` : "全部收藏", selected: activeLimit === -1 }),
      el("option", { value: "custom", text: "自定义数量", selected: isCustomLimit }),
    );
    const customLimitInp = el("input", {
      class: "input input-num",
      type: "number",
      min: 0,
      max: Math.max(2000, taste.favAlbumTotal || 0),
      value: String(isCustomLimit ? activeLimit : 50),
      style: isCustomLimit ? "width:84px" : "width:84px; display:none",
    });
    const resolveSelectedLimit = (): number => {
      if (limitSel.value === "custom") {
        const n = Math.floor(Number(customLimitInp.value));
        return Number.isFinite(n) ? Math.max(0, Math.min(2000, n)) : 30;
      }
      const n = Number(limitSel.value);
      return Number.isFinite(n) ? n : 30;
    };
    limitSel.addEventListener("change", () => {
      if (limitSel.value === "custom") {
        customLimitInp.style.display = "";
        mentionCacheLimitDraft = resolveSelectedLimit();
      } else {
        customLimitInp.style.display = "none";
        mentionCacheLimitDraft = Number(limitSel.value);
      }
    });
    customLimitInp.addEventListener("input", () => {
      if (limitSel.value === "custom") mentionCacheLimitDraft = resolveSelectedLimit();
    });

    const syncTargetsWithUid = selectedTargets.filter((t) => Boolean(t.uid));
    const syncBtn = el("button", {
      class: "btn btn-sm",
      text: busyKey === "syncTaste"
        ? (activeLimit === -1 || activeLimit > 50 ? "分页同步中…" : "同步中…")
        : (isMulti ? "同步全部已选收藏" : "从主页同步收藏"),
      disabled: busyKey === "syncTaste" || (isMulti ? syncTargetsWithUid.length === 0 : !activeTarget?.uid),
      onclick: async () => {
        const limit = resolveSelectedLimit();
        mentionCacheLimitDraft = limit;
        if (limit === -1 || limit > 50 || isMulti) {
          showToast(isMulti ? `正在按限流节奏同步 ${syncTargetsWithUid.length} 位好友收藏…` : "正在分页同步收藏…", "info");
        }
        busyKey = "syncTaste"; render();
        try {
          const payload = isMulti
            ? { syncAll: true, limit }
            : { targetId: activeTarget?.id, euin: activeTarget?.uid, limit };
          const res = await callTool<any>("app_sync_mention_taste", payload);
          if (!res.ok) {
            showToast(res.error || "同步失败", "err");
          } else {
            if (state && res.config) state.config = res.config;
            if (state && res.mentionSummary) state.mentionSummary = res.mentionSummary;
            if (state && res.scheduleMeta) state.scheduleMeta = res.scheduleMeta;
            mentionCacheLimitDraft = null;
            if (limit === 0) {
              showToast("已设置为不缓存并清空收藏样本", "ok");
            } else {
              const tip = res.partialWarning ? `（${res.partialWarning}）` : "";
              showToast(
                isMulti
                  ? `已完成 ${res.syncedTargets?.length || 0} 位好友收藏同步并更新共同喜好${tip}`
                  : `已同步 @${activeTarget?.name} ${res.total} 张收藏（缓存 ${res.syncedCount} 张）${tip}`,
                res.partialWarning ? "info" : "ok",
              );
            }
          }
        } catch (e: any) {
          showToast(`同步失败：${e?.message || e}`, "err");
        }
        busyKey = ""; render();
      },
    });

    const sampleAlbums = taste.favAlbumsSample || [];
    const displayAlbums = expandMentionAlbums ? sampleAlbums : sampleAlbums.slice(0, 10);
    const sampleListEl = el("div", { class: expandMentionAlbums && sampleAlbums.length > 10 ? "album-list-scroll" : "row-col", style: "gap:5px" },
      ...displayAlbums.map((a) =>
        el("div", { class: "album-mini" },
          el("span", { class: "album-mini-name", text: a.name || a.mid }),
          el("div", { style: "display:flex; gap:6px; align-items:center; flex-shrink:0" },
            el("span", { class: "album-mini-sub", text: a.singer || "" }),
            a.mid
              ? el("button", { class: "link-btn", text: "打开", onclick: () => openExternal(`https://i2.y.qq.com/a/album/${a.mid}`) })
              : null,
          ),
        ),
      ),
    );

    const sampleWrap = sampleAlbums.length
      ? el("div", { class: "row-col", style: "gap:5px; margin-top:6px" },
          el("div", { style: "display:flex; align-items:center; justify-content:space-between; gap:8px" },
            el("div", { class: "row-label", text: expandMentionAlbums ? `@${activeTarget?.name || ""} 已缓存全部 ${sampleAlbums.length} 张` : `@${activeTarget?.name || ""} 收藏样本（展示前 ${displayAlbums.length} 张）` }),
            sampleAlbums.length > 10
              ? el("button", {
                  class: "link-btn",
                  text: expandMentionAlbums ? "收起" : `展开全部 ${sampleAlbums.length} 张`,
                  onclick: () => { expandMentionAlbums = !expandMentionAlbums; render(); },
                })
              : null,
          ),
          sampleListEl,
          !expandMentionAlbums && sampleAlbums.length > 10
            ? el("div", { class: "row-hint", text: `另有 ${sampleAlbums.length - 10} 张缓存样本（平台总收藏 ${taste.favAlbumTotal} 张）。` })
            : null,
        )
      : el("div", { class: "row-hint", text: taste.cacheLimit === 0 ? "当前设为「不缓存 (0 张)」。调整上限并点击同步即可拉取。" : activeTarget?.uid ? "点击右上同步按钮拉取 TA 的公开收藏专辑。" : "请先在上方填写并保存该好友的 encryptUin 后再同步。" });

    const sharedAnalysisBox = isMulti && shared
      ? el("div", { class: "shared-box" },
          el("div", { style: "display:flex; align-items:center; justify-content:space-between; gap:8px; flex-wrap:wrap" },
            el("div", { class: "row-label", text: `多人共同喜好分析（已选 ${shared.memberCount} 位：${shared.memberNames.map((n) => `@${n}`).join("、")}）` }),
            el("span", { class: "row-hint", text: `总收藏 ${shared.totalFavSum} 张 · 去重联合样本 ${shared.unionSampleCount} 张` }),
          ),
          shared.commonLikes.length
            ? el("div", { class: "row-col", style: "padding:2px 0; border-top:none; gap:4px" },
                el("div", { class: "row-hint", text: "共同喜欢风格（交集）：" }),
                el("div", { class: "chip-row" },
                  ...shared.commonLikes.map((x) => el("span", { class: "chip-tag accent", text: `${x.tag} · ${x.count}人` })),
                ),
              )
            : el("div", { class: "row-hint", text: shared.unionLikes.length ? `暂无严格风格交集，将综合并集探索：${shared.unionLikes.slice(0, 8).join(" / ")}` : "提示：给各位好友补充风格关键词或同步收藏后，可看到更精准的风格交集。" }),
          shared.commonArtists.length
            ? el("div", { class: "row-col", style: "padding:2px 0; border-top:none; gap:4px" },
                el("div", { class: "row-hint", text: "共同常听歌手 / 乐队：" }),
                el("div", { class: "chip-row" },
                  ...shared.commonArtists.slice(0, 12).map((x) => el("span", { class: "chip-tag", text: `${x.name} (${x.count}人)` })),
                ),
              )
            : el("div", { class: "row-hint", text: "共同常听歌手：暂无交集（可先同步各位的收藏专辑，系统会自动从收藏歌手中交叉比对）。" }),
          shared.commonAlbums.length
            ? el("div", { class: "row-col", style: "padding:2px 0; border-top:none; gap:4px" },
                el("div", { class: "row-hint", text: `共同收藏专辑（${shared.commonAlbums.length} 张）：` }),
                ...shared.commonAlbums.slice(0, 6).map((a) =>
                  el("div", { class: "album-mini" },
                    el("span", { class: "album-mini-name", text: `${a.name} (${a.count}人共藏)` }),
                    el("div", { style: "display:flex; gap:6px; align-items:center; flex-shrink:0" },
                      el("span", { class: "album-mini-sub", text: a.singer || "" }),
                      a.mid
                        ? el("button", { class: "link-btn", text: "打开", onclick: () => openExternal(`https://i2.y.qq.com/a/album/${a.mid}`) })
                        : null,
                    ),
                  ),
                ),
              )
            : null,
          shared.sharedDislike.length
            ? el("div", { class: "row-hint", text: `合并避雷词：${shared.sharedDislike.join(" / ")}` })
            : null,
        )
      : null;

    const memberSwitcher = isMulti
      ? el("div", { class: "row", style: "padding:4px 0 8px; border-top:none" },
          el("div", { class: "row-label", text: "查看/编辑单个成员档案" }),
          el("div", { class: "seg" },
            ...selectedTargets.map((t) =>
              el("button", {
                class: `seg-btn ${activeTarget?.id === t.id ? "active" : ""}`,
                text: `@${t.name}`,
                onclick: () => {
                  activeTasteTargetId = t.id;
                  mentionCacheLimitDraft = null;
                  expandMentionAlbums = false;
                  render();
                },
              }),
            ),
          ),
        )
      : null;

    const mLabel = activeTarget?.name || "未选择";
    const limitLabel = taste.cacheLimit === -1 ? "全部" : `${taste.cacheLimit} 张`;
    container.appendChild(
      el("div", { class: "card" },
        el("div", { class: "card-head" },
          el("div", { style: "display:flex; align-items:center; gap:6px; min-width:0; flex-wrap:wrap" },
            el("div", { class: "card-title", text: isMulti ? "多人共同喜好分析" : "记住 @ 指定人喜好" }),
            ...(isMulti
              ? selectedTargets.slice(0, 4).map((t) => el("span", { class: "title-badge ok", text: `@${t.name}` }))
              : [el("span", { class: "title-badge", text: selectedTargets.length ? `@${mLabel}` : "未选择" })]),
          ),
          el("div", { class: "btn-row" },
            syncBtn,
            el("button", {
              class: "btn btn-sm btn-primary",
              text: "保存喜好",
              disabled: !activeTarget,
              onclick: () => {
                if (!activeTarget) return;
                const modeVal: RecommendMode = normalizeMode(modeSel.value);
                const limVal = resolveSelectedLimit();
                mentionCacheLimitDraft = null;
                if (scheduleDraft) scheduleDraft.mode = modeVal;
                const nextTargets = (mention.targets || []).map((t) => {
                  if (t.id === activeTarget.id) {
                    return {
                      ...t,
                      taste: {
                        ...(t.taste || {}),
                        recommendMode: modeVal,
                        cacheLimit: limVal,
                        like: likeInp.value.split(/[,，、\n]+/).map((s) => s.trim()).filter(Boolean),
                        artists: artInp.value.split(/[,，、\n]+/).map((s) => s.trim()).filter(Boolean),
                        dislike: disInp.value.split(/[,，、\n]+/).map((s) => s.trim()).filter(Boolean),
                        notes: noteTa.value.trim(),
                      },
                    };
                  }
                  if (selSet.has(t.id)) {
                    return { ...t, taste: { ...(t.taste || {}), recommendMode: modeVal } };
                  }
                  return t;
                });
                return saveConfigPatch({
                  mention: { targets: nextTargets, taste: { recommendMode: modeVal } },
                  schedule: { mode: modeVal },
                }, isMulti ? `已保存 @${activeTarget.name} 喜好并刷新共同分析` : "已记住 TA 的喜好");
              },
            }),
          ),
        ),
        sharedAnalysisBox,
        memberSwitcher,
        activeTarget
          ? el("div", {
              class: "pill-row",
              text: taste.favAlbumTotal > 0
                ? `@${mLabel} 收藏总数：${taste.favAlbumTotal} 张 · 缓存：${sampleAlbums.length} 张（上限：${limitLabel}）${taste.syncedAt ? ` · 同步于 ${formatTime(taste.syncedAt)}` : ""}`
                : `@${mLabel} 尚未同步收藏专辑（当前缓存上限：${limitLabel}）`,
            })
          : el("div", { class: "row-hint", text: "请先在上方「评论 @ 对象管理」勾选至少 1 位好友。" }),
        el("div", { class: "row" }, el("div", { class: "row-label", text: "推荐 / 互动模式" }), modeSel),
        el("div", { class: "row" },
          el("div", null,
            el("div", { class: "row-label", text: "收藏缓存数量" }),
            el("div", { class: "row-hint", text: "支持 0 到全部；设 0 保存会清空样本" }),
          ),
          el("div", { style: "display:flex; gap:6px; align-items:center" }, limitSel, customLimitInp),
        ),
        el("div", { class: "row-col" }, el("div", { class: "row-label", text: `@${mLabel} 喜欢的风格 / 关键词` }), likeInp),
        el("div", { class: "row-col" }, el("div", { class: "row-label", text: `@${mLabel} 常听的歌手 / 乐队` }), artInp),
        el("div", { class: "row-col" }, el("div", { class: "row-label", text: `@${mLabel} 不喜欢 / 避雷` }), disInp),
        el("div", { class: "row-col" }, el("div", { class: "row-label", text: "补充备注" }), noteTa),
        sampleWrap,
      ),
    );
  }

  // Card 2b-reply: Comment auto-reply rules (incoming scan + proactive hot reply)
  if (match("回复 自动回复 巡检 楼层 盖楼 白名单 reply scan")) {
    const rep: ReplyConfig = config.reply ?? {
      enabled: false,
      replyToIncoming: true,
      proactiveHotReply: true,
      whoFilter: "mention_only",
      whitelistUins: [],
      dailyLimit: 3,
      maxTurnsPerThread: 2,
      attachMentionOnReply: false,
    };
    const whoSel = el("select", { class: "select" },
      el("option", { value: "mention_only", text: "仅回复 @ 指定人 / 白名单", selected: rep.whoFilter !== "everyone" }),
      el("option", { value: "everyone", text: "回复所有人", selected: rep.whoFilter === "everyone" }),
    );
    const wlInp = el("input", {
      class: "input mono",
      style: "width:100%",
      value: (rep.whitelistUins || []).join("，"),
      placeholder: "逗号分隔（自动包含已配置的 @ 指定人 encryptUin）",
    });
    const rLimitInp = el("input", { class: "input input-num", type: "number", min: 0, max: 15, value: String(rep.dailyLimit) });
    const rTurnsInp = el("input", { class: "input input-num", type: "number", min: 1, max: 5, value: String(rep.maxTurnsPerThread) });

    const scanBtn = el("button", {
      class: "btn btn-sm",
      text: busyKey === "scanReply" ? "巡检中…" : "立即巡检新回复",
      disabled: busyKey === "scanReply",
      onclick: async () => {
        busyKey = "scanReply"; render();
        try {
          const res = await callTool<any>("app_scan_replies", { limit: 8 });
          if (res?.ok) {
            replyScanResult = res;
            if (res.quota && state) state.quota = res.quota;
            showToast(`巡检完成：${res.checkedTargets} 个目标，待回复 ${res.pendingReplies?.length || 0} 条`, "ok");
          } else {
            showToast(res?.error || "巡检失败", "err");
          }
        } catch (e: any) {
          showToast(`巡检失败：${e?.message || e}`, "err");
        }
        busyKey = ""; render();
      },
    });

    const scanListEl = replyScanResult
      ? (replyScanResult.pendingReplies.length
          ? el("div", { class: "row-col", style: "gap:5px; margin-top:6px" },
              el("div", { class: "row-label", text: `待回复列表（${replyScanResult.pendingReplies.length} 条）` }),
              ...replyScanResult.pendingReplies.map((r: any) =>
                el("div", { class: "item" },
                  el("div", { class: "item-top" },
                    el("span", { class: "row-label", text: `@${r.nick || "听友"} · ${r.title || r.target}` }),
                    el("button", {
                      class: "btn btn-sm btn-primary",
                      text: "让 AI 回复",
                      onclick: () => askAgent(
                        `请针对 ${r.bizType}:${r.bizId}（《${r.title || r.target}》）评论区中 @${r.nick || "听友"} 的回复「${r.content}」，结合原评论「${r.rootPreview || ""}」和作品特色，通过 qqm comment --type ${r.bizType} --id ${r.bizId} --reply-id "${r.replyToCmId}" --root-id "${r.rootCmId}" --reply-nick "${r.nick || ""}" --title "${r.title || ""}" --content "<真诚自然的回复>" --go 发表回复${buildPersonaClause()}${buildStyleClauseFromState()}。`,
                        `回复 @${r.nick || "听友"} 的评论`,
                      ),
                    }),
                  ),
                  el("div", { class: "row-hint", style: "color:var(--text-2); margin-top:3px", text: r.content }),
                ),
              ),
            )
          : el("div", { class: "row-hint", text: `上次巡检 ${replyScanResult.checkedTargets} 个目标（共追踪 ${replyScanResult.trackedCount} 条评论），暂无符合规则的新回复。` }))
      : null;

    container.appendChild(
      el("div", { class: "card" },
        el("div", { class: "card-head" },
          el("div", { style: "display:flex; align-items:center; gap:6px" },
            el("div", { class: "card-title", text: "评论区自动回复规则" }),
            el("span", { class: `title-badge ${rep.enabled ? "ok" : ""}`, text: rep.enabled ? `今日已回 ${state.quota.repliesToday ?? 0}/${rep.dailyLimit}` : "已关闭" }),
          ),
          el("div", { class: "btn-row" },
            scanBtn,
            el("button", {
              class: "btn btn-sm btn-primary",
              text: "应用",
              onclick: () => saveConfigPatch({
                reply: {
                  enabled: rep.enabled,
                  replyToIncoming: rep.replyToIncoming,
                  proactiveHotReply: rep.proactiveHotReply,
                  whoFilter: whoSel.value === "everyone" ? "everyone" : "mention_only",
                  whitelistUins: wlInp.value.split(/[,，\s]+/).map((s) => s.trim()).filter(Boolean),
                  dailyLimit: Math.max(0, Math.min(15, Math.floor(Number(rLimitInp.value) || 0))),
                  maxTurnsPerThread: Math.max(1, Math.min(5, Math.floor(Number(rTurnsInp.value) || 2))),
                  attachMentionOnReply: rep.attachMentionOnReply,
                },
              }, "自动回复规则已保存"),
            }),
          ),
        ),
        el("div", { class: "row" },
          el("div", null,
            el("div", { class: "row-label", text: "开启评论区自动回复" }),
            el("div", { class: "row-hint", text: "同时控制巡检回评、逛歌主动回热评与定时自动回复" }),
          ),
          makeSwitch(rep.enabled, (v) => saveConfigPatch({ reply: { enabled: v } }, v ? "已开启评论区自动回复" : "已关闭评论区自动回复")),
        ),
        el("div", { class: "row" },
          el("div", { class: "row-label", text: "模式 1：巡检回复「回复我的评论」" }),
          makeSwitch(rep.replyToIncoming, (v) => saveConfigPatch({ reply: { replyToIncoming: v } })),
        ),
        el("div", { class: "row" },
          el("div", { class: "row-label", text: "模式 2：逛歌时主动回复热评 / 好友评论" }),
          makeSwitch(rep.proactiveHotReply, (v) => saveConfigPatch({ reply: { proactiveHotReply: v } })),
        ),
        el("div", { class: "row" }, el("div", { class: "row-label", text: "回复对象范围" }), whoSel),
        el("div", { class: "row-col" }, el("div", { class: "row-label", text: "额外白名单 encryptUin" }), wlInp),
        el("div", { class: "row" }, el("div", { class: "row-label", text: "每日回复上限" }), rLimitInp),
        el("div", { class: "row" },
          el("div", null,
            el("div", { class: "row-label", text: "同楼层最多回复轮次" }),
            el("div", { class: "row-hint", text: "防无限接龙，建议 1~2 轮" }),
          ),
          rTurnsInp,
        ),
        el("div", { class: "row" },
          el("div", { class: "row-label", text: "回复时自动附带 @ 指定人" }),
          makeSwitch(rep.attachMentionOnReply, (v) => saveConfigPatch({ reply: { attachMentionOnReply: v } })),
        ),
        scanListEl,
      ),
    );
  }

  // Card 2b-style: Real-human style learning & anti-AI memory
  if (match("学习 语感 真人 风格 记忆 去AI味 图片 配图 表情包 style memory learn cliche image")) {
    const sCfg: StyleLearnConfig = config.styleLearn ?? {
      enabled: true,
      albumSampleCount: 10,
      commentsPerAlbum: 15,
      injectExamples: 10,
      maxReplyChars: 45,
      avoidAiCliches: true,
      saveImages: true,
      maxImages: 40,
    };
    const mem = state.styleMemory;
    const sampleCount = mem?.sampleCount || 0;
    const imagesCount = mem?.imagesCount || styleImagesCache.length || 0;
    if (imagesCount > 0 && !styleImagesLoaded) {
      void loadStyleImages();
    }
    const stats = mem?.stats;
    const albumCntInp = el("input", { class: "input input-num", type: "number", min: 3, max: 30, value: String(sCfg.albumSampleCount) });
    const maxCharsInp = el("input", { class: "input input-num", type: "number", min: 15, max: 120, value: String(sCfg.maxReplyChars) });
    const injectInp = el("input", { class: "input input-num", type: "number", min: 3, max: 20, value: String(sCfg.injectExamples) });
    const maxImgsInp = el("input", { class: "input input-num", type: "number", min: 0, max: 120, value: String(sCfg.maxImages ?? 40) });
    const localImgPathInp = el("input", { class: "input", style: "flex:1; min-width:160px", placeholder: "输入本地图片路径（PNG/JPG/GIF/WebP）..." });
    const localImgCapInp = el("input", { class: "input", style: "width:150px", placeholder: "配图用途备注（可选）" });
    const summaryTa = el("textarea", {
      class: "textarea",
      rows: 3,
      value: mem?.customSummary || "",
      placeholder: "例如：像深夜随手打的短句，只聊一个吉他音色或鼓点瞬间，不打句号、不做全面总结……",
    });

    const learnBtn = el("button", {
      class: "btn btn-sm",
      text: busyKey === "learnStyle" ? "抽样学习中…" : "从收藏评论区学习",
      disabled: busyKey === "learnStyle",
      onclick: async () => {
        const albums = Math.max(3, Math.min(30, Math.floor(Number(albumCntInp.value) || 10)));
        const maxImgs = Math.max(0, Math.min(120, Math.floor(Number(maxImgsInp.value) || 0)));
        showToast(`正在从 ${albums} 张收藏专辑评论区限流抽样学习${sCfg.saveImages !== false && maxImgs > 0 ? "（含配图）" : ""}…`, "info");
        busyKey = "learnStyle"; render();
        try {
          const res = await callTool<any>("app_learn_style", {
            albums,
            perAlbum: sCfg.commentsPerAlbum,
            saveImages: sCfg.saveImages !== false,
            maxImages: maxImgs,
          });
          if (res?.ok && state) {
            state.styleMemory = res.styleMemory;
            if (res.scheduleMeta) state.scheduleMeta = res.scheduleMeta;
            styleImagesLoaded = false;
            void loadStyleImages(true);
            showToast(`已学习 ${res.albumsThisRun} 张专辑，新增 ${res.keptNew} 条语料、${res.imagesSavedNew || 0} 张配图`, "ok");
          } else {
            showToast(res?.error || "学习失败", "err");
          }
        } catch (e: any) {
          showToast(`学习失败：${e?.message || e}`, "err");
        }
        busyKey = ""; render();
      },
    });

    const displayedImgs = styleImagesCache.length ? styleImagesCache : (mem?.previewImages || []);
    const imageBlock = el("div", { class: "row-col", style: "gap:6px; margin-top:6px" },
      el("div", { style: "display:flex; align-items:center; justify-content:space-between; gap:8px" },
        el("div", { class: "row-label", text: `评论区配图库（已保存 ${displayedImgs.length} 张）` }),
        displayedImgs.length
          ? el("button", {
              class: "link-btn",
              text: "刷新缩略图",
              onclick: () => { void loadStyleImages(true); },
            })
          : null,
      ),
      el("div", { style: "display:flex; gap:6px; flex-wrap:wrap" },
        localImgPathInp,
        localImgCapInp,
        el("button", {
          class: "btn btn-sm",
          text: "+ 添加本地图片",
          onclick: async () => {
            const fp = localImgPathInp.value.trim();
            if (!fp) { showToast("请填写本地图片路径", "err"); return; }
            const res = await callTool<any>("app_style_image_add", { filePath: fp, caption: localImgCapInp.value.trim() });
            if (res?.ok && state) {
              localImgPathInp.value = "";
              localImgCapInp.value = "";
              state.styleMemory = res.styleMemory;
              styleImagesCache = res.images || [];
              styleImagesLoaded = true;
              showToast("已加入评论配图库", "ok");
              render();
            } else {
              showToast(res?.error || "添加图片失败", "err");
            }
          },
        }),
      ),
      displayedImgs.length
        ? el("div", { class: "style-img-grid" },
            ...displayedImgs.slice(0, 18).map((img) =>
              el("div", { class: "style-img-card" },
                img.dataUrl
                  ? el("img", { class: "style-img-thumb", src: img.dataUrl, alt: img.commentText || img.id })
                  : el("div", { class: "style-img-thumb", style: "display:flex;align-items:center;justify-content:center;font-size:11px;color:var(--text-3)", text: img.picSize || "图片" }),
                el("div", { class: "style-img-meta" },
                  el("div", { class: "style-img-cap", title: img.commentText || img.albumName || img.id, text: img.commentText || img.albumName || img.id }),
                  el("div", { class: "style-img-foot" },
                    el("span", { text: img.uploadedUrl ? "CDN" : (img.picSize || "本地") }),
                    el("button", {
                      class: "link-btn",
                      style: "font-size:10px; color:var(--danger)",
                      text: "删除",
                      onclick: async () => {
                        const res = await callTool<any>("app_style_image_delete", { id: img.id });
                        if (res?.ok && state) {
                          state.styleMemory = res.styleMemory;
                          styleImagesCache = res.images || [];
                          styleImagesLoaded = true;
                          if (discoverSelectedImageId === img.id) discoverSelectedImageId = "";
                          showToast("已删除配图", "ok");
                          render();
                        }
                      },
                    }),
                  ),
                ),
              ),
            ),
          )
        : el("div", { class: "row-hint", text: "开启「提取并保存评论区配图」后点击学习，或在寻碟页热评中点击「收藏此图」。发送带图评论需 QQ 音乐评论学分达到 100。" }),
    );

    const samples = mem?.previewSamples || [];
    const shownSamples = expandStyleSamples ? samples : samples.slice(0, 6);
    const sampleBlock = samples.length
      ? el("div", { class: "row-col", style: "gap:5px; margin-top:6px" },
          el("div", { style: "display:flex; align-items:center; justify-content:space-between; gap:8px" },
            el("div", { class: "row-label", text: `精选真人语料预览（${shownSamples.length}/${samples.length} 条）` }),
            el("div", { class: "btn-row" },
              samples.length > 6
                ? el("button", {
                    class: "link-btn",
                    text: expandStyleSamples ? "收起" : "展开全部预览",
                    onclick: () => { expandStyleSamples = !expandStyleSamples; render(); },
                  })
                : null,
              el("button", {
                class: "link-btn",
                style: "color:var(--danger)",
                text: "清空记忆",
                onclick: async () => {
                  const res = await callTool<any>("app_clear_style_memory");
                  if (res?.ok && state) {
                    state.styleMemory = res.styleMemory;
                    styleImagesCache = [];
                    styleImagesLoaded = true;
                    discoverSelectedImageId = "";
                    showToast("已清空语感记忆与配图", "ok");
                    render();
                  }
                },
              }),
            ),
          ),
          el("div", { class: expandStyleSamples ? "album-list-scroll" : "row-col", style: "gap:5px" },
            ...shownSamples.map((s) =>
              el("div", { class: "album-mini" },
                el("span", { class: "album-mini-name", style: "white-space:normal", text: `${s.kind === "reply" ? "↳ " : ""}${s.text}` }),
                el("span", { class: "album-mini-sub", text: `${s.albumName ? s.albumName.slice(0, 12) : ""} · 👍${s.praiseNum || 0}` }),
              ),
            ),
          ),
        )
      : el("div", { class: "row-hint", text: "点击「从收藏评论区学习」会按限流规则抽样 @ 好友已同步收藏专辑的热评与子评论，自动过滤百科模板与广告。" });

    container.appendChild(
      el("div", { class: "card" },
        el("div", { class: "card-head" },
          el("div", { style: "display:flex; align-items:center; gap:6px; flex-wrap:wrap" },
            el("div", { class: "card-title", text: "真人语感学习（去 AI 味风格记忆）" }),
            el("span", { class: `title-badge ${sampleCount > 0 ? "ok" : ""}`, text: sampleCount > 0 ? `已记 ${sampleCount} 条 / ${imagesCount} 图` : "尚未学习" }),
          ),
          el("div", { class: "btn-row" },
            learnBtn,
            el("button", {
              class: "btn btn-sm",
              text: "让 AI 提炼风格",
              disabled: sampleCount === 0,
              onclick: () => askAgent(
                "请运行 qqm style show 阅读我从 @ 好友收藏专辑评论区采集的真实评论语料与统计，提炼出一份自然接地气、毫无 AI 腔调的专属说话风格总结（不超过 220 字，说明长度节奏、标点习惯、口语质感与禁止的 AI 套话），并通过 qqm style summary --text \"...\" 保存到风格记忆中。",
                "提炼评论区真人语感风格",
              ),
            }),
            el("button", {
              class: "btn btn-sm btn-primary",
              text: "保存",
              onclick: async () => {
                await saveConfigPatch({
                  styleLearn: {
                    enabled: sCfg.enabled,
                    avoidAiCliches: sCfg.avoidAiCliches,
                    saveImages: sCfg.saveImages !== false,
                    albumSampleCount: Math.max(3, Math.min(30, Math.floor(Number(albumCntInp.value) || 10))),
                    maxReplyChars: Math.max(15, Math.min(120, Math.floor(Number(maxCharsInp.value) || 45))),
                    injectExamples: Math.max(3, Math.min(20, Math.floor(Number(injectInp.value) || 10))),
                    maxImages: Math.max(0, Math.min(120, Math.floor(Number(maxImgsInp.value) || 40))),
                  },
                }, "语感学习配置已保存");
                const sumRes = await callTool<any>("app_save_style_summary", { customSummary: summaryTa.value.trim() });
                if (sumRes?.ok && state) {
                  state.styleMemory = sumRes.styleMemory;
                  if (sumRes.scheduleMeta) state.scheduleMeta = sumRes.scheduleMeta;
                  render();
                }
              },
            }),
          ),
        ),
        el("div", {
          class: "pill-row",
          text: stats && stats.sampleCount > 0
            ? `已扫 ${mem?.sourceSummary?.albumsScanned || 0} 张专辑 · 中位 ${stats.medianLength} 字 · 短评(≤40字)占比 ${Math.round(stats.shortRatio * 100)}% · ${stats.punctuationStyle}${stats.topPhrases?.length ? ` · 高频词：${stats.topPhrases.slice(0, 6).join("/")}` : ""}`
            : "尚未采集社区真实评论语料",
        }),
        el("div", { class: "row" },
          el("div", { class: "row-label", text: "发评 / 回复时启用真人语感记忆" }),
          makeSwitch(sCfg.enabled, (v) => saveConfigPatch({ styleLearn: { enabled: v } })),
        ),
        el("div", { class: "row" },
          el("div", null,
            el("div", { class: "row-label", text: "强力去 AI 味约束" }),
            el("div", { class: "row-hint", text: "禁用排比总结、冒号解释与「层层递进/余波/浑然一体」等 AI 套话" }),
          ),
          makeSwitch(sCfg.avoidAiCliches, (v) => saveConfigPatch({ styleLearn: { avoidAiCliches: v } })),
        ),
        el("div", { class: "row" },
          el("div", null,
            el("div", { class: "row-label", text: "提取并保存评论区配图（含回复）" }),
            el("div", { class: "row-hint", text: "自动抓取热评与新评中的图片保存到本地，供发评/回复选用（带图需账号评论学分 ≥100）" }),
          ),
          makeSwitch(sCfg.saveImages !== false, (v) => saveConfigPatch({ styleLearn: { saveImages: v } })),
        ),
        el("div", { class: "row" }, el("div", { class: "row-label", text: "每次抽样专辑数（3~30）" }), albumCntInp),
        el("div", { class: "row" }, el("div", { class: "row-label", text: "最多保存配图数（0~120）" }), maxImgsInp),
        el("div", { class: "row" }, el("div", { class: "row-label", text: "期望字数参考上限（15~120）" }), maxCharsInp),
        el("div", { class: "row" }, el("div", { class: "row-label", text: "注入例句数（3~20）" }), injectInp),
        el("div", { class: "row-col" }, el("div", { class: "row-label", text: "专属风格提炼总结" }), summaryTa),
        imageBlock,
        sampleBlock,
      ),
    );
  }

  // Card 2c: Compact link to dedicated Schedule tab
  if (match("定时 时间点 自动 触发 cron 计划 schedule timer")) {
    const sched = config.schedule;
    container.appendChild(
      el("div", { class: "card" },
        el("div", { class: "card-head" },
          el("div", { class: "card-title", text: "自定义定时触发" }),
          el("button", { class: "btn btn-sm btn-primary", text: "前往定时页签", onclick: () => switchTab("schedule") }),
        ),
        el("div", {
          class: "pill-row",
          text: sched
            ? `${sched.enabled ? "已开启" : "未开启"} · ${formatDaysShort(sched.days || [])} ${(sched.times || []).join(" / ")} · ${getModeLabel(normalizeMode(sched.mode))}`
            : "前往右侧时钟图标「定时触发」页签设置自定义时间点。",
        }),
      ),
    );
  }

  // Card 3: Rate limit parameters
  if (match("每日上限 去重 冷却 间隔 risk limit cooldown 配额")) {
    const limitInp = el("input", { id: "dailyLimitInput", class: "input input-num", type: "number", min: 0, max: 20, value: String(config.comment.dailyLimit) });
    const dedupInp = el("input", { class: "input input-num", type: "number", min: 0, max: 365, value: String(config.comment.dedupDays) });
    const gapInp = el("input", { class: "input input-num", type: "number", min: 60, value: String(config.risk.writeGapSec) });
    const minMsInp = el("input", { class: "input input-num", type: "number", min: 1000, value: String(config.risk.minGapMs) });
    container.appendChild(
      el("div", { id: "quotaCard", class: "card" },
        el("div", { class: "card-head" },
          el("div", { class: "card-title", text: "配额与频率限制" }),
          el("button", {
            class: "btn btn-sm btn-primary",
            text: "应用",
            onclick: () => {
              const dl = Math.max(0, Math.min(20, Math.floor(Number(limitInp.value) || 0)));
              return saveConfigPatch({
                comment: { dailyLimit: dl, dedupDays: Number(dedupInp.value) },
                risk: {
                  writeGapSec: Number(gapInp.value),
                  minGapMs: Number(minMsInp.value),
                  writeDaily: Math.max(1, dl),
                  writeHourly: Math.max(1, dl),
                },
              }, `限额已更新（每日上限 ${dl} 条，含底层写配额）`);
            },
          }),
        ),
        el("div", { class: "row" }, el("div", null, el("div", { class: "row-label", text: "每日评论上限" }), el("div", { class: "row-hint", text: "同步生效于每日及每小时底层写配额（0～20）" })), limitInp),
        el("div", { class: "row" }, el("div", { class: "row-label", text: "同目标去重天数" }), dedupInp),
        el("div", { class: "row" }, el("div", null, el("div", { class: "row-label", text: "写操作冷却（秒）" }), el("div", { class: "row-hint", text: "硬下限 60 秒" })), gapInp),
        el("div", { class: "row" }, el("div", null, el("div", { class: "row-label", text: "最小请求间隔（毫秒）" }), el("div", { class: "row-hint", text: "硬下限 1000 ms" })), minMsInp),
      ),
    );
  }

  // Card 3: Music taste preferences
  if (match("口味 偏好 流派 歌手 专辑 单曲 taste preferences")) {
    const likeInp = el("input", { class: "input", style: "width:100%", value: (config.preferences.like || []).join("，"), placeholder: "逗号分隔" });
    const artInp = el("input", { class: "input", style: "width:100%", value: (config.preferences.artists || []).join("，"), placeholder: "逗号分隔，可留空" });
    const disInp = el("input", { class: "input", style: "width:100%", value: (config.preferences.dislike || []).join("，"), placeholder: "逗号分隔" });
    const kindSel = el("select", { class: "select" },
      el("option", { value: "album", text: "优先找整张专辑", selected: config.preferences.preferKind === "album" }),
      el("option", { value: "song", text: "优先找单曲", selected: config.preferences.preferKind === "song" }),
    );
    container.appendChild(
      el("div", { class: "card" },
        el("div", { class: "card-head" },
          el("div", { class: "card-title", text: "音乐口味偏好" }),
          el("button", {
            class: "btn btn-sm btn-primary",
            text: "应用",
            onclick: () => saveConfigPatch({
              preferences: {
                preferKind: kindSel.value,
                like: likeInp.value.split(/[,，]/).map((s) => s.trim()).filter(Boolean),
                artists: artInp.value.split(/[,，]/).map((s) => s.trim()).filter(Boolean),
                dislike: disInp.value.split(/[,，]/).map((s) => s.trim()).filter(Boolean),
              },
            }),
          }),
        ),
        el("div", { class: "row" }, el("div", { class: "row-label", text: "推荐偏好" }), kindSel),
        el("div", { class: "row-col" }, el("div", { class: "row-label", text: "喜欢的流派 / 风格" }), likeInp),
        el("div", { class: "row-col" }, el("div", { class: "row-label", text: "关注的歌手" }), artInp),
        el("div", { class: "row-col" }, el("div", { class: "row-label", text: "不喜欢的类型" }), disInp),
      ),
    );
  }

  // Card 4: Persona
  if (match("人设 风格 乐评 腔调 persona")) {
    const pTa = el("textarea", { class: "textarea", rows: 4, value: state.persona || "", placeholder: "例如：偏爱冷静克制的乐评腔调，关注编曲细节和整张专辑的叙事……" });
    container.appendChild(
      el("div", { class: "card" },
        el("div", { class: "card-head" },
          el("div", { class: "card-title", text: "专属乐评人设" }),
          el("button", {
            class: "btn btn-sm btn-primary",
            text: "保存人设",
            onclick: async () => {
              const res = await callTool<any>("app_save_persona", { text: pTa.value });
              if (res.ok && state) {
                state.persona = pTa.value;
                if (res.scheduleMeta) state.scheduleMeta = res.scheduleMeta;
                showToast(`已保存人设（${res.bytes} 字节），写评/日记提示将自动生效`, "ok");
                render();
              }
            },
          }),
        ),
        pTa,
        el("div", { class: "row-hint", style: "margin-top:4px", text: "写入 ~/.qqmusic-ai/persona.md，用于约束 AI 起草评论与听歌日记的语气。" }),
      ),
    );
  }

  // Card 5: About (Obsidian Prism style)
  if (match("关于 版本 协议 about version")) {
    container.appendChild(
      el("div", { class: "card" },
        el("div", { class: "card-head" },
          el("div", { class: "card-title", text: "关于 QQ音乐控制台" }),
          el("span", { class: "title-badge", text: `v${version}` }),
        ),
        el("div", { class: "row" },
          el("span", { class: "row-hint", text: "底层驱动：qqmusic-api-python 0.9.1 · Antigravity 原生 MCP App" }),
        ),
        el("div", { class: "item", style: "margin-top:4px" },
          el("div", { class: "row-label", text: "数据目录" }),
          el("div", { class: "row-hint mono", text: dataDir }),
        ),
      ),
    );
  }
}

/* ─────────────────────────── Schedule Tab ─────────────────────────── */

function renderSchedule(container: HTMLElement) {
  if (!state) return;
  const { config, recentEvents } = state;
  const draft = ensureScheduleDraft(config);
  const tDraft = ensureTriggerDraft(config);
  const meta = state.scheduleMeta;
  const dayNames = ["日", "一", "二", "三", "四", "五", "六"];
  const presetTimes = ["09:00", "12:30", "21:30", "23:00"];

  const saveSched = async (nextDraft: ScheduleConfig, msg = "已保存定时触发设置") => {
    busyKey = "saveSched"; render();
    try {
      const res = await callTool<any>("app_save_schedule", {
        schedule: { ...nextDraft },
        trigger: { ...tDraft },
      });
      if (res.ok && state) {
        state.config = res.config;
        state.scheduleMeta = res.scheduleMeta;
        scheduleDraft = null;
        triggerDraft = null;
        showToast(msg, "ok");
      } else {
        showToast(res.error || "保存定时失败", "err");
      }
    } catch (e: any) {
      showToast(`保存定时失败：${e?.message || e}`, "err");
    }
    busyKey = ""; render();
  };

  // Card 1: Master switch + Next trigger countdown
  container.appendChild(
    el("div", { class: "card" },
      el("div", { class: "card-head" },
        el("div", { style: "display:flex; align-items:center; gap:8px" },
          el("div", { class: "card-title", text: "定时触发总控" }),
          el("span", { class: `title-badge ${draft.enabled ? "ok" : ""}`, text: draft.enabled ? "运行中" : "未开启" }),
        ),
        makeSwitch(draft.enabled, (v) => {
          draft.enabled = v;
          void saveSched(draft, v ? "已开启控制板定时触发" : "已关闭控制板定时触发");
        }),
      ),
      el("div", { class: "pill-row", text: `下次触发：${computeNextTrigger(draft)}` }),
      el("div", { class: "btn-row" },
        el("button", {
          class: "btn btn-primary btn-sm",
          text: "立即按此规则执行",
          onclick: () => askAgent(
            buildQuickPrompt(config, draft.mode),
            getModeTitleText(draft.mode),
          ),
        }),
        !canSendMessage
          ? el("span", { class: "row-hint", text: "全屏视图点击后会自动新建对话执行（或复制指令）。" })
          : null,
      ),
    ),
  );

  // Card 2: Custom HH:MM times & days
  const timeInp = el("input", { class: "input", type: "time", value: "21:30", style: "width:120px" });
  const addTime = (v: string) => {
    if (!/^\d{2}:\d{2}$/.test(v)) { showToast("请选择有效时间 HH:MM", "info"); return; }
    if (draft.times.includes(v)) { showToast(`时间点 ${v} 已存在`, "info"); return; }
    if (draft.times.length >= 6) { showToast("最多支持 6 个时间点", "info"); return; }
    draft.times = [...draft.times, v].sort();
    render();
  };
  const toggleDay = (d: number) => {
    const s = new Set(draft.days);
    if (s.has(d) && s.size > 1) s.delete(d);
    else s.add(d);
    draft.days = [...s].sort((a, b) => a - b);
    render();
  };

  container.appendChild(
    el("div", { class: "card" },
      el("div", { class: "card-head" },
        el("div", { class: "card-title", text: "自定义时间点与重复星期" }),
        el("span", { class: "row-hint", text: `${draft.times.length}/6 个时间点` }),
      ),
      el("div", { class: "row-col", style: "gap:6px" },
        el("div", { class: "row-label", text: `添加触发时间（本地时间 · ${draft.timezone}）` }),
        el("div", { style: "display:flex; gap:8px; align-items:center; flex-wrap:wrap" },
          timeInp,
          el("button", { class: "btn btn-sm", text: "添加时间点", onclick: () => addTime(timeInp.value.trim()) }),
          ...presetTimes.map((pt) =>
            el("button", { class: "btn btn-sm", text: `+ ${pt}`, onclick: () => addTime(pt) }),
          ),
        ),
        el("div", { class: "chip-row" },
          ...draft.times.map((t) =>
            el("span", { class: "chip-tag mono" },
              el("span", { text: t }),
              draft.times.length > 1
                ? el("button", {
                    class: "chip-del",
                    text: "×",
                    title: "移除时间点",
                    onclick: () => { draft.times = draft.times.filter((x) => x !== t); render(); },
                  })
                : null,
            ),
          ),
        ),
      ),
      el("div", { class: "row-col", style: "gap:6px; margin-top:8px" },
        el("div", { style: "display:flex; align-items:center; justify-content:space-between; gap:8px" },
          el("div", { class: "row-label", text: `重复星期（${formatDaysShort(draft.days)}）` }),
          el("div", { class: "btn-row" },
            el("button", { class: "btn btn-sm", text: "每天", onclick: () => { draft.days = [0, 1, 2, 3, 4, 5, 6]; render(); } }),
            el("button", { class: "btn btn-sm", text: "工作日", onclick: () => { draft.days = [1, 2, 3, 4, 5]; render(); } }),
            el("button", { class: "btn btn-sm", text: "周末", onclick: () => { draft.days = [0, 6]; render(); } }),
          ),
        ),
        el("div", { class: "day-row" },
          ...dayNames.map((nm, idx) =>
            el("button", {
              class: `day-btn ${draft.days.includes(idx) ? "active" : ""}`,
              text: nm,
              onclick: () => toggleDay(idx),
            }),
          ),
        ),
      ),
    ),
  );

  // Card 3: Trigger target & workspace configuration
  const targetSel = el("select", { class: "select" },
    el("option", { value: "auto_new", text: "自动开启新对话（推荐，不打断当前聊天）", selected: tDraft.targetMode === "auto_new" }),
    el("option", { value: "current", text: "发送到当前对话（侧边栏直发）", selected: tDraft.targetMode === "current" }),
    el("option", { value: "workspace_new", text: "在指定工作空间 / 项目开启新对话", selected: tDraft.targetMode === "workspace_new" }),
  );
  targetSel.addEventListener("change", () => {
    tDraft.targetMode = targetSel.value === "current" || targetSel.value === "workspace_new" ? targetSel.value : "auto_new";
    render();
  });

  const projInp = el("input", {
    class: "input mono",
    style: "flex:1; min-width:0",
    value: tDraft.projectId || "",
    placeholder: "可选：留空默认当前/全局项目，或点击右侧读取已有项目",
  });
  projInp.addEventListener("input", () => { tDraft.projectId = projInp.value.trim(); });

  const wsUriInp = el("input", {
    class: "input mono",
    style: "width:100%",
    value: tDraft.workspaceUri || "",
    placeholder: "可选：后台定时绑定的本地目录（如 D:\\notes 或 file:///...）",
  });
  wsUriInp.addEventListener("input", () => { tDraft.workspaceUri = wsUriInp.value.trim(); });

  const modelSel = el("select", { class: "select" },
    el("option", { value: "flash", text: "flash（均衡推荐）", selected: tDraft.model === "flash" }),
    el("option", { value: "pro", text: "pro（深度推理）", selected: tDraft.model === "pro" }),
    el("option", { value: "flash_lite", text: "flash_lite（轻量快速）", selected: tDraft.model === "flash_lite" }),
  );
  modelSel.addEventListener("change", () => {
    tDraft.model = modelSel.value === "pro" || modelSel.value === "flash_lite" ? modelSel.value : "flash";
  });

  const projPickSel = workspaceListCache && workspaceListCache.length
    ? el("select", { class: "select", style: "width:100%" },
        el("option", { value: "", text: "从最近工作空间 / 项目中选择…", selected: !tDraft.projectId }),
        ...workspaceListCache.map((p) =>
          el("option", {
            value: p.projectId,
            text: `${p.latestTitle}（${p.projectId.slice(0, 8)} · ${p.count} 个对话）`,
            selected: tDraft.projectId === p.projectId,
          }),
        ),
      )
    : null;
  if (projPickSel) {
    projPickSel.addEventListener("change", () => {
      if (projPickSel.value) {
        tDraft.projectId = projPickSel.value;
        projInp.value = projPickSel.value;
      }
    });
  }

  container.appendChild(
    el("div", { class: "card" },
      el("div", { class: "card-head" },
        el("div", { class: "card-title", text: "触发目标与工作空间" }),
        el("button", {
          class: "btn btn-sm",
          text: busyKey === "loadWs" ? "读取中…" : "读取工作空间",
          disabled: busyKey === "loadWs",
          onclick: async () => {
            busyKey = "loadWs"; render();
            try {
              const res = await callTool<any>("app_list_workspaces");
              workspaceListCache = Array.isArray(res?.projects) ? res.projects : [];
              if (!res?.available) {
                showToast("当前环境无法列出项目，可直接粘贴 projectId 或使用自动开新对话", "info");
              } else if (!workspaceListCache.length) {
                showToast("未检测到归属项目，可直接使用「自动开启新对话」", "info");
              } else {
                showToast(`已读取 ${workspaceListCache.length} 个工作空间 / 项目`, "ok");
              }
            } catch (e: any) {
              showToast(`读取失败：${e?.message || e}`, "err");
            }
            busyKey = ""; render();
          },
        }),
      ),
      el("div", {
        class: "pill-row",
        text: `当前模式：${canSendMessage ? "对话侧边栏（支持当前对话与自动开新对话）" : "全局全屏视图（支持自动新建对话与指定项目）"}`,
      }),
      el("div", { class: "row" }, el("div", { class: "row-label", text: "触发目标" }), targetSel),
      el("div", { class: "row-col", style: "gap:5px" },
        el("div", { class: "row-label", text: "指定项目 / 工作空间 ID（用于「指定工作空间」模式）" }),
        projPickSel,
        el("div", { style: "display:flex; gap:6px; align-items:center" }, projInp),
      ),
      el("div", { class: "row-col", style: "gap:5px" },
        el("div", { class: "row-label", text: "定时绑定本地目录（可选，写入 workspace_uris）" }),
        wsUriInp,
      ),
      el("div", { class: "row" }, el("div", { class: "row-label", text: "新对话模型档位" }), modelSel),
      el("div", { class: "row" },
        el("div", null,
          el("div", { class: "row-label", text: "后台定时复用同一专属对话" }),
          el("div", { class: "row-hint", text: "开启后每次定时都会续写同一个逛歌对话（--reuse-conversation）" }),
        ),
        makeSwitch(tDraft.reuseConversation, (v) => { tDraft.reuseConversation = v; render(); }),
      ),
    ),
  );

  // Card 4: Mode, action & custom prompt note
  const actSel = el("select", { class: "select" },
    el("option", { value: "discover_and_comment", text: "寻碟 + 写日记 + 低频留评", selected: draft.action !== "discover_and_diary" }),
    el("option", { value: "discover_and_diary", text: "仅寻碟 + 写公开日记", selected: draft.action === "discover_and_diary" }),
  );
  actSel.addEventListener("change", () => {
    draft.action = actSel.value === "discover_and_diary" ? "discover_and_diary" : "discover_and_comment";
  });
  const noteInp = el("input", {
    class: "input",
    style: "width:100%",
    value: draft.customNote || "",
    placeholder: "可选：每次定时触发时附加一句自定义要求",
  });
  noteInp.addEventListener("input", () => { draft.customNote = noteInp.value; });

  container.appendChild(
    el("div", { class: "card" },
      el("div", { class: "card-head" },
        el("div", { class: "card-title", text: "触发模式与内容" }),
        el("button", {
          class: "btn btn-sm btn-primary",
          text: busyKey === "saveSched" ? "保存中…" : "保存定时设置",
          disabled: busyKey === "saveSched",
          onclick: () => void saveSched(draft),
        }),
      ),
      el("div", { class: "row" },
        el("div", { class: "row-label", text: "推荐模式" }),
        el("div", { class: "seg" },
          ...(
            [
              { id: "discover_new", label: "推荐新专辑" },
              { id: "revisit_fav", label: "重温收藏专辑" },
              { id: "digger", label: "Digger 淘碟" },
            ] as const
          ).map((opt) =>
            el("button", {
              class: `seg-btn ${draft.mode === opt.id ? "active" : ""}`,
              text: opt.label,
              onclick: () => { draft.mode = opt.id; render(); },
            }),
          ),
        ),
      ),
      el("div", { class: "row" }, el("div", { class: "row-label", text: "执行动作" }), actSel),
      el("div", { class: "row" },
        el("div", { class: "row-label", text: "结合已记住的 @ 指定人喜好" }),
        makeSwitch(draft.useMentionTaste, (v) => { draft.useMentionTaste = v; render(); }),
      ),
      el("div", { class: "row-col" }, el("div", { class: "row-label", text: "附加自定义指令" }), noteInp),
    ),
  );

  // Card 4: Runtime info & recent schedule events
  const schedEvents = recentEvents.filter((ev) => ev.kind === "schedule-triggered" || ev.kind === "schedule-saved").slice(0, 6);
  container.appendChild(
    el("div", { class: "card" },
      el("div", { class: "card-head" },
        el("div", { class: "card-title", text: "运行说明与记录" }),
        config.schedule?.lastTriggeredAt
          ? el("span", { class: "row-hint", text: `上次触发：${formatTime(config.schedule.lastTriggeredAt)}` })
          : null,
      ),
      el("div", { class: "row-hint", text: "控制板保持打开时，每 15 秒校验一次本地时间，命中任意多个自定义 HH:MM 时间点都会自动触发（同一分钟防重复；全屏视图自动新建对话执行，侧边栏直发当前对话）。同时会自动同步 Cron 规则供后台定时自动化使用。" }),
      meta
        ? el("div", { class: "pill-row mono", style: "margin-top:8px", text: `同步 Cron：${meta.cron}（${meta.sidecarExists ? "后台配置已就绪" : "待保存"}）` })
        : null,
      meta?.multiMinuteWarning
        ? el("div", { class: "alert warn", style: "margin:6px 0 0", text: meta.multiMinuteWarning })
        : null,
      schedEvents.length
        ? el("div", { class: "event-list", style: "margin-top:8px" },
            ...schedEvents.map((ev) =>
              el("div", { class: "event-row" },
                el("span", { text: `${eventLabel(ev.kind)}${ev.note ? ` · ${ev.note}` : ""}` }),
                el("span", { class: "event-time", text: formatTime(ev.at) }),
              ),
            ),
          )
        : el("div", { class: "row-hint", style: "margin-top:6px", text: "暂无定时触发记录。" }),
    ),
  );
}

/* ─────────────────────────── Shell Render ─────────────────────────── */

function switchTab(next: TabId) {
  activeTab = next;
  if (next !== "discover") searchQuery = "";
  const inp = document.getElementById("searchInput") as HTMLInputElement | null;
  if (inp && next !== "discover") inp.value = "";
  render();
}

function renderRail() {
  const rail = document.getElementById("rail");
  if (!rail) return;
  rail.innerHTML = "";
  const riskAlert = Boolean(state?.traffic?.manualLock || state?.traffic?.paused);

  const items: Array<{ id: TabId; label: string; icon: string }> = [
    { id: "overview", label: "概览", icon: ICONS.overview },
    { id: "discover", label: "寻碟推荐", icon: ICONS.discover },
    { id: "diary", label: "听歌日记", icon: ICONS.diary },
    { id: "schedule", label: "定时触发", icon: ICONS.schedule },
    { id: "login", label: "扫码登录", icon: ICONS.login },
    { id: "settings", label: "系统设置", icon: ICONS.settings },
  ];

  for (const it of items) {
    const btn = el("button", {
      class: `rail-btn ${activeTab === it.id ? "active" : ""}`,
      title: it.label,
      "aria-label": it.label,
      onclick: () => switchTab(it.id),
    });
    btn.innerHTML = it.icon;
    if (it.id === "overview" && riskAlert) {
      btn.appendChild(el("span", { class: "rail-dot" }));
    } else if (it.id === "schedule" && state?.config?.schedule?.enabled) {
      btn.appendChild(el("span", { class: "rail-dot ok" }));
    }
    rail.appendChild(btn);
  }
}

function render() {
  const meta = TAB_META.find((t) => t.id === activeTab) || TAB_META[0];
  const titleEl = document.getElementById("tabTitle");
  if (titleEl) titleEl.textContent = meta.title;

  const badge = document.getElementById("statusBadge");
  if (badge && state) {
    if (state.traffic.manualLock) {
      badge.className = "title-badge err";
      badge.textContent = "人工锁停";
    } else if (state.traffic.paused) {
      badge.className = "title-badge warn";
      badge.textContent = "限流暂停";
    } else if (state.credentials.present && !state.credentials.expired) {
      badge.className = "title-badge ok";
      badge.textContent = state.account?.name ? `已登录 · ${state.account.name}` : "已登录";
    } else {
      badge.className = "title-badge";
      badge.textContent = "未登录";
    }
  }

  const searchInput = document.getElementById("searchInput") as HTMLInputElement | null;
  if (searchInput) searchInput.placeholder = meta.placeholder;

  const searchMeta = document.getElementById("searchMeta");
  if (searchMeta && state) {
    searchMeta.textContent =
      activeTab === "overview" ? `已评 ${state.quota.commentsToday}/${state.config.comment.dailyLimit}` :
      activeTab === "settings" ? (state.config.comment.enabled ? "低频直发" : "评论已关") : "";
  }

  renderRail();

  const content = document.getElementById("content");
  if (!content) return;
  content.innerHTML = "";
  if (!state) {
    content.appendChild(el("div", { class: "empty", text: "正在加载 QQ 音乐控制台…" }));
    return;
  }

  try {
    if (activeTab === "overview") renderOverview(content);
    else if (activeTab === "discover") renderDiscover(content);
    else if (activeTab === "diary") renderDiary(content);
    else if (activeTab === "schedule") renderSchedule(content);
    else if (activeTab === "login") renderLogin(content);
    else if (activeTab === "settings") renderSettings(content);
  } catch (err: any) {
    content.appendChild(
      el("div", {
        class: "alert",
        text: `页面渲染异常：${err?.message || err}`,
      }),
    );
  }
}

/* ─────────────────────────── Bootstrap ─────────────────────────── */

function initChrome() {
  const searchIcon = document.getElementById("searchIcon");
  if (searchIcon) searchIcon.innerHTML = ICONS.search;
  const btnRefresh = document.getElementById("btnRefresh");
  if (btnRefresh) {
    btnRefresh.innerHTML = ICONS.refresh;
    btnRefresh.addEventListener("click", () => refreshState());
  }
  const btnTheme = document.getElementById("btnTheme");
  if (btnTheme) {
    btnTheme.innerHTML = ICONS.sun;
    btnTheme.addEventListener("click", () => applyTheme(theme === "dark" ? "light" : "dark"));
  }
  const searchInput = document.getElementById("searchInput") as HTMLInputElement | null;
  if (searchInput) {
    searchInput.addEventListener("input", (e) => {
      searchQuery = (e.target as HTMLInputElement).value;
      if (activeTab !== "discover") render();
    });
    searchInput.addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        if (activeTab === "discover") void runDiscoverSearch();
        else if (activeTab === "overview" && searchQuery.trim()) {
          activeTab = "discover";
          void runDiscoverSearch(searchQuery.trim());
        }
      }
    });
  }
}

initChrome();

// Register handlers BEFORE connect() so no host notification is missed.
app.ontoolinput = () => {};
app.ontoolresult = (result: any) => {
  const sc = result?.structuredContent;
  if (sc && sc.config) {
    if (sc.initialTab) activeTab = sc.initialTab;
    state = sc as StateSnapshot;
    render();
  }
};
app.onhostcontextchanged = (ctx: any) => {
  if (ctx?.theme) applyTheme(ctx.theme === "light" ? "light" : "dark");
  if (ctx?.styles?.variables) applyHostStyleVariables(ctx.styles.variables);
};

(async () => {
  try {
    await app.connect();
    const ctx = app.getHostContext();
    if (ctx?.theme) applyTheme(ctx.theme === "light" ? "light" : "dark");
    else applyTheme("dark");
    if (ctx?.styles?.variables) applyHostStyleVariables(ctx.styles.variables);
    const caps = app.getHostCapabilities();
    canSendMessage = Boolean(caps?.message);
    canOpenLink = Boolean(caps?.openLinks);
  } catch {
    applyTheme("dark");
  }
  await refreshState(true);
  startScheduleWatcher();
  render();
})();
