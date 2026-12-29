import fs from 'node:fs'
import path from 'node:path'
import { configPath } from './paths.mjs'

export const RISK_DEFAULTS = {
  minGapMs: 2000,
  readHourly: 120,
  readDaily: 600,
  writeHourly: 3,
  writeDaily: 3,
  writeGapSec: 180,
}

export const DEFAULTS = {
  self: { musicid: 0, encryptUin: '', name: '', loginType: 0 },
  preferences: {
    like: ['华语流行', '独立摇滚', 'R&B', '城市流行'],
    artists: [],
    dislike: ['翻唱拼盘', 'DJ串烧'],
    preferKind: 'album',
  },
  comment: {
    enabled: true,
    mode: 'direct', // 低频直发，受每日上限 / 30 天去重 / 写冷却 / 风控熔断保护
    dailyLimit: 3,
    dedupDays: 30,
  },
  mention: {
    enabled: false,
    name: '', // 单个昵称，或用逗号/空格分隔多个昵称
    uid: '', // 可选：对方 encryptUin（触发真 @ 提醒必填）
    position: 'prefix', // 'prefix' | 'suffix'
    taste: {
      like: [],
      artists: [],
      dislike: [],
      notes: '',
      recommendMode: 'discover_new', // 'discover_new' | 'revisit_fav'
      cacheLimit: 30, // -1 = 全部, 0 = 不缓存, 1..2000 = 指定张数
      favAlbumTotal: 0,
      favAlbumsSample: [], // max 2000: { id, mid, name, singer }
      syncedAt: '',
    },
  },
  schedule: {
    enabled: false,
    timezone: 'Asia/Shanghai',
    times: ['21:30'],
    days: [0, 1, 2, 3, 4, 5, 6],
    mode: 'discover_new', // 'discover_new' | 'revisit_fav'
    action: 'discover_and_comment', // 'discover_and_diary' | 'discover_and_comment'
    useMentionTaste: true,
    customNote: '',
    sidecarId: 'qqmusic-companion-schedule',
    lastTriggeredSlot: '',
    lastTriggeredAt: '',
  },
  risk: { ...RISK_DEFAULTS },
}

export function merge(base, over) {
  const out = { ...base }
  for (const [k, v] of Object.entries(over || {})) {
    if (v && typeof v === 'object' && !Array.isArray(v)) {
      out[k] = merge(base?.[k] && typeof base[k] === 'object' && !Array.isArray(base[k]) ? base[k] : {}, v)
    } else {
      out[k] = v
    }
  }
  return out
}

export function readConfig(file = configPath) {
  let user = {}
  try {
    user = JSON.parse(fs.readFileSync(file, 'utf8'))
  } catch {}
  return merge(DEFAULTS, user)
}

export function writeConfig(next, file = configPath) {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  const tmp = `${file}.${process.pid}.${Date.now()}.tmp`
  try {
    fs.writeFileSync(tmp, JSON.stringify(next, null, 2) + '\n', 'utf8')
    fs.renameSync(tmp, file)
  } finally {
    fs.rmSync(tmp, { force: true })
  }
}

function cleanStringList(input, max = 40) {
  const arr = Array.isArray(input)
    ? input
    : typeof input === 'string'
      ? input.split(/[,，、\n]+/)
      : []
  const seen = new Set()
  const out = []
  for (const item of arr) {
    const clean = String(item ?? '').trim()
    if (!clean || seen.has(clean)) continue
    seen.add(clean)
    out.push(clean)
    if (out.length >= max) break
  }
  return out
}

function cleanTimeList(input) {
  const arr = Array.isArray(input)
    ? input
    : typeof input === 'string'
      ? input.split(/[,，\s]+/)
      : []
  const seen = new Set()
  const out = []
  for (const raw of arr) {
    const m = String(raw ?? '').trim().match(/^(\d{1,2}):(\d{1,2})$/)
    if (!m) continue
    const h = Number(m[1])
    const min = Number(m[2])
    if (!Number.isInteger(h) || !Number.isInteger(min) || h < 0 || h > 23 || min < 0 || min > 59) continue
    const norm = `${String(h).padStart(2, '0')}:${String(min).padStart(2, '0')}`
    if (seen.has(norm)) continue
    seen.add(norm)
    out.push(norm)
  }
  out.sort()
  return out.length ? out.slice(0, 6) : ['21:30']
}

function cleanDayList(input) {
  const arr = Array.isArray(input) ? input : []
  const seen = new Set()
  const out = []
  for (const raw of arr) {
    const n = Number(raw)
    if (!Number.isInteger(n) || n < 0 || n > 6 || seen.has(n)) continue
    seen.add(n)
    out.push(n)
  }
  out.sort((a, b) => a - b)
  return out.length ? out : [0, 1, 2, 3, 4, 5, 6]
}

export function sanitizeConfig(cfg) {
  const next = merge(DEFAULTS, cfg)
  next.comment.enabled = Boolean(next.comment.enabled)
  next.comment.mode = 'direct'
  const dl = Number(next.comment.dailyLimit)
  next.comment.dailyLimit = Number.isFinite(dl) ? Math.min(20, Math.max(0, Math.floor(dl))) : 3
  const dd = Number(next.comment.dedupDays)
  next.comment.dedupDays = Number.isFinite(dd) ? Math.min(365, Math.max(0, Math.floor(dd))) : 30

  next.mention = next.mention && typeof next.mention === 'object' ? next.mention : { ...DEFAULTS.mention }
  next.mention.enabled = Boolean(next.mention.enabled)
  next.mention.name = String(next.mention.name ?? '').trim()
  next.mention.uid = String(next.mention.uid ?? '').trim()
  next.mention.position = next.mention.position === 'suffix' ? 'suffix' : 'prefix'

  const rawTaste = next.mention.taste && typeof next.mention.taste === 'object' ? next.mention.taste : {}
  const rawCacheLimit = rawTaste.cacheLimit
  let cacheLimit = 30
  if (rawCacheLimit === -1 || rawCacheLimit === '-1' || rawCacheLimit === 'all' || rawCacheLimit === '全部') {
    cacheLimit = -1
  } else if (rawCacheLimit !== undefined && rawCacheLimit !== null && rawCacheLimit !== '') {
    const n = Math.floor(Number(rawCacheLimit))
    if (Number.isFinite(n)) cacheLimit = n < 0 ? -1 : Math.min(2000, n)
  }
  const sample = Array.isArray(rawTaste.favAlbumsSample) ? rawTaste.favAlbumsSample : []
  const cleanedSample = sample
    .filter((a) => a && (a.name || a.mid || a.id))
    .slice(0, 2000)
    .map((a) => ({
      id: Math.max(0, Math.floor(Number(a.id) || 0)),
      mid: String(a.mid ?? '').trim(),
      name: String(a.name ?? '').trim(),
      singer: String(a.singer ?? '').trim(),
    }))
  next.mention.taste = {
    like: cleanStringList(rawTaste.like, 40),
    artists: cleanStringList(rawTaste.artists, 40),
    dislike: cleanStringList(rawTaste.dislike, 40),
    notes: String(rawTaste.notes ?? '').trim().slice(0, 1000),
    recommendMode: rawTaste.recommendMode === 'revisit_fav' ? 'revisit_fav' : 'discover_new',
    cacheLimit,
    favAlbumTotal: Math.max(0, Math.floor(Number(rawTaste.favAlbumTotal) || 0)),
    favAlbumsSample: cacheLimit >= 0 ? cleanedSample.slice(0, cacheLimit) : cleanedSample,
    syncedAt: String(rawTaste.syncedAt ?? '').trim(),
  }

  const rawSched = next.schedule && typeof next.schedule === 'object' ? next.schedule : {}
  next.schedule = {
    enabled: Boolean(rawSched.enabled),
    timezone: String(rawSched.timezone ?? '').trim() || 'Asia/Shanghai',
    times: cleanTimeList(rawSched.times),
    days: cleanDayList(rawSched.days),
    mode: rawSched.mode === 'revisit_fav' ? 'revisit_fav' : 'discover_new',
    action: rawSched.action === 'discover_and_diary' ? 'discover_and_diary' : 'discover_and_comment',
    useMentionTaste: rawSched.useMentionTaste !== false,
    customNote: String(rawSched.customNote ?? '').trim().slice(0, 400),
    sidecarId: String(rawSched.sidecarId ?? '').trim() || 'qqmusic-companion-schedule',
    lastTriggeredSlot: String(rawSched.lastTriggeredSlot ?? '').trim(),
    lastTriggeredAt: String(rawSched.lastTriggeredAt ?? '').trim(),
  }

  next.risk.minGapMs = Math.max(1000, Math.min(60_000, Math.floor(Number(next.risk.minGapMs) || 2000)))
  next.risk.writeGapSec = Math.max(60, Math.min(3600, Math.floor(Number(next.risk.writeGapSec) || 180)))
  next.risk.writeHourly = Math.max(1, Math.min(20, Math.floor(Number(next.risk.writeHourly) || 3)))
  next.risk.writeDaily = Math.max(1, Math.min(30, Math.floor(Number(next.risk.writeDaily) || 3)))
  next.risk.readHourly = Math.max(10, Math.min(1000, Math.floor(Number(next.risk.readHourly) || 120)))
  next.risk.readDaily = Math.max(20, Math.min(5000, Math.floor(Number(next.risk.readDaily) || 600)))

  next.preferences.preferKind = next.preferences.preferKind === 'song' ? 'song' : 'album'
  return next
}

export function parseConfigValue(raw) {
  if (raw === 'true') return true
  if (raw === 'false') return false
  if (raw !== '' && !Number.isNaN(Number(raw)) && /^-?\d+(\.\d+)?$/.test(String(raw))) {
    return Number(raw)
  }
  try {
    const parsed = JSON.parse(raw)
    if (typeof parsed === 'object' || typeof parsed === 'boolean' || typeof parsed === 'number') return parsed
  } catch {}
  return String(raw)
}

export function setConfigKey(dotKey, rawValue, file = configPath) {
  const parts = String(dotKey || '').split('.').filter(Boolean)
  if (!parts.length) throw new Error('无效的配置键名')
  const cur = readConfig(file)
  let target = cur
  for (let i = 0; i < parts.length - 1; i++) {
    const k = parts[i]
    if (!target[k] || typeof target[k] !== 'object' || Array.isArray(target[k])) target[k] = {}
    target = target[k]
  }
  target[parts[parts.length - 1]] = parseConfigValue(rawValue)
  const clean = sanitizeConfig(cur)
  writeConfig(clean, file)
  return clean
}

export function riskSettings(file = configPath) {
  return { ...sanitizeConfig(readConfig(file)).risk }
}

export function formatMentionTags(mention) {
  if (!mention || !mention.enabled) return []
  const raw = String(mention.name ?? '')
  const seen = new Set()
  const tags = []
  for (const part of raw.split(/[,，\s]+/)) {
    const clean = part.replace(/^@+/, '').trim()
    if (!clean || seen.has(clean)) continue
    seen.add(clean)
    tags.push(`@${clean}`)
  }
  return tags
}

/**
 * Idempotently attach configured `@昵称` tags to comment text.
 * Existing `@昵称` tokens in `content` are never duplicated.
 */
export function applyMention(content, mention) {
  const body = String(content ?? '').trim()
  const tags = formatMentionTags(mention)
  if (!tags.length) return body
  const missing = tags.filter((tag) => !body.includes(tag))
  if (!missing.length) return body
  const tagText = missing.join(' ')
  if (!body) return tagText
  return mention?.position === 'suffix' ? `${body} ${tagText}` : `${tagText} ${body}`
}

/**
 * Build QQ Music structured `AtList` entries (`{ T: 0, S, E, ID }`) matching
 * `@昵称` tokens in `content` paired positionally with `mention.uid`.
 * Offsets `S` and `E` are 0-based inclusive Unicode code-point indices.
 */
export function buildAtList(content, mention) {
  if (!mention || !mention.enabled) return []
  const names = []
  const seen = new Set()
  for (const part of String(mention.name ?? '').split(/[,，\s]+/)) {
    const clean = part.replace(/^@+/, '').trim()
    if (!clean || seen.has(clean)) continue
    seen.add(clean)
    names.push(clean)
  }
  const uids = String(mention.uid ?? '')
    .split(/[,，\s]+/)
    .map((s) => s.trim())
    .filter(Boolean)
  const str = String(content ?? '')
  const out = []
  const count = Math.min(names.length, uids.length)
  for (let i = 0; i < count; i++) {
    const tag = `@${names[i]}`
    const idx = str.indexOf(tag)
    if (idx < 0) continue
    const start = [...str.slice(0, idx)].length
    const end = start + [...tag].length - 1
    out.push({ T: 0, S: start, E: end, ID: uids[i] })
  }
  return out
}

/**
 * Merge fetched public favorite albums from the @mentioned user into `mention.taste`
 * while preserving user-edited `like`, `dislike`, `notes`, and `recommendMode`.
 */
export function summarizeMentionAlbums(albums = [], total = 0, existingTaste = {}, cacheLimitOverride = undefined) {
  const prev = existingTaste && typeof existingTaste === 'object' ? existingTaste : {}
  const rawLimit = cacheLimitOverride !== undefined ? cacheLimitOverride : prev.cacheLimit
  let cacheLimit = 30
  if (rawLimit === -1 || rawLimit === '-1' || rawLimit === 'all' || rawLimit === '全部') {
    cacheLimit = -1
  } else if (rawLimit !== undefined && rawLimit !== null && rawLimit !== '') {
    const n = Math.floor(Number(rawLimit))
    if (Number.isFinite(n)) cacheLimit = n < 0 ? -1 : Math.min(2000, n)
  }
  const maxItems = cacheLimit === -1 ? 2000 : cacheLimit
  const list = Array.isArray(albums) ? albums : []
  const artistCounts = new Map()
  const sample = []
  for (const a of list) {
    if (!a) continue
    const name = String(a.name ?? a.title ?? '').trim()
    const mid = String(a.mid ?? '').trim()
    const id = Math.max(0, Math.floor(Number(a.id) || 0))
    const singer = String(
      a.singer || (Array.isArray(a.singers) ? a.singers.map((s) => (typeof s === 'string' ? s : s?.name || '')).filter(Boolean).join(' / ') : ''),
    ).trim()
    if ((name || mid || id) && sample.length < maxItems) {
      sample.push({ id, mid, name, singer })
    }
    if (singer) {
      for (const s of singer.split(/\s*\/\s*/)) {
        const clean = s.trim()
        if (!clean || clean.toLowerCase() === 'various artists') continue
        artistCounts.set(clean, (artistCounts.get(clean) || 0) + 1)
      }
    }
  }
  const rankedArtists = [...artistCounts.entries()]
    .sort((a, b) => b[1] - a[1])
    .map(([name]) => name)
  const mergedArtists = cleanStringList([...(Array.isArray(prev.artists) ? prev.artists : []), ...rankedArtists], 40)
  return {
    like: cleanStringList(prev.like, 40),
    artists: mergedArtists,
    dislike: cleanStringList(prev.dislike, 40),
    notes: String(prev.notes ?? '').trim().slice(0, 1000),
    recommendMode: prev.recommendMode === 'revisit_fav' ? 'revisit_fav' : 'discover_new',
    cacheLimit,
    favAlbumTotal: Math.max(sample.length, Math.floor(Number(total) || 0)),
    favAlbumsSample: sample,
    syncedAt: new Date().toISOString(),
  }
}
