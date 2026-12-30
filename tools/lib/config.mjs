import fs from 'node:fs'
import path from 'node:path'
import { configPath, personaPath } from './paths.mjs'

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
  reply: {
    enabled: false,
    replyToIncoming: true,
    proactiveHotReply: true,
    whoFilter: 'mention_only', // 'mention_only' | 'everyone'
    whitelistUins: [],
    dailyLimit: 3,
    maxTurnsPerThread: 2,
    attachMentionOnReply: false,
  },
  styleLearn: {
    enabled: true,
    albumSampleCount: 10, // 3..30
    commentsPerAlbum: 15, // 5..25
    injectExamples: 10, // 3..20
    maxReplyChars: 45, // 15..120
    avoidAiCliches: true,
    saveImages: true,
    maxImages: 40, // 0..120
  },
  mention: {
    enabled: false,
    name: '', // 兼容派生：当前已选对象昵称（单人或逗号拼接多人）
    uid: '', // 兼容派生：当前已选对象 encryptUin
    position: 'prefix', // 'prefix' | 'suffix'
    targets: [], // 已保存的 @ 对象列表: [{ id, name, uid, taste }]
    selectedIds: [], // 当前勾选生效的对象 id 列表（单人或多人）
    taste: {
      like: [],
      artists: [],
      dislike: [],
      notes: '',
      recommendMode: 'discover_new', // 'discover_new' | 'revisit_fav' | 'digger'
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
    mode: 'discover_new', // 'discover_new' | 'revisit_fav' | 'digger'
    action: 'discover_and_comment', // 'discover_and_diary' | 'discover_and_comment'
    useMentionTaste: true,
    customNote: '',
    sidecarId: 'qqmusic-companion-schedule',
    lastTriggeredSlot: '',
    lastTriggeredAt: '',
  },
  trigger: {
    targetMode: 'auto_new', // 'current' | 'auto_new' | 'workspace_new'
    projectId: '',
    workspaceUri: '',
    reuseConversation: true,
    model: 'flash', // 'flash' | 'pro' | 'flash_lite'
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
  return sanitizeConfig(user)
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

export function readPersona(file = personaPath, maxChars = 1500) {
  try {
    const raw = fs.readFileSync(file, 'utf8').trim()
    return raw.length > maxChars ? raw.slice(0, maxChars).trim() : raw
  } catch {
    return ''
  }
}

export function writePersona(text, file = personaPath) {
  const clean = String(text ?? '')
  fs.mkdirSync(path.dirname(file), { recursive: true })
  const tmp = `${file}.${process.pid}.${Date.now()}.tmp`
  try {
    fs.writeFileSync(tmp, clean, 'utf8')
    fs.renameSync(tmp, file)
    try { fs.chmodSync(file, 0o600) } catch {}
  } finally {
    fs.rmSync(tmp, { force: true })
  }
  return clean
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

export const RECOMMEND_MODES = ['discover_new', 'revisit_fav', 'digger']

export const MODE_LABELS = {
  discover_new: '推荐新专辑',
  revisit_fav: '重温收藏专辑',
  digger: 'Digger 淘碟',
}

export function normalizeRecommendMode(raw, fallback = 'discover_new') {
  if (RECOMMEND_MODES.includes(raw)) return raw
  return RECOMMEND_MODES.includes(fallback) ? fallback : 'discover_new'
}

export function getRecommendModeLabel(mode) {
  return MODE_LABELS[normalizeRecommendMode(mode)]
}

function sanitizeTasteObject(rawTaste = {}, fallbackMode = 'discover_new') {
  const src = rawTaste && typeof rawTaste === 'object' ? rawTaste : {}
  const rawCacheLimit = src.cacheLimit
  let cacheLimit = 30
  if (rawCacheLimit === -1 || rawCacheLimit === '-1' || rawCacheLimit === 'all' || rawCacheLimit === '全部') {
    cacheLimit = -1
  } else if (rawCacheLimit !== undefined && rawCacheLimit !== null && rawCacheLimit !== '') {
    const n = Math.floor(Number(rawCacheLimit))
    if (Number.isFinite(n)) cacheLimit = n < 0 ? -1 : Math.min(2000, n)
  }
  const sample = Array.isArray(src.favAlbumsSample) ? src.favAlbumsSample : []
  const cleanedSample = sample
    .filter((a) => a && (a.name || a.mid || a.id))
    .slice(0, 2000)
    .map((a) => ({
      id: Math.max(0, Math.floor(Number(a.id) || 0)),
      mid: String(a.mid ?? '').trim(),
      name: String(a.name ?? '').trim(),
      singer: String(a.singer ?? '').trim(),
    }))
  const mode = normalizeRecommendMode(src.recommendMode, fallbackMode)
  return {
    like: cleanStringList(src.like, 40),
    artists: cleanStringList(src.artists, 40),
    dislike: cleanStringList(src.dislike, 40),
    notes: String(src.notes ?? '').trim().slice(0, 1000),
    recommendMode: mode,
    cacheLimit,
    favAlbumTotal: Math.max(0, Math.floor(Number(src.favAlbumTotal) || 0)),
    favAlbumsSample: cacheLimit >= 0 ? cleanedSample.slice(0, cacheLimit) : cleanedSample,
    syncedAt: String(src.syncedAt ?? '').trim(),
  }
}

function splitNameTokens(raw) {
  return String(raw ?? '')
    .split(/[,，\s]+/)
    .map((s) => s.replace(/^@+/, '').trim())
    .filter(Boolean)
    .filter((s, idx, arr) => arr.indexOf(s) === idx)
}

function splitUidTokens(raw) {
  return String(raw ?? '')
    .split(/[,，\s]+/)
    .map((s) => s.trim())
    .filter(Boolean)
}

function normalizeTargetId(rawId, name, uid, idx = 0) {
  const cleanId = String(rawId ?? '').trim()
  if (cleanId) return cleanId
  if (uid) return uid
  if (name) return `name:${name}`
  return `target_${idx + 1}`
}

function sanitizeTargetEntry(raw = {}, idx = 0, fallbackMode = 'discover_new') {
  const name = String(raw?.name ?? '').replace(/^@+/, '').trim()
  const uid = String(raw?.uid ?? '').trim()
  if (!name && !uid) return null
  const id = normalizeTargetId(raw?.id, name, uid, idx)
  return {
    id,
    name: name || uid,
    uid,
    taste: sanitizeTasteObject(raw?.taste || {}, fallbackMode),
  }
}

function albumMatchKey(album) {
  if (!album) return ''
  const mid = String(album.mid ?? '').trim().toLowerCase()
  if (mid) return `mid:${mid}`
  const id = Math.floor(Number(album.id) || 0)
  if (id > 0) return `id:${id}`
  const name = String(album.name ?? '').trim().toLowerCase()
  const singer = String(album.singer ?? '').trim().toLowerCase()
  return name ? `ns:${name}::${singer}` : ''
}

function extractTargetArtistNames(target) {
  const seen = new Map()
  const add = (rawName, albumHits = 0) => {
    const clean = String(rawName ?? '').trim()
    if (!clean || clean.toLowerCase() === 'various artists') return
    const k = clean.toLowerCase()
    const cur = seen.get(k) || { name: clean, albumHits: 0 }
    cur.albumHits += albumHits
    seen.set(k, cur)
  }
  for (const a of target?.taste?.artists || []) add(a, 0)
  for (const alb of target?.taste?.favAlbumsSample || []) {
    if (!alb?.singer) continue
    for (const s of String(alb.singer).split(/\s*\/\s*/)) add(s, 1)
  }
  return seen
}

/**
 * Analyze common & combined tastes across >=2 selected mention targets.
 */
export function analyzeSharedTaste(targets = [], fallbackMode = 'discover_new') {
  const list = Array.isArray(targets) ? targets.filter(Boolean) : []
  if (!list.length) return null

  const likeMap = new Map()
  const dislikeMap = new Map()
  const artistMap = new Map()
  const albumMap = new Map()

  for (const t of list) {
    const memberLabel = `@${t.name || t.uid}`
    const seenLike = new Set()
    for (const tag of t.taste?.like || []) {
      const k = tag.toLowerCase()
      if (seenLike.has(k)) continue
      seenLike.add(k)
      const cur = likeMap.get(k) || { tag, count: 0, memberNames: [] }
      cur.count += 1
      cur.memberNames.push(memberLabel)
      likeMap.set(k, cur)
    }

    for (const d of t.taste?.dislike || []) {
      const k = d.toLowerCase()
      if (!dislikeMap.has(k)) dislikeMap.set(k, d)
    }

    const tArtists = extractTargetArtistNames(t)
    for (const [k, info] of tArtists.entries()) {
      const cur = artistMap.get(k) || { name: info.name, count: 0, albumHits: 0, memberNames: [] }
      cur.count += 1
      cur.albumHits += info.albumHits
      cur.memberNames.push(memberLabel)
      artistMap.set(k, cur)
    }

    const seenAlbumInMember = new Set()
    for (const alb of t.taste?.favAlbumsSample || []) {
      const ak = albumMatchKey(alb)
      if (!ak || seenAlbumInMember.has(ak)) continue
      seenAlbumInMember.add(ak)
      const cur = albumMap.get(ak) || { ...alb, count: 0, memberNames: [] }
      cur.count += 1
      cur.memberNames.push(memberLabel)
      albumMap.set(ak, cur)
    }
  }

  const commonLikes = [...likeMap.values()]
    .filter((x) => x.count >= 2)
    .sort((a, b) => b.count - a.count)
  const unionLikes = [...likeMap.values()].sort((a, b) => b.count - a.count).map((x) => x.tag)

  const commonArtists = [...artistMap.values()]
    .filter((x) => x.count >= 2)
    .sort((a, b) => (b.count !== a.count ? b.count - a.count : b.albumHits - a.albumHits))
  const unionArtists = [...artistMap.values()]
    .sort((a, b) => (b.count !== a.count ? b.count - a.count : b.albumHits - a.albumHits))
    .map((x) => x.name)

  const commonAlbums = [...albumMap.values()]
    .filter((x) => x.count >= 2)
    .sort((a, b) => b.count - a.count)

  // Interleave samples so common albums come first, followed by balanced round-robin coverage
  const unionSample = []
  const usedKeys = new Set()
  for (const alb of commonAlbums) {
    const ak = albumMatchKey(alb)
    if (!ak || usedKeys.has(ak)) continue
    usedKeys.add(ak)
    unionSample.push({ id: alb.id || 0, mid: alb.mid || '', name: alb.name || '', singer: alb.singer || '' })
  }
  const perMember = list.map((t) => t.taste?.favAlbumsSample || [])
  const maxLen = perMember.reduce((m, arr) => Math.max(m, arr.length), 0)
  for (let i = 0; i < maxLen && unionSample.length < 2000; i++) {
    for (const arr of perMember) {
      if (i >= arr.length) continue
      const alb = arr[i]
      const ak = albumMatchKey(alb)
      if (!ak || usedKeys.has(ak)) continue
      usedKeys.add(ak)
      unionSample.push({ id: alb.id || 0, mid: alb.mid || '', name: alb.name || '', singer: alb.singer || '' })
      if (unionSample.length >= 2000) break
    }
  }

  const totalFavSum = list.reduce((sum, t) => sum + (t.taste?.favAlbumTotal || t.taste?.favAlbumsSample?.length || 0), 0)
  const latestSync = list
    .map((t) => t.taste?.syncedAt || '')
    .filter(Boolean)
    .sort()
    .pop() || ''

  const effectiveLike = commonLikes.length ? commonLikes.map((x) => x.tag) : unionLikes
  const effectiveArtists = commonArtists.length ? commonArtists.map((x) => x.name) : unionArtists
  const sharedDislike = [...dislikeMap.values()].slice(0, 40)

  const summaryBits = []
  if (commonLikes.length) summaryBits.push(`共同风格：${commonLikes.slice(0, 6).map((x) => x.tag).join(' / ')}`)
  if (commonArtists.length) summaryBits.push(`共听歌手：${commonArtists.slice(0, 6).map((x) => x.name).join('、')}`)
  if (commonAlbums.length) summaryBits.push(`共藏专辑：${commonAlbums.length} 张`)

  return {
    memberCount: list.length,
    memberNames: list.map((t) => t.name || t.uid),
    commonLikes,
    unionLikes: unionLikes.slice(0, 40),
    commonArtists: commonArtists.slice(0, 30),
    commonAlbums: commonAlbums.slice(0, 100),
    sharedDislike,
    totalFavSum,
    unionSampleCount: unionSample.length,
    summaryText: summaryBits.join('；') || '暂无直接交集，建议结合多人风格并集探索',
    effectiveTaste: {
      like: cleanStringList(effectiveLike, 40),
      artists: cleanStringList(effectiveArtists, 40),
      dislike: sharedDislike,
      notes: summaryBits.join('；'),
      recommendMode: normalizeRecommendMode(fallbackMode),
      cacheLimit: -1,
      favAlbumTotal: totalFavSum,
      favAlbumsSample: unionSample,
      syncedAt: latestSync,
    },
  }
}

export function getSelectedMentionTargets(mention = {}) {
  const targets = Array.isArray(mention?.targets) ? mention.targets : []
  const selectedIds = Array.isArray(mention?.selectedIds) ? mention.selectedIds : []
  const byId = new Map(targets.map((t) => [t.id, t]))
  return selectedIds.map((id) => byId.get(id)).filter(Boolean)
}

export function computeMentionSummary(mention = {}) {
  const targets = Array.isArray(mention?.targets) ? mention.targets : []
  const selected = getSelectedMentionTargets(mention)
  const mode = selected.length >= 2 ? 'multi' : selected.length === 1 ? 'single' : 'none'
  const shared = selected.length >= 2 ? analyzeSharedTaste(selected, mention?.taste?.recommendMode) : null
  return {
    enabled: Boolean(mention?.enabled),
    mode,
    targetCount: targets.length,
    selectedCount: selected.length,
    selectedTargets: selected.map((t) => ({
      id: t.id,
      name: t.name,
      uid: t.uid,
      favAlbumTotal: t.taste?.favAlbumTotal || 0,
      sampleCount: t.taste?.favAlbumsSample?.length || 0,
      like: t.taste?.like || [],
      artists: t.taste?.artists || [],
      dislike: t.taste?.dislike || [],
      syncedAt: t.taste?.syncedAt || '',
    })),
    shared: shared
      ? {
          memberCount: shared.memberCount,
          memberNames: shared.memberNames,
          commonLikes: shared.commonLikes,
          unionLikes: shared.unionLikes,
          commonArtists: shared.commonArtists,
          commonAlbums: shared.commonAlbums,
          sharedDislike: shared.sharedDislike,
          totalFavSum: shared.totalFavSum,
          unionSampleCount: shared.unionSampleCount,
          summaryText: shared.summaryText,
        }
      : null,
  }
}

function buildLegacyTargets(rawMention, fallbackMode = 'discover_new') {
  const names = splitNameTokens(rawMention?.name)
  const uids = splitUidTokens(rawMention?.uid)
  const legacyTaste = sanitizeTasteObject(rawMention?.taste || {}, fallbackMode)
  const count = Math.max(names.length, uids.length)
  const targets = []
  for (let i = 0; i < count; i++) {
    const name = names[i] || uids[i] || ''
    const uid = uids[i] || ''
    if (!name && !uid) continue
    targets.push(sanitizeTargetEntry({
      id: normalizeTargetId('', name, uid, i),
      name,
      uid,
      taste: i === 0 ? legacyTaste : sanitizeTasteObject({}, fallbackMode),
    }, i, fallbackMode))
  }
  return targets.filter(Boolean)
}

export function sanitizeConfig(cfg) {
  const next = merge(structuredClone(DEFAULTS), cfg)
  next.comment.enabled = Boolean(next.comment.enabled)
  next.comment.mode = 'direct'
  const dl = Number(next.comment.dailyLimit)
  next.comment.dailyLimit = Number.isFinite(dl) ? Math.min(20, Math.max(0, Math.floor(dl))) : 3
  const dd = Number(next.comment.dedupDays)
  next.comment.dedupDays = Number.isFinite(dd) ? Math.min(365, Math.max(0, Math.floor(dd))) : 30

  const rawReply = next.reply && typeof next.reply === 'object' ? next.reply : {}
  const rLimit = Number(rawReply.dailyLimit)
  const rTurns = Number(rawReply.maxTurnsPerThread)
  next.reply = {
    enabled: Boolean(rawReply.enabled),
    replyToIncoming: rawReply.replyToIncoming !== false,
    proactiveHotReply: rawReply.proactiveHotReply !== false,
    whoFilter: rawReply.whoFilter === 'everyone' ? 'everyone' : 'mention_only',
    whitelistUins: cleanStringList(rawReply.whitelistUins, 30),
    dailyLimit: Number.isFinite(rLimit) ? Math.min(15, Math.max(0, Math.floor(rLimit))) : 3,
    maxTurnsPerThread: Number.isFinite(rTurns) ? Math.min(5, Math.max(1, Math.floor(rTurns))) : 2,
    attachMentionOnReply: Boolean(rawReply.attachMentionOnReply),
  }

  const rawStyle = next.styleLearn && typeof next.styleLearn === 'object' ? next.styleLearn : {}
  const clampInt = (v, min, max, fallback) => {
    const n = Number(v)
    return Number.isFinite(n) ? Math.min(max, Math.max(min, Math.floor(n))) : fallback
  }
  next.styleLearn = {
    enabled: rawStyle.enabled !== false,
    albumSampleCount: clampInt(rawStyle.albumSampleCount, 3, 30, 10),
    commentsPerAlbum: clampInt(rawStyle.commentsPerAlbum, 5, 25, 15),
    injectExamples: clampInt(rawStyle.injectExamples, 3, 20, 10),
    maxReplyChars: clampInt(rawStyle.maxReplyChars, 15, 120, 45),
    avoidAiCliches: rawStyle.avoidAiCliches !== false,
    saveImages: rawStyle.saveImages !== false,
    maxImages: clampInt(rawStyle.maxImages, 0, 120, 40),
  }

  const rawMention = cfg?.mention && typeof cfg.mention === 'object' ? cfg.mention : {}
  const mentionObj = next.mention && typeof next.mention === 'object' ? next.mention : { ...DEFAULTS.mention }
  const fallbackMode = normalizeRecommendMode(mentionObj.taste?.recommendMode)

  let targets = []
  const hasExplicitTargets = Array.isArray(rawMention.targets) || (Array.isArray(mentionObj.targets) && mentionObj.targets.length > 0 && !('targets' in rawMention === false && (rawMention.name !== undefined || rawMention.uid !== undefined)))
  if (Array.isArray(rawMention.targets)) {
    const seenIds = new Set()
    for (let i = 0; i < rawMention.targets.length && targets.length < 20; i++) {
      const cleaned = sanitizeTargetEntry(rawMention.targets[i], i, fallbackMode)
      if (!cleaned) continue
      let uniqueId = cleaned.id
      let suffix = 2
      while (seenIds.has(uniqueId)) {
        uniqueId = `${cleaned.id}_${suffix++}`
      }
      seenIds.add(uniqueId)
      targets.push({ ...cleaned, id: uniqueId })
    }
  } else if (hasExplicitTargets) {
    const seenIds = new Set()
    for (let i = 0; i < mentionObj.targets.length && targets.length < 20; i++) {
      const cleaned = sanitizeTargetEntry(mentionObj.targets[i], i, fallbackMode)
      if (!cleaned) continue
      if (seenIds.has(cleaned.id)) continue
      seenIds.add(cleaned.id)
      targets.push(cleaned)
    }
  } else {
    targets = buildLegacyTargets(mentionObj, fallbackMode)
  }

  let selectedIds
  if (Array.isArray(rawMention.selectedIds)) {
    const validIds = new Set(targets.map((t) => t.id))
    selectedIds = [...new Set(rawMention.selectedIds.map((s) => String(s ?? '').trim()).filter((id) => validIds.has(id)))]
  } else if (Array.isArray(mentionObj.selectedIds) && mentionObj.selectedIds.length > 0 && !(!Array.isArray(rawMention.targets) && (rawMention.name !== undefined || rawMention.uid !== undefined))) {
    const validIds = new Set(targets.map((t) => t.id))
    selectedIds = [...new Set(mentionObj.selectedIds.map((s) => String(s ?? '').trim()).filter((id) => validIds.has(id)))]
  } else {
    selectedIds = targets.map((t) => t.id)
  }

  const byId = new Map(targets.map((t) => [t.id, t]))
  const selectedTargets = selectedIds.map((id) => byId.get(id)).filter(Boolean)

  let derivedName = ''
  let derivedUid = ''
  let derivedTaste
  if (selectedTargets.length === 1) {
    derivedName = selectedTargets[0].name
    derivedUid = selectedTargets[0].uid
    derivedTaste = selectedTargets[0].taste
  } else if (selectedTargets.length >= 2) {
    derivedName = selectedTargets.map((t) => t.name).filter(Boolean).join('，')
    derivedUid = selectedTargets.map((t) => t.uid).filter(Boolean).join(',')
    const explicitMentionMode = RECOMMEND_MODES.includes(rawMention.taste?.recommendMode)
      ? rawMention.taste.recommendMode
      : null
    const targetMode = selectedTargets.find((t) => RECOMMEND_MODES.includes(t.taste?.recommendMode))?.taste?.recommendMode || null
    const shared = analyzeSharedTaste(selectedTargets, explicitMentionMode || targetMode || fallbackMode)
    derivedTaste = shared.effectiveTaste
  } else {
    derivedTaste = sanitizeTasteObject(rawMention.taste || mentionObj.taste || {}, fallbackMode)
  }

  next.mention = {
    enabled: Boolean(mentionObj.enabled),
    name: derivedName,
    uid: derivedUid,
    position: mentionObj.position === 'suffix' ? 'suffix' : 'prefix',
    targets,
    selectedIds,
    taste: derivedTaste,
  }

  const rawSched = next.schedule && typeof next.schedule === 'object' ? next.schedule : {}
  next.schedule = {
    enabled: Boolean(rawSched.enabled),
    timezone: String(rawSched.timezone ?? '').trim() || 'Asia/Shanghai',
    times: cleanTimeList(rawSched.times),
    days: cleanDayList(rawSched.days),
    mode: normalizeRecommendMode(rawSched.mode),
    action: rawSched.action === 'discover_and_diary' ? 'discover_and_diary' : 'discover_and_comment',
    useMentionTaste: rawSched.useMentionTaste !== false,
    customNote: String(rawSched.customNote ?? '').trim().slice(0, 400),
    sidecarId: String(rawSched.sidecarId ?? '').trim() || 'qqmusic-companion-schedule',
    lastTriggeredSlot: String(rawSched.lastTriggeredSlot ?? '').trim(),
    lastTriggeredAt: String(rawSched.lastTriggeredAt ?? '').trim(),
  }

  const rawTrig = next.trigger && typeof next.trigger === 'object' ? next.trigger : {}
  const targetMode = ['current', 'auto_new', 'workspace_new'].includes(rawTrig.targetMode) ? rawTrig.targetMode : 'auto_new'
  const model = ['flash', 'pro', 'flash_lite'].includes(rawTrig.model) ? rawTrig.model : 'flash'
  next.trigger = {
    targetMode,
    projectId: String(rawTrig.projectId ?? '').trim().slice(0, 128),
    workspaceUri: String(rawTrig.workspaceUri ?? '').trim().slice(0, 500),
    reuseConversation: rawTrig.reuseConversation !== false,
    model,
  }

  next.risk.minGapMs = Math.max(1000, Math.min(60_000, Math.floor(Number(next.risk.minGapMs) || 2000)))
  next.risk.writeGapSec = Math.max(60, Math.min(3600, Math.floor(Number(next.risk.writeGapSec) || 180)))
  next.risk.writeHourly = Math.max(1, Math.min(20, Math.floor(Number(next.risk.writeHourly) || 3)))
  next.risk.writeDaily = Math.max(1, Math.min(30, Math.floor(Number(next.risk.writeDaily) || 3)))
  // Comment posting is the only guarded write operation: raising comment.dailyLimit must also raise write budgets
  if (next.comment.dailyLimit > next.risk.writeDaily) {
    next.risk.writeDaily = Math.min(30, next.comment.dailyLimit)
  }
  if (next.comment.dailyLimit > next.risk.writeHourly) {
    next.risk.writeHourly = Math.min(20, next.comment.dailyLimit)
  }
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
  const prevTargets = Array.isArray(cur.mention?.targets) ? cur.mention.targets : []
  let target = cur
  for (let i = 0; i < parts.length - 1; i++) {
    const k = parts[i]
    if (!target[k] || typeof target[k] !== 'object' || Array.isArray(target[k])) target[k] = {}
    target = target[k]
  }
  target[parts[parts.length - 1]] = parseConfigValue(rawValue)

  // Keep legacy CLI `config set mention.name|uid|taste.*` intuitive alongside multi-target roster
  if (parts[0] === 'mention' && (parts[1] === 'name' || parts[1] === 'uid')) {
    const byUid = new Map(prevTargets.filter((t) => t.uid).map((t) => [t.uid, t]))
    const byName = new Map(prevTargets.filter((t) => t.name).map((t) => [t.name, t]))
    const rebuilt = buildLegacyTargets(cur.mention, cur.mention?.taste?.recommendMode || 'discover_new')
    const mergedTargets = rebuilt.map((t) => {
      const old = (t.uid && byUid.get(t.uid)) || byName.get(t.name)
      return old ? { ...t, id: old.id, taste: old.taste } : t
    })
    cur.mention.targets = mergedTargets
    cur.mention.selectedIds = mergedTargets.map((t) => t.id)
  } else if (parts[0] === 'comment' && parts[1] === 'dailyLimit') {
    const dl = Math.max(0, Math.min(20, Math.floor(Number(cur.comment?.dailyLimit) || 0)))
    cur.risk = { ...(cur.risk || {}), writeDaily: Math.max(1, dl), writeHourly: Math.max(1, dl) }
  } else if (parts[0] === 'mention' && parts[1] === 'taste' && parts.length >= 3) {
    const selected = getSelectedMentionTargets(cur.mention)
    for (const st of selected) {
      st.taste = { ...(st.taste || {}), [parts[2]]: cur.mention.taste[parts[2]] }
    }
  }

  const clean = sanitizeConfig(cur)
  writeConfig(clean, file)
  return clean
}

export function riskSettings(file = configPath) {
  return { ...sanitizeConfig(readConfig(file)).risk }
}

export function formatMentionTags(mention) {
  if (!mention || !mention.enabled) return []
  const selected = getSelectedMentionTargets(mention)
  if (selected.length > 0) {
    const seen = new Set()
    const tags = []
    for (const t of selected) {
      const clean = String(t.name ?? '').replace(/^@+/, '').trim()
      if (!clean || seen.has(clean)) continue
      seen.add(clean)
      tags.push(`@${clean}`)
    }
    return tags
  }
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
 * `@昵称` tokens in `content`. Uses exact per-target `uid` pairing when
 * `mention.targets` is populated, and falls back to positional split for legacy inputs.
 * Offsets `S` and `E` are 0-based inclusive Unicode code-point indices.
 */
export function buildAtList(content, mention) {
  if (!mention || !mention.enabled) return []
  const str = String(content ?? '')
  const out = []

  const selected = getSelectedMentionTargets(mention)
  if (selected.length > 0) {
    for (const t of selected) {
      const cleanName = String(t.name ?? '').replace(/^@+/, '').trim()
      const uid = String(t.uid ?? '').trim()
      if (!cleanName || !uid) continue
      const tag = `@${cleanName}`
      const idx = str.indexOf(tag)
      if (idx < 0) continue
      const start = [...str.slice(0, idx)].length
      const end = start + [...tag].length - 1
      out.push({ T: 0, S: start, E: end, ID: uid })
    }
    return out
  }

  const names = splitNameTokens(mention.name)
  const uids = splitUidTokens(mention.uid)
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
    recommendMode: normalizeRecommendMode(prev.recommendMode),
    cacheLimit,
    favAlbumTotal: Math.max(sample.length, Math.floor(Number(total) || 0)),
    favAlbumsSample: sample,
    syncedAt: new Date().toISOString(),
  }
}
