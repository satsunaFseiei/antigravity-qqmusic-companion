import fs from 'node:fs'
import path from 'node:path'
import { HOME } from './paths.mjs'
import { computeMentionSummary, getRecommendModeLabel, normalizeRecommendMode, readPersona } from './config.mjs'
import { buildStyleMemoryClause, readStyleMemory } from './style-learn.mjs'

export const DEFAULT_SIDECAR_ID = 'qqmusic-companion-schedule'

const DAY_LABELS = ['周日', '周一', '周二', '周三', '周四', '周五', '周六']

export function toWorkspaceFileUri(raw) {
  const s = String(raw ?? '').trim()
  if (!s) return ''
  if (/^file:\/\//i.test(s)) return s
  const normalized = s.replace(/\\/g, '/')
  if (/^[a-zA-Z]:\//.test(normalized)) return `file:///${normalized}`
  if (normalized.startsWith('/')) return `file://${normalized}`
  return normalized
}

export function getSidecarJsonPath(sidecarId = DEFAULT_SIDECAR_ID, baseDirOverride = '') {
  const safeId = String(sidecarId || DEFAULT_SIDECAR_ID).replace(/[^a-zA-Z0-9_-]/g, '') || DEFAULT_SIDECAR_ID
  const baseDir = baseDirOverride || process.env.QQM_SIDECAR_DIR || path.join(HOME, '.gemini', 'config', 'sidecars')
  return path.join(baseDir, safeId, 'sidecar.json')
}

export function normalizeTime(raw) {
  const m = String(raw ?? '').trim().match(/^(\d{1,2}):(\d{1,2})$/)
  if (!m) return null
  const h = Number(m[1])
  const min = Number(m[2])
  if (!Number.isInteger(h) || !Number.isInteger(min) || h < 0 || h > 23 || min < 0 || min > 59) return null
  return {
    h,
    min,
    text: `${String(h).padStart(2, '0')}:${String(min).padStart(2, '0')}`,
  }
}

export function formatDaysLabel(days) {
  const clean = [...new Set((Array.isArray(days) ? days : []).map(Number).filter((n) => Number.isInteger(n) && n >= 0 && n <= 6))].sort((a, b) => a - b)
  if (!clean.length || clean.length === 7) return '每天'
  const key = clean.join(',')
  if (key === '1,2,3,4,5') return '工作日'
  if (key === '0,6') return '周末'
  return clean.map((d) => DAY_LABELS[d]).join(' / ')
}

export function buildCronExpression(schedule = {}) {
  const tz = String(schedule.timezone || 'Asia/Shanghai').trim() || 'Asia/Shanghai'
  const rawTimes = Array.isArray(schedule.times) && schedule.times.length ? schedule.times : ['21:30']
  const parsed = rawTimes.map(normalizeTime).filter(Boolean)
  const times = parsed.length ? parsed : [{ h: 21, min: 30, text: '21:30' }]
  times.sort((a, b) => (a.h !== b.h ? a.h - b.h : a.min - b.min))

  const minutes = [...new Set(times.map((t) => t.min))]
  const targetMin = times[0].min
  const hours = [...new Set(times.map((t) => t.h))].sort((a, b) => a - b)

  const days = [...new Set((Array.isArray(schedule.days) ? schedule.days : []).map(Number).filter((n) => Number.isInteger(n) && n >= 0 && n <= 6))].sort((a, b) => a - b)
  let dow = '*'
  if (days.length > 0 && days.length < 7) {
    const key = days.join(',')
    if (key === '1,2,3,4,5') dow = '1-5'
    else if (key === '0,6') dow = '0,6'
    else dow = key
  }

  const cron = `CRON_TZ=${tz} ${targetMin} ${hours.join(',')} * * ${dow}`
  const multiMinuteWarning =
    minutes.length > 1
      ? `检测到多个不同分钟的时间点（${times.map((t) => t.text).join('、')}），单个 Cron 已按首个分钟 :${String(targetMin).padStart(2, '0')} 对齐。`
      : null

  return {
    cron,
    timezone: tz,
    times: times.map((t) => t.text),
    days: days.length ? days : [0, 1, 2, 3, 4, 5, 6],
    daysLabel: formatDaysLabel(days),
    multiMinuteWarning,
  }
}

export function buildSchedulePrompt(config = {}, override = {}, personaOverride = null) {
  const sched = { ...(config.schedule || {}), ...(override || {}) }
  const mode = normalizeRecommendMode(sched.mode)
  const action = sched.action === 'discover_and_diary' ? 'discover_and_diary' : 'discover_and_comment'
  const useMentionTaste = sched.useMentionTaste !== false
  const mention = config.mention || {}
  const summary = computeMentionSummary(mention)
  const selectedTargets = summary.selectedTargets || []
  const tagDisplay = selectedTargets.length
    ? selectedTargets.map((t) => `@${t.name}`).join('、')
    : (String(mention.name || '').replace(/^@+/, '').trim() ? `@${String(mention.name || '').replace(/^@+/, '').trim()}` : '')
  const atInline = selectedTargets.length
    ? selectedTargets.map((t) => `@${t.name}`).join(' ')
    : (String(mention.name || '').replace(/^@+/, '').trim() ? `@${String(mention.name || '').replace(/^@+/, '').trim()}` : '')
  const taste = mention.taste || {}
  const commentEnabled = config.comment?.enabled !== false && action === 'discover_and_comment'

  const parts = [
    '请使用 qqmusic-companion 插件先执行 qqm traffic status、qqm deps 与 qqm diary read --kind public 检查状态与历史推荐（如遇风控锁停或未登录立即停止并汇报）。',
  ]

  const tasteSummaryBits = []
  if (useMentionTaste && tagDisplay) {
    if (summary.shared) {
      const sh = summary.shared
      if (sh.commonLikes.length) {
        tasteSummaryBits.push(`共同风格交集：${sh.commonLikes.map((x) => `${x.tag}(${x.count}人)`).join(' / ')}`)
      } else if (sh.unionLikes.length) {
        tasteSummaryBits.push(`风格并集：${sh.unionLikes.slice(0, 8).join(' / ')}`)
      }
      if (sh.commonArtists.length) {
        tasteSummaryBits.push(`共同常听歌手：${sh.commonArtists.slice(0, 8).map((x) => `${x.name}(${x.count}人)`).join('、')}`)
      }
      if (sh.commonAlbums.length) {
        tasteSummaryBits.push(`共同收藏专辑：${sh.commonAlbums.slice(0, 5).map((a) => `《${a.name}》`).join('、')}${sh.commonAlbums.length > 5 ? `等${sh.commonAlbums.length}张` : ''}`)
      }
      if (sh.sharedDislike.length) tasteSummaryBits.push(`合并避雷：${sh.sharedDislike.join(' / ')}`)
    } else {
      if (Array.isArray(taste.like) && taste.like.length) tasteSummaryBits.push(`风格偏好：${taste.like.join(' / ')}`)
      if (Array.isArray(taste.artists) && taste.artists.length) tasteSummaryBits.push(`常听歌手：${taste.artists.slice(0, 10).join('、')}`)
      if (Array.isArray(taste.dislike) && taste.dislike.length) tasteSummaryBits.push(`避雷：${taste.dislike.join(' / ')}`)
      if (taste.notes) tasteSummaryBits.push(`备注：${taste.notes}`)
    }
  }

  if (mode === 'revisit_fav') {
    const targetText = tagDisplay || '目标好友'
    const sharedHint = summary.shared
      ? '（多人模式：优先挑选大家共同收藏的专辑，或共同常听歌手的代表旧专）'
      : ''
    parts.push(
      `本次模式为【重温收藏专辑】：请优先从已记住的 ${targetText} 公开收藏专辑样本${sharedHint}（必要时运行 qqm user-albums 查看更多）中，挑出 2 张不在最近公开日记里刚写过、最值得重温的收藏旧专，细读曲目与热评。`,
    )
  } else if (mode === 'digger') {
    const joinTaste = tasteSummaryBits.length
      ? (summary.shared
        ? `，并结合多人（${tagDisplay}）共同喜好分析（${tasteSummaryBits.join('；')}）`
        : `，并结合 ${tagDisplay} 的喜好（${tasteSummaryBits.join('；')}）`)
      : ''
    const avoidLabel = summary.shared ? '多方' : '双方'
    parts.push(
      `本次模式为【Digger 淘碟（真小众高质量专辑挖掘）】：请务必先执行 qqm digger 从相似独立音乐人与深层分页中量化淘碟（必要时配合 qqm singer-similar / qqm singer-albums 顺藤摸瓜）。严格遵循真小众门槛：专辑评论数控制在 3~800 条之间、曲目至少 4 首（优先完整录音室专辑），坚决剔除热门流行爆款、网络口水歌、翻唱拼盘、DJ串烧、伴奏与合集。结合我的口味（${(config.preferences?.like || []).join(' / ') || '独立摇滚'}）${joinTaste}，避开${avoidLabel}已收藏及历史公开日记推荐过的专辑，精选 2 张审美质感出众的冷门佳作，细读曲目、流派/厂牌与评论区口碑。`,
    )
  } else {
    const joinTaste = tasteSummaryBits.length
      ? (summary.shared
        ? `，并结合多人（${tagDisplay}）共同喜好分析（${tasteSummaryBits.join('；')}）`
        : `，并结合 ${tagDisplay} 的喜好（${tasteSummaryBits.join('；')}）`)
      : ''
    const avoidLabel = summary.shared ? '多方' : '双方'
    parts.push(
      `本次模式为【推荐新专辑】：请结合我的口味（${(config.preferences?.like || []).join(' / ') || '独立摇滚'}）${joinTaste}，避开${avoidLabel}已收藏及历史公开日记推荐过的专辑，挑选 2 张值得整专听的新专辑，细读曲目与热评。`,
    )
  }

  if (useMentionTaste && mode === 'revisit_fav' && tasteSummaryBits.length) {
    parts.push(`参考 ${tagDisplay} 的偏好信息（${tasteSummaryBits.join('；')}）。`)
  }

  const personaText = (personaOverride !== null && personaOverride !== undefined)
    ? String(personaOverride).trim()
    : String(override?.persona ?? readPersona()).trim()
  if (personaText) {
    parts.push(`必须严格遵循以下【专属乐评人设】来起草公开日记与评论（若人设要求结尾加专属署名或标签，务必落在评论正文末尾并保持语气一致）：「${personaText.slice(0, 800)}」（注意：结尾标记请用自然词句如「整专已听。」，避免使用 [xxx · YYYY-MM-DD] 方括号日期模板以免触发平台机审仅自己可见）。`)
  }

  const styleClause = buildStyleMemoryClause(override?.styleMemory ?? readStyleMemory(), config.styleLearn || {})
  if (styleClause) {
    parts.push(styleClause)
  }

  parts.push('随后将 2 张专辑的名称、歌手、整专亮点、热评共鸣与 H5 链接追加写入公开日记（qqm diary append --kind public）。')

  if (commentEnabled) {
    const mentionTip = mention.enabled && atInline ? `（按配置自动附带结构化 AtList ${atInline}）` : ''
    parts.push(`最后挑选 1 张最契合的专辑或其中代表单曲，先干跑确认无误后通过 qqm comment --go 直接发表 1 条真诚评论${mentionTip}，严格遵守每日上限、30 天去重、冷却与风控保护。`)
  } else {
    parts.push('本次仅写公开日记，不要发表评论。')
  }

  const replyCfg = config.reply || {}
  if (replyCfg.enabled) {
    const whoTip = replyCfg.whoFilter === 'everyone' ? '所有人' : '已配置的 @ 指定人或白名单用户'
    if (replyCfg.replyToIncoming !== false) {
      parts.push(`【回复巡检】：请先运行 qqm replies-scan 检查我此前评论下的新子评论（仅筛选${whoTip}，单楼层最多 ${replyCfg.maxTurnsPerThread ?? 2} 轮），有合适的新回复时结合原曲/原专真诚回复（qqm comment --reply-id <replyToCmId> --root-id <rootCmId> --go）。`)
    }
    if (replyCfg.proactiveHotReply !== false) {
      parts.push(`【主动回热评】：逛歌读热评/最新评时，若遇到有共鸣的热评或好友评论，也可挑选 1 条使用 --reply-id <目标CmId> --go 礼貌搭话回复（严格遵守每日回复上限 ${replyCfg.dailyLimit ?? 3} 条、冷却与风控保护）。`)
    }
  }

  if (sched.customNote) {
    parts.push(`补充要求：${String(sched.customNote).trim()}`)
  }

  return parts.join('')
}

export function getScheduleMeta(config = {}, baseDirOverride = '') {
  const sched = config.schedule || {}
  const sidecarId = String(sched.sidecarId || DEFAULT_SIDECAR_ID).trim() || DEFAULT_SIDECAR_ID
  const sidecarPath = getSidecarJsonPath(sidecarId, baseDirOverride)
  const cronInfo = buildCronExpression(sched)
  return {
    sidecarId,
    sidecarPath,
    sidecarExists: fs.existsSync(sidecarPath),
    cron: cronInfo.cron,
    daysLabel: cronInfo.daysLabel,
    times: cronInfo.times,
    multiMinuteWarning: cronInfo.multiMinuteWarning,
    promptPreview: buildSchedulePrompt(config),
  }
}

export function syncScheduleSidecar(config = {}, baseDirOverride = '') {
  const sched = config.schedule || {}
  const trigger = config.trigger || {}
  const sidecarId = String(sched.sidecarId || DEFAULT_SIDECAR_ID).trim() || DEFAULT_SIDECAR_ID
  const filePath = getSidecarJsonPath(sidecarId, baseDirOverride)
  const cronInfo = buildCronExpression(sched)
  const prompt = buildSchedulePrompt(config)
  const modeLabel = getRecommendModeLabel(sched.mode)
  const actionLabel = sched.action === 'discover_and_diary' ? '写公开日记' : '写公开日记并低频留评'
  const model = ['flash', 'pro', 'flash_lite'].includes(trigger.model) ? trigger.model : 'flash'
  const reuse = trigger.reuseConversation !== false
  const workspaceUri = toWorkspaceFileUri(trigger.workspaceUri)

  const args = [cronInfo.cron]
  if (reuse) args.push('--reuse-conversation')
  args.push('agentapi', 'new-conversation', `--model=${model}`, '--', prompt)

  const payload = {
    builtin: 'schedule',
    args,
    restart_policy: 'always',
    display_name: 'QQ音乐定时寻碟与留评',
    description: `${cronInfo.daysLabel} ${cronInfo.times.join('、')} (${cronInfo.timezone}) 执行「${modeLabel}」并${actionLabel}。`,
    agent_permissions: {
      access_grants: ['command(node)'],
    },
  }
  if (workspaceUri) {
    payload.workspace_uris = [workspaceUri]
  }

  fs.mkdirSync(path.dirname(filePath), { recursive: true })
  const tmp = `${filePath}.${process.pid}.${Date.now()}.tmp`
  try {
    fs.writeFileSync(tmp, JSON.stringify(payload, null, 2) + '\n', 'utf8')
    fs.renameSync(tmp, filePath)
  } finally {
    fs.rmSync(tmp, { force: true })
  }

  return getScheduleMeta(config, baseDirOverride)
}
