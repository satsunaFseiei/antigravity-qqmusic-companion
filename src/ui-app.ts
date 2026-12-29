import {
  App,
  applyDocumentTheme,
  applyHostStyleVariables,
} from "@modelcontextprotocol/ext-apps";

type TabId = "overview" | "discover" | "diary" | "schedule" | "login" | "settings";

interface MentionTaste {
  like: string[];
  artists: string[];
  dislike: string[];
  notes: string;
  recommendMode: "discover_new" | "revisit_fav";
  cacheLimit: number;
  favAlbumTotal: number;
  favAlbumsSample: Array<{ id: number; mid: string; name: string; singer: string }>;
  syncedAt: string;
}

interface ScheduleConfig {
  enabled: boolean;
  timezone: string;
  times: string[];
  days: number[];
  mode: "discover_new" | "revisit_fav";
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

interface StateSnapshot {
  version: string;
  configPath: string;
  dataDir: string;
  config: {
    self?: { musicid: number; name: string; encryptUin: string; loginType: number };
    preferences: { like: string[]; artists: string[]; dislike: string[]; preferKind: "album" | "song" };
    comment: { enabled: boolean; mode: "direct"; dailyLimit: number; dedupDays: number };
    mention?: { enabled: boolean; name: string; uid: string; position: "prefix" | "suffix"; taste?: MentionTaste };
    schedule?: ScheduleConfig;
    risk: { minGapMs: number; readHourly: number; readDaily: number; writeHourly: number; writeDaily: number; writeGapSec: number };
  };
  scheduleMeta?: ScheduleMeta;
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
  quota: { today: string; commentsToday: number; totalTargets: number };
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
    "comment-failed": "评论发送失败",
    "diary-public": "更新公开日记",
    "diary-private": "更新私人笔记",
    "config-saved": "保存配置",
    "traffic-resumed": "解除风控锁",
    "mention-taste-synced": "同步 @ 对象喜好",
    "schedule-saved": "同步定时触发",
    "schedule-triggered": "定时自动触发",
  };
  return map[kind] || kind;
}

async function askAgent(prompt: string) {
  if (!canSendMessage) {
    showToast("请在对话侧边栏打开以直接向 AI 发送指令", "info");
    return;
  }
  try {
    await app.sendMessage({ role: "user", content: [{ type: "text", text: prompt }] });
    showToast("已发送到当前对话", "ok");
  } catch (e: any) {
    showToast("发送失败：" + (e?.message || e), "err");
  }
}

function buildCommentActionClause(cfg: StateSnapshot["config"]): string {
  if (!cfg.comment?.enabled) {
    return "（当前已关闭评论功能，只写公开日记即可，不要留评）。";
  }
  const mentionHint = cfg.mention?.enabled && cfg.mention?.name
    ? `，并按配置自动附带 @${cfg.mention.name.replace(/^@+/, "")}`
    : "";
  return `，并直接发表 1 条真诚评论（通过 qqm comment --go，严格遵守每日上限、冷却与风控保护）${mentionHint}。`;
}

function buildQuickPrompt(cfg: StateSnapshot["config"], modeOverride?: "discover_new" | "revisit_fav"): string {
  const mode = modeOverride || cfg.mention?.taste?.recommendMode || cfg.schedule?.mode || "discover_new";
  const mentionName = (cfg.mention?.name || "").replace(/^@+/, "").trim();
  const taste = cfg.mention?.taste;
  const tasteBits: string[] = [];
  if (mentionName && taste) {
    if (taste.like?.length) tasteBits.push(`风格：${taste.like.join(" / ")}`);
    if (taste.artists?.length) tasteBits.push(`常听：${taste.artists.slice(0, 8).join("、")}`);
    if (taste.dislike?.length) tasteBits.push(`避雷：${taste.dislike.join(" / ")}`);
    if (taste.notes) tasteBits.push(`备注：${taste.notes}`);
  }
  const clause = buildCommentActionClause(cfg);
  if (mode === "revisit_fav") {
    const who = mentionName ? `@${mentionName}` : "目标好友";
    const tasteLine = tasteBits.length ? `（参考喜好：${tasteBits.join("；")}）` : "";
    return `请用 qqmusic-companion 插件检查状态，进入【重温收藏专辑】模式：从已记住的 ${who} 公开收藏专辑${tasteLine}中挑出 2 张值得重温的旧专（必要时可用 qqm user-albums 翻页），读取热评后把重温推荐写入公开日记${clause}`;
  }
  const preferText = cfg.preferences?.preferKind === "song" ? "单曲" : "值得整专听的专辑";
  const refLine = tasteBits.length ? `，并结合 @${mentionName} 的喜好（${tasteBits.join("；")}）避开双方已收藏` : "";
  return `请用 qqmusic-companion 插件检查状态，进入【推荐新专辑】模式：按我的口味${refLine}，找 2 张${preferText}，读取热评后把推荐写入公开日记${clause}`;
}

function ensureScheduleDraft(cfg: StateSnapshot["config"]): ScheduleConfig {
  if (scheduleDraft) return scheduleDraft;
  const s = cfg.schedule;
  scheduleDraft = {
    enabled: Boolean(s?.enabled),
    timezone: s?.timezone || "Asia/Shanghai",
    times: Array.isArray(s?.times) && s!.times.length ? [...s!.times] : ["21:30"],
    days: Array.isArray(s?.days) && s!.days.length ? [...s!.days] : [0, 1, 2, 3, 4, 5, 6],
    mode: s?.mode === "revisit_fav" ? "revisit_fav" : "discover_new",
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
    if (!state?.config?.schedule?.enabled || !canSendMessage) return;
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
      el("div", { class: "stat" },
        el("div", { class: "stat-k", text: "今日评论 / 上限" }),
        el("div", { class: "stat-v", text: `${quota.commentsToday} / ${config.comment.dailyLimit}` }),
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
  const curMode: "discover_new" | "revisit_fav" =
    config.mention?.taste?.recommendMode === "revisit_fav" ? "revisit_fav" : "discover_new";
  const mName = (config.mention?.name || "").replace(/^@+/, "").trim();
  const favTotal = config.mention?.taste?.favAlbumTotal || 0;
  const schedInfo = state.scheduleMeta
    ? ` · 定时：${state.scheduleMeta.daysLabel} ${state.scheduleMeta.times.join("/")}`
    : "";
  const tasteInfo = mName && favTotal > 0 ? ` · 已记住 @${mName} ${favTotal} 张收藏` : "";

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
          ? `账号：${account.name || "已登录"} (${account.musicid}) · 低频直发 · 写冷却：${config.risk.writeGapSec}s${tasteInfo}${schedInfo}`
          : `未登录 · 低频直发 · 扫码后可读取听歌基因与留评${schedInfo}`,
      }),
      el("div", { class: "row", style: "padding:4px 0 10px; border-bottom:none" },
        el("div", { class: "row-label", text: "逛歌模式" }),
        el("div", { class: "seg" },
          el("button", {
            class: `seg-btn ${curMode === "discover_new" ? "active" : ""}`,
            text: "推荐新专辑",
            onclick: () => {
              if (scheduleDraft) scheduleDraft.mode = "discover_new";
              return saveConfigPatch(
                { mention: { taste: { recommendMode: "discover_new" } }, schedule: { mode: "discover_new" } },
                "已切换为「推荐新专辑」模式",
              );
            },
          }),
          el("button", {
            class: `seg-btn ${curMode === "revisit_fav" ? "active" : ""}`,
            text: "重温收藏专辑",
            onclick: () => {
              if (scheduleDraft) scheduleDraft.mode = "revisit_fav";
              return saveConfigPatch(
                { mention: { taste: { recommendMode: "revisit_fav" } }, schedule: { mode: "revisit_fav" } },
                "已切换为「重温收藏专辑」模式",
              );
            },
          }),
        ),
      ),
      el("div", { class: "btn-row" },
        canSendMessage
          ? el("button", {
              class: "btn btn-primary",
              text: curMode === "revisit_fav" ? "重温收藏逛一次" : "推荐新专辑逛一次",
              onclick: () => askAgent(buildQuickPrompt(config, curMode)),
            })
          : null,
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
        el("button", { class: "btn", text: "定时触发", onclick: () => switchTab("schedule") }),
        el("button", { class: "btn", text: "写日记", onclick: () => switchTab("diary") }),
      ),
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

async function runDiscoverSearch(keyword?: string) {
  const kw = (keyword ?? searchQuery).trim();
  if (!kw) { showToast("请输入搜索关键词", "info"); return; }
  busyKey = "search"; discoverDetail = null; render();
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
  busyKey = "rec"; discoverDetail = null; render();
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
      el("button", { class: "btn btn-sm", text: "猜你喜欢", disabled: busyKey === "rec", onclick: () => runDiscoverRecommend("guess") }),
      el("button", { class: "btn btn-sm", text: "推荐歌单", disabled: busyKey === "rec", onclick: () => runDiscoverRecommend("songlist") }),
      el("button", { class: "btn btn-sm", text: "最新歌曲", disabled: busyKey === "rec", onclick: () => runDiscoverRecommend("newsong") }),
    ),
  );
  container.appendChild(bar);

  if (discoverDetail) {
    const isAlbum = Boolean(discoverDetail.album);
    const meta = isAlbum ? discoverDetail.album : discoverDetail.song;
    const cmText = el("textarea", { class: "textarea", rows: 3, placeholder: "写一条真诚、有具体听感的评论草稿..." });
    const detCard = el("div", { class: "card" },
      el("div", { class: "card-head" },
        el("div", null,
          el("div", { class: "item-title", text: meta.name || "" }),
          el("div", { class: "item-sub", text: `${meta.singer || ""} ${meta.publicTime ? "· " + meta.publicTime : ""}` }),
        ),
        el("div", { class: "btn-row" },
          meta.h5Url ? el("button", { class: "link-btn", text: "打开 ↗", onclick: () => openExternal(meta.h5Url) }) : null,
          el("button", { class: "btn btn-sm", text: "返回列表", onclick: () => { discoverDetail = null; render(); } }),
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
        el("div", { class: "row-label", text: "发表评论" }),
        cmText,
        el("div", { class: "btn-row" },
          el("button", {
            class: "btn btn-primary btn-sm",
            text: busyKey === "post" ? "发送中…" : "直接发表评论",
            disabled: busyKey === "post",
            onclick: async () => {
              if (!cmText.value.trim()) { showToast("请先输入评论正文", "err"); return; }
              busyKey = "post"; render();
              try {
                const res = await callTool<any>("app_comment_post", {
                  bizType: isAlbum ? "album" : "song",
                  bizId: meta.id,
                  title: meta.name,
                  content: cmText.value.trim(),
                });
                if (state && res.quota) state.quota = res.quota;
                if (state && res.traffic) state.traffic = res.traffic;
                if (res.ok) {
                  cmText.value = "";
                  showToast(`已发表评论（cmId=${res.cmId || "ok"}）`, "ok");
                } else {
                  showToast(`发送失败：${res.error || res.msg || "未知错误"}`, "err", res.verifyUrl || "");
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
                  const mentionHint = cfg?.mention?.enabled && cfg?.mention?.name
                    ? `，并按配置自动附带 @${cfg.mention.name.replace(/^@+/, "")}`
                    : "";
                  const action = cfg?.comment?.enabled === false
                    ? "写一段推荐摘要写入公开日记（当前已关闭评论，不要发表）"
                    : `通过 qqm comment --go 直接发表 1 条真诚不浮夸的评论${mentionHint}`;
                  return askAgent(`请帮我基于${target}的热评和特色，${action}。`);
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
                  el("span", { class: "row-hint", text: `👍 ${c.praiseNum || 0}` }),
                ),
                el("div", { class: "row-hint", style: "color:var(--text-2); margin-top:4px", text: c.content }),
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
      el("div", { class: "card-title", text: `结果（${discoverItems.length}）` }),
    ),
  );
  for (const it of discoverItems) {
    const canInspect = it.kind === "album" || it.kind === "song";
    listCard.appendChild(
      el("div", { class: "item" },
        el("div", { class: "item-top" },
          el("div", null,
            el("span", { class: "item-title", text: it.name || "" }),
            el("span", { class: "tag", text: it.kind === "album" ? "专辑" : it.kind === "song" ? "单曲" : it.kind === "playlist" ? "歌单" : "歌手" }),
          ),
          el("div", { class: "btn-row" },
            canInspect ? el("button", { class: "btn btn-sm", text: "详情 / 热评", onclick: () => loadDiscoverDetail(it) }) : null,
            it.h5Url ? el("button", { class: "link-btn", text: "打开 ↗", onclick: () => openExternal(it.h5Url) }) : null,
          ),
        ),
        el("div", { class: "item-sub", text: `${it.singer || ""}${it.publicTime ? " · " + it.publicTime : ""}${it.album ? " · 《" + it.album + "》" : ""}` }),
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

  // Card 2: @ Mention target configuration
  if (match("提及 @ 指定人 艾特 好友 mention at 评论 通知")) {
    const mention = config.mention ?? { enabled: false, name: "", uid: "", position: "prefix" };
    const nameInp = el("input", {
      class: "input",
      style: "width:100%",
      value: mention.name || "",
      placeholder: "输入昵称，多个用逗号分隔（如：好友A，好友B）",
    });
    const uidInp = el("input", {
      class: "input",
      style: "width:100%",
      value: mention.uid || "",
      placeholder: "可选：记录对方 musicid / encryptUin",
    });
    const posSel = el("select", { class: "select" },
      el("option", { value: "prefix", text: "开头：@昵称 正文", selected: mention.position !== "suffix" }),
      el("option", { value: "suffix", text: "末尾：正文 @昵称", selected: mention.position === "suffix" }),
    );
    const previewEl = el("div", { class: "pill-row" });
    const updatePreview = () => {
      const tags = nameInp.value
        .split(/[,，\s]+/)
        .map((s) => s.replace(/^@+/, "").trim())
        .filter(Boolean)
        .filter((s, idx, arr) => arr.indexOf(s) === idx)
        .map((s) => `@${s}`);
      if (!tags.length) {
        previewEl.textContent = "预览：未填写昵称（启用并填写后会自动拼到评论中）";
        return;
      }
      const tagStr = tags.join(" ");
      previewEl.textContent = posSel.value === "suffix"
        ? `预览：这张专辑的编曲太扎实了 ${tagStr}`
        : `预览：${tagStr} 这张专辑的编曲太扎实了`;
    };
    nameInp.addEventListener("input", updatePreview);
    posSel.addEventListener("change", updatePreview);
    updatePreview();

    const shareInp = el("input", {
      class: "input",
      style: "flex:1; min-width:0",
      placeholder: "粘贴 QQ 音乐分享文本或短链（如 https://c6.y.qq.com/...）",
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
          uidInp.value = res.encryptUin || "";
          if (res.name) {
            const existing = nameInp.value
              .split(/[,，\s]+/)
              .map((s) => s.replace(/^@+/, "").trim())
              .filter(Boolean);
            if (!existing.includes(res.name)) {
              existing.push(res.name);
              nameInp.value = existing.join("，");
            }
          }
          updatePreview();
          shareInp.value = "";
          showToast(
            `已解析：${res.name || "未获取到昵称"}（${res.encryptUin}），请点击「应用」保存`,
            "ok",
          );
        } catch (e: any) {
          showToast(`解析失败：${e?.message || e}`, "err");
        } finally {
          shareBtn.disabled = false;
          shareBtn.textContent = "解析填入";
        }
      },
    });

    container.appendChild(
      el("div", { class: "card" },
        el("div", { class: "card-head" },
          el("div", { class: "card-title", text: "评论 @ 指定人" }),
          el("button", {
            class: "btn btn-sm btn-primary",
            text: "应用",
            onclick: () => saveConfigPatch({
              mention: {
                enabled: mention.enabled,
                name: nameInp.value.trim(),
                uid: uidInp.value.trim(),
                position: posSel.value === "suffix" ? "suffix" : "prefix",
              },
            }, "@指定人设置已保存"),
          }),
        ),
        el("div", { class: "row" },
          el("div", null,
            el("div", { class: "row-label", text: "评论自动 @ 指定人" }),
            el("div", { class: "row-hint", text: "开启后起草/发表评论时自动附带 @昵称（已包含则不重复添加）" }),
          ),
          makeSwitch(Boolean(mention.enabled), (v) => saveConfigPatch({
            mention: {
              enabled: v,
              name: nameInp.value.trim(),
              uid: uidInp.value.trim(),
              position: posSel.value === "suffix" ? "suffix" : "prefix",
            },
          }, v ? "已开启自动 @ 指定人" : "已关闭自动 @ 指定人")),
        ),
        el("div", { class: "row-col" },
          el("div", { class: "row-label", text: "从分享链接提取 encryptUin" }),
          el("div", { style: "display:flex; gap:8px; align-items:center" }, shareInp, shareBtn),
        ),
        el("div", { class: "row" }, el("div", { class: "row-label", text: "插入位置" }), posSel),
        el("div", { class: "row-col" }, el("div", { class: "row-label", text: "目标昵称" }), nameInp),
        el("div", { class: "row-col" }, el("div", { class: "row-label", text: "对方 encryptUin（必填以触发真 @ 提醒）" }), uidInp),
        previewEl,
        el("div", { class: "row-hint", text: "说明：填写对方 encryptUin 后，发表评论会自动附带结构化 AtList（T/S/E/ID）触发蓝字 @ 与提醒；未填 encryptUin 时仅作纯文本 @昵称。" }),
      ),
    );
  }

  // Card 2b: Remember @mentioned user taste & dual recommend mode + configurable cache limit (0..all)
  if (match("记住 喜好 口味 收藏 重温 新专辑 同步 缓存 mention taste revisit cache")) {
    const mention = config.mention ?? { enabled: false, name: "", uid: "", position: "prefix" };
    const taste: MentionTaste = mention.taste ?? {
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
    const mLabel = (mention.name || "").replace(/^@+/, "").trim() || "指定人";
    const activeLimit = mentionCacheLimitDraft !== null
      ? mentionCacheLimitDraft
      : (typeof taste.cacheLimit === "number" ? taste.cacheLimit : 30);

    const modeSel = el("select", { class: "select" },
      el("option", { value: "discover_new", text: "推荐新专辑（避开已收藏）", selected: taste.recommendMode !== "revisit_fav" }),
      el("option", { value: "revisit_fav", text: "重温收藏专辑（挑 TA 的旧碟）", selected: taste.recommendMode === "revisit_fav" }),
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

    const syncBtn = el("button", {
      class: "btn btn-sm",
      text: busyKey === "syncTaste"
        ? (activeLimit === -1 || activeLimit > 50 ? "分页同步中…" : "同步中…")
        : "从主页同步收藏",
      disabled: busyKey === "syncTaste" || !mention.uid,
      onclick: async () => {
        const limit = resolveSelectedLimit();
        mentionCacheLimitDraft = limit;
        if (limit === -1 || limit > 50) {
          showToast(limit === -1 ? "正在分页同步全部收藏，遵循限流间隔约需数秒…" : `正在分页同步前 ${limit} 张收藏…`, "info");
        }
        busyKey = "syncTaste"; render();
        try {
          const res = await callTool<any>("app_sync_mention_taste", { limit });
          if (!res.ok) {
            showToast(res.error || "同步失败", "err");
          } else {
            if (state && res.config) state.config = res.config;
            if (state && res.scheduleMeta) state.scheduleMeta = res.scheduleMeta;
            mentionCacheLimitDraft = null;
            if (limit === 0) {
              showToast("已设置为不缓存并清空收藏样本", "ok");
            } else {
              const tip = res.partialWarning ? `（${res.partialWarning}）` : "";
              showToast(`已同步 @${mLabel} ${res.total} 张收藏（缓存 ${res.syncedCount} 张）${tip}`, res.partialWarning ? "info" : "ok");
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
            el("div", { class: "row-label", text: expandMentionAlbums ? `已缓存全部 ${sampleAlbums.length} 张样本` : `已缓存收藏样本（展示前 ${displayAlbums.length} 张）` }),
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
      : el("div", { class: "row-hint", text: taste.cacheLimit === 0 ? "当前设为「不缓存 (0 张)」。调整上限并点击同步即可拉取。" : mention.uid ? "点击右上「从主页同步收藏」自动记住对方公开收藏的专辑。" : "请先在上方「评论 @ 指定人」填入 encryptUin 后再同步。" });

    const limitLabel = taste.cacheLimit === -1 ? "全部" : `${taste.cacheLimit} 张`;
    container.appendChild(
      el("div", { class: "card" },
        el("div", { class: "card-head" },
          el("div", { style: "display:flex; align-items:center; gap:6px; min-width:0" },
            el("div", { class: "card-title", text: "记住 @ 指定人喜好" }),
            el("span", { class: "title-badge", text: `@${mLabel}` }),
          ),
          el("div", { class: "btn-row" },
            syncBtn,
            el("button", {
              class: "btn btn-sm btn-primary",
              text: "保存喜好",
              onclick: () => {
                const modeVal: "discover_new" | "revisit_fav" = modeSel.value === "revisit_fav" ? "revisit_fav" : "discover_new";
                const limVal = resolveSelectedLimit();
                mentionCacheLimitDraft = null;
                if (scheduleDraft) scheduleDraft.mode = modeVal;
                return saveConfigPatch({
                  mention: {
                    taste: {
                      recommendMode: modeVal,
                      cacheLimit: limVal,
                      like: likeInp.value.split(/[,，、\n]+/).map((s) => s.trim()).filter(Boolean),
                      artists: artInp.value.split(/[,，、\n]+/).map((s) => s.trim()).filter(Boolean),
                      dislike: disInp.value.split(/[,，、\n]+/).map((s) => s.trim()).filter(Boolean),
                      notes: noteTa.value.trim(),
                    },
                  },
                  schedule: { mode: modeVal },
                }, "已记住 TA 的喜好");
              },
            }),
          ),
        ),
        el("div", {
          class: "pill-row",
          text: taste.favAlbumTotal > 0
            ? `收藏总数：${taste.favAlbumTotal} 张 · 缓存：${sampleAlbums.length} 张（上限：${limitLabel}）${taste.syncedAt ? ` · 同步于 ${formatTime(taste.syncedAt)}` : ""}`
            : `尚未同步对方收藏专辑（当前缓存上限：${limitLabel}）`,
        }),
        el("div", { class: "row" }, el("div", { class: "row-label", text: "推荐 / 互动模式" }), modeSel),
        el("div", { class: "row" },
          el("div", null,
            el("div", { class: "row-label", text: "收藏缓存数量" }),
            el("div", { class: "row-hint", text: "支持 0 到全部；设 0 保存会清空样本" }),
          ),
          el("div", { style: "display:flex; gap:6px; align-items:center" }, limitSel, customLimitInp),
        ),
        el("div", { class: "row-col" }, el("div", { class: "row-label", text: "TA 喜欢的风格 / 关键词" }), likeInp),
        el("div", { class: "row-col" }, el("div", { class: "row-label", text: "TA 常听的歌手 / 乐队" }), artInp),
        el("div", { class: "row-col" }, el("div", { class: "row-label", text: "TA 不喜欢 / 避雷" }), disInp),
        el("div", { class: "row-col" }, el("div", { class: "row-label", text: "补充备注" }), noteTa),
        sampleWrap,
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
            ? `${sched.enabled ? "已开启" : "未开启"} · ${formatDaysShort(sched.days || [])} ${(sched.times || []).join(" / ")} · ${sched.mode === "revisit_fav" ? "重温收藏专辑" : "推荐新专辑"}`
            : "前往右侧时钟图标「定时触发」页签设置自定义时间点。",
        }),
      ),
    );
  }

  // Card 3: Rate limit parameters
  if (match("每日上限 去重 冷却 间隔 risk limit cooldown")) {
    const limitInp = el("input", { class: "input input-num", type: "number", min: 0, max: 20, value: String(config.comment.dailyLimit) });
    const dedupInp = el("input", { class: "input input-num", type: "number", min: 0, max: 365, value: String(config.comment.dedupDays) });
    const gapInp = el("input", { class: "input input-num", type: "number", min: 60, value: String(config.risk.writeGapSec) });
    const minMsInp = el("input", { class: "input input-num", type: "number", min: 1000, value: String(config.risk.minGapMs) });
    container.appendChild(
      el("div", { class: "card" },
        el("div", { class: "card-head" },
          el("div", { class: "card-title", text: "配额与频率限制" }),
          el("button", {
            class: "btn btn-sm btn-primary",
            text: "应用",
            onclick: () => saveConfigPatch({
              comment: { dailyLimit: Number(limitInp.value), dedupDays: Number(dedupInp.value) },
              risk: { writeGapSec: Number(gapInp.value), minGapMs: Number(minMsInp.value) },
            }),
          }),
        ),
        el("div", { class: "row" }, el("div", { class: "row-label", text: "每日评论上限" }), limitInp),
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
                showToast(`已保存人设（${res.bytes} 字节）`, "ok");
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
  const meta = state.scheduleMeta;
  const dayNames = ["日", "一", "二", "三", "四", "五", "六"];
  const presetTimes = ["09:00", "12:30", "21:30", "23:00"];

  const saveSched = async (nextDraft: ScheduleConfig, msg = "已保存定时触发设置") => {
    busyKey = "saveSched"; render();
    try {
      const res = await callTool<any>("app_save_schedule", { schedule: { ...nextDraft } });
      if (res.ok && state) {
        state.config = res.config;
        state.scheduleMeta = res.scheduleMeta;
        scheduleDraft = null;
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
        canSendMessage
          ? el("button", {
              class: "btn btn-primary btn-sm",
              text: "立即按此规则执行",
              onclick: () => askAgent(buildQuickPrompt(config, draft.mode)),
            })
          : el("span", { class: "row-hint", text: "请在对话侧边栏打开以支持控制板内到点自动触发。" }),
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

  // Card 3: Mode, action & custom prompt note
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
          el("button", {
            class: `seg-btn ${draft.mode === "discover_new" ? "active" : ""}`,
            text: "推荐新专辑",
            onclick: () => { draft.mode = "discover_new"; render(); },
          }),
          el("button", {
            class: `seg-btn ${draft.mode === "revisit_fav" ? "active" : ""}`,
            text: "重温收藏专辑",
            onclick: () => { draft.mode = "revisit_fav"; render(); },
          }),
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
      el("div", { class: "row-hint", text: "控制板在对话侧边栏保持打开时，每 15 秒校验一次本地时间，命中任意多个自定义 HH:MM 时间点都会自动触发（同一分钟防重复）。同时会自动同步 Cron 规则供后台定时自动化使用。" }),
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
