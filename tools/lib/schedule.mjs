import fs from 'node:fs'
import path from 'node:path'
import { HOME } from './paths.mjs'

export const DEFAULT_SIDECAR_ID = 'qqmusic-companion-schedule'

const DAY_LABELS = ['周日', '周一', '周二', '周三', '周四', '周五', '周六']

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

export function buildSchedulePrompt(config = {}, override = {}) {
  const sched = { ...(config.schedule || {}), ...(override || {}) }
  const mode = sched.mode === 'revisit_fav' ? 'revisit_fav' : 'discover_new'
  const action = sched.action === 'discover_and_diary' ? 'discover_and_diary' : 'discover_and_comment'
  const useMentionTaste = sched.useMentionTaste !== false
  const mention = config.mention || {}
  const mentionName = String(mention.name || '').replace(/^@+/, '').trim()
  const taste = mention.taste || {}
  const commentEnabled = config.comment?.enabled !== false && action === 'discover_and_comment'

  const parts = [
    '请使用 qqmusic-companion 插件先执行 qqm traffic status、qqm deps 与 qqm diary read --kind public 检查状态与历史推荐（如遇风控锁停或未登录立即停止并汇报）。',
  ]

  const tasteSummaryBits = []
  if (useMentionTaste && mentionName) {
    if (Array.isArray(taste.like) && taste.like.length) tasteSummaryBits.push(`风格偏好：${taste.like.join(' / ')}`)
    if (Array.isArray(taste.artists) && taste.artists.length) tasteSummaryBits.push(`常听歌手：${taste.artists.slice(0, 10).join('、')}`)
    if (Array.isArray(taste.dislike) && taste.dislike.length) tasteSummaryBits.push(`避雷：${taste.dislike.join(' / ')}`)
    if (taste.notes) tasteSummaryBits.push(`备注：${taste.notes}`)
  }

  if (mode === 'revisit_fav') {
    const targetText = mentionName ? `@${mentionName}` : '目标好友'
    parts.push(
      `本次模式为【重温收藏专辑】：请优先从已记住的 ${targetText} 公开收藏专辑样本（或运行 qqm user-albums --page 1 --num 30 查看更多）中，挑出 2 张不在最近公开日记里刚写过、最值得重温的收藏旧专，细读曲目与热评。`,
    )
  } else {
    const joinTaste = tasteSummaryBits.length ? `，并结合 @${mentionName} 的喜好（${tasteSummaryBits.join('；')}）` : ''
    parts.push(
      `本次模式为【推荐新专辑】：请结合我的口味（${(config.preferences?.like || []).join(' / ') || '独立摇滚'}）${joinTaste}，避开双方已收藏及历史公开日记推荐过的专辑，挑选 2 张值得整专听的新专辑，细读曲目与热评。`,
    )
  }

  if (useMentionTaste && mode === 'revisit_fav' && tasteSummaryBits.length) {
    parts.push(`参考 @${mentionName} 的偏好信息（${tasteSummaryBits.join('；')}）。`)
  }

  parts.push('随后将 2 张专辑的名称、歌手、整专亮点、热评共鸣与 H5 链接追加写入公开日记（qqm diary append --kind public）。')

  if (commentEnabled) {
    const mentionTip = mention.enabled && mentionName ? `（按配置自动附带结构化 AtList @${mentionName}）` : ''
    parts.push(`最后挑选 1 张最契合的专辑或其中代表单曲，先干跑确认无误后通过 qqm comment --go 直接发表 1 条真诚评论${mentionTip}，严格遵守每日上限、30 天去重、冷却与风控保护。`)
  } else {
    parts.push('本次仅写公开日记，不要发表评论。')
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
  const sidecarId = String(sched.sidecarId || DEFAULT_SIDECAR_ID).trim() || DEFAULT_SIDECAR_ID
  const filePath = getSidecarJsonPath(sidecarId, baseDirOverride)
  const cronInfo = buildCronExpression(sched)
  const prompt = buildSchedulePrompt(config)
  const modeLabel = sched.mode === 'revisit_fav' ? '重温收藏专辑' : '推荐新专辑'
  const actionLabel = sched.action === 'discover_and_diary' ? '写公开日记' : '写公开日记并低频留评'

  const payload = {
    builtin: 'schedule',
    args: [cronInfo.cron, 'agentapi', 'new-conversation', '--', prompt],
    restart_policy: 'always',
    display_name: 'QQ音乐定时寻碟与留评',
    description: `${cronInfo.daysLabel} ${cronInfo.times.join('、')} (${cronInfo.timezone}) 执行「${modeLabel}」并${actionLabel}。`,
    agent_permissions: {
      access_grants: ['command(node)'],
    },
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
