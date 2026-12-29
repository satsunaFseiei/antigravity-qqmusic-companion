import { computeMentionSummary } from './config.mjs'

export const DIGGER_DEFAULTS = {
  minComments: 3,
  maxComments: 800,
  minTracks: 4,
  deepPage: 2,
  candidateLimit: 6,
}

export const FALLBACK_NICHE_SEEDS = [
  '后摇',
  '独立民谣',
  '氛围音乐',
  'Post-Rock',
  'Shoegaze',
  'Dream Pop',
  'Math Rock',
  'Slowcore',
  'Midwest Emo',
]

const JUNK_ARTIST_RE = /^(various artists|群星|华语群星|欧美群星|网络歌手)$/i
const JUNK_TITLE_RE = /(dj版?|广场舞|串烧|热歌合集|网络热歌|车载(?:音乐|低音炮)?|翻唱合集|抖音(?:最火|热歌)?|伴奏版?|ktv|铃声|助眠白噪音|精选拼盘|remix\s*合集)/i

function albumIdentityTokens(alb) {
  const tokens = []
  const id = Math.floor(Number(alb?.id) || 0)
  if (id > 0) tokens.push(`id:${id}`)
  const mid = String(alb?.mid ?? '').trim().toLowerCase()
  if (mid) tokens.push(`mid:${mid}`)
  const name = String(alb?.name ?? '').trim().toLowerCase()
  if (name) tokens.push(`name:${name}`)
  return tokens
}

export function isJunkAlbumTitle(alb = {}) {
  const singer = String(alb.singer ?? '').trim()
  if (singer && JUNK_ARTIST_RE.test(singer)) return true
  const hay = [alb.name, alb.subtitle, alb.desc, alb.description].filter(Boolean).join(' ')
  if (JUNK_TITLE_RE.test(hay)) return true
  return false
}

export function buildDiggerSeeds(config = {}, mentionSummary = null, overrides = {}) {
  const summary = mentionSummary || computeMentionSummary(config.mention || {})
  const prefs = config.preferences || {}
  const styleSeeds = []
  const artistSeeds = []
  const seenStyle = new Set()
  const seenArtist = new Set()

  const addStyle = (v) => {
    const clean = String(v ?? '').trim()
    if (!clean) return
    const k = clean.toLowerCase()
    if (seenStyle.has(k)) return
    seenStyle.add(k)
    styleSeeds.push(clean)
  }
  const addArtist = (v) => {
    const clean = String(v ?? '').trim()
    if (!clean || JUNK_ARTIST_RE.test(clean)) return
    const k = clean.toLowerCase()
    if (seenArtist.has(k)) return
    seenArtist.add(k)
    artistSeeds.push(clean)
  }

  for (const s of String(overrides.keyword || overrides.seeds || '').split(/[,，、]+/)) addStyle(s)
  for (const a of String(overrides.artists || '').split(/[,，、]+/)) addArtist(a)

  if (summary.shared) {
    for (const x of summary.shared.commonLikes || []) addStyle(x.tag)
    for (const x of summary.shared.unionLikes || []) addStyle(x)
    for (const x of summary.shared.commonArtists || []) addArtist(x.name)
  } else if (summary.selectedTargets?.length === 1) {
    const t = summary.selectedTargets[0]
    for (const s of t.like || []) addStyle(s)
    for (const a of t.artists || []) addArtist(a)
  }

  for (const s of prefs.like || []) addStyle(s)
  for (const a of prefs.artists || []) addArtist(a)

  if (styleSeeds.length === 0) {
    for (const fb of FALLBACK_NICHE_SEEDS.slice(0, 3)) addStyle(fb)
  }

  const excludeIds = []
  const seenExcludeIds = new Set()
  const excludeTokens = new Set()
  const addExcludeAlbum = (alb) => {
    const id = Math.floor(Number(alb?.id) || 0)
    if (id > 0 && !seenExcludeIds.has(id)) {
      seenExcludeIds.add(id)
      excludeIds.push(id)
    }
    for (const tok of albumIdentityTokens(alb)) excludeTokens.add(tok)
  }

  for (const t of config.mention?.targets || []) {
    for (const alb of t?.taste?.favAlbumsSample || []) addExcludeAlbum(alb)
  }
  for (const alb of config.mention?.taste?.favAlbumsSample || []) addExcludeAlbum(alb)

  const diaryText = String(overrides.diaryText || '')
  for (const m of diaryText.matchAll(/《([^》\n]{1,80})》/g)) {
    excludeTokens.add(`name:${m[1].trim().toLowerCase()}`)
  }
  for (const m of diaryText.matchAll(/album\/([A-Za-z0-9]+)/g)) {
    excludeTokens.add(`mid:${m[1].trim().toLowerCase()}`)
  }

  const dislikes = [
    ...(prefs.dislike || []),
    ...(summary.shared?.sharedDislike || config.mention?.taste?.dislike || []),
  ].filter(Boolean)

  return {
    styleSeeds: styleSeeds.slice(0, 6),
    artistSeeds: artistSeeds.slice(0, 4),
    excludeIds: excludeIds.slice(0, 500),
    excludeTokens,
    dislikes: [...new Set(dislikes)],
  }
}

export function scoreDiggerAlbum(album = {}, seedContext = {}, opts = {}) {
  const minComments = Number.isFinite(Number(opts.minComments)) ? Math.max(0, Number(opts.minComments)) : DIGGER_DEFAULTS.minComments
  const maxComments = Number.isFinite(Number(opts.maxComments)) ? Math.max(10, Number(opts.maxComments)) : DIGGER_DEFAULTS.maxComments
  const minTracks = Number.isFinite(Number(opts.minTracks)) ? Math.max(1, Number(opts.minTracks)) : DIGGER_DEFAULTS.minTracks

  const excludeTokens = seedContext.excludeTokens instanceof Set ? seedContext.excludeTokens : new Set()
  for (const tok of albumIdentityTokens(album)) {
    if (excludeTokens.has(tok)) {
      return { passed: false, filterReason: 'excluded_existing', score: 0, tier: '排除', reasons: ['已在收藏或历史推荐中'] }
    }
  }

  if (isJunkAlbumTitle(album)) {
    return { passed: false, filterReason: 'junk_compilation', score: 0, tier: '排除', reasons: ['翻唱拼盘/DJ/群星杂锦'] }
  }

  const hay = [album.name, album.subtitle, album.singer, album.genre, album.desc, album.description, album.company]
    .filter(Boolean)
    .join(' ')
    .toLowerCase()

  for (const bad of seedContext.dislikes || []) {
    const b = String(bad).trim().toLowerCase()
    if (b && hay.includes(b)) {
      return { passed: false, filterReason: 'dislike_match', score: 0, tier: '排除', reasons: [`命中避雷关键词：${bad}`] }
    }
  }

  const totalSongs = Math.floor(Number(album.totalSongs ?? album.total_num) || 0)
  if (totalSongs > 0 && totalSongs < minTracks) {
    return { passed: false, filterReason: 'too_few_tracks', score: 0, tier: '排除', reasons: [`曲目数仅 ${totalSongs} 首（低于 ${minTracks} 首正规专辑/EP 门槛）`] }
  }

  const commentCount = album.commentCount !== undefined && album.commentCount !== null
    ? Math.floor(Number(album.commentCount))
    : null

  if (commentCount !== null) {
    if (commentCount > maxComments) {
      return { passed: false, filterReason: 'too_mainstream', score: 0, tier: '排除', reasons: [`评论数 ${commentCount} 过高（超过 ${maxComments} 上限，属大众热门）`] }
    }
    if (commentCount < minComments) {
      return { passed: false, filterReason: 'too_few_comments', score: 0, tier: '排除', reasons: [`评论数仅 ${commentCount}（低于 ${minComments} 最小质感校验线）`] }
    }
  }

  let score = 0
  const reasons = []

  // Niche sweet spot
  if (commentCount !== null) {
    if (commentCount >= 15 && commentCount <= 300) {
      score += 36
      reasons.push(`真·冷门宝藏区间（${commentCount} 条评论）`)
    } else if (commentCount > 300 && commentCount <= 600) {
      score += 25
      reasons.push(`小众口碑区间（${commentCount} 条评论）`)
    } else if (commentCount < 15) {
      score += 18
      reasons.push(`极深矿脉（${commentCount} 条评论）`)
    } else {
      score += 12
      reasons.push(`偏小众区间（${commentCount} 条评论）`)
    }
  }

  // Album depth & completeness
  if (totalSongs >= 8) {
    score += 22
    reasons.push(`完整全长专辑（${totalSongs} 首）`)
  } else if (totalSongs >= 4) {
    score += 14
    reasons.push(`凝练 EP/专辑（${totalSongs} 首）`)
  }

  const descLen = String(album.desc || album.description || '').trim().length
  if (descLen >= 25) {
    score += 12
    reasons.push('含完整专辑简介企划')
  }
  if (album.company || album.genre) {
    score += 8
    reasons.push([album.genre, album.company].filter(Boolean).join(' · '))
  }

  if (album.source === 'similar_artist') {
    score += 12
    reasons.push('相似独立音乐人深挖')
  } else if (album.source === 'curated_songlist') {
    score += 14
    reasons.push(album.seedRef ? `小众歌单掘金（${album.seedRef}）` : '乐迷私藏歌单掘金')
  } else if (album.source === 'deep_page') {
    score += 10
    reasons.push('深层分页矿脉')
  }

  const hotComments = Array.isArray(album.hotCommentsSample) ? album.hotCommentsSample : []
  const maxPraise = Number(album.hotCommentMaxPraise || 0)
  const thoughtfulCount = hotComments.filter((c) => String(c?.content || '').trim().length >= 18).length
  if (maxPraise >= 5 || thoughtfulCount >= 2) {
    score += 10
    reasons.push('乐评区有真实长评/赞赏共鸣')
  }

  // Taste / style affinity
  let tasteHits = 0
  for (const s of seedContext.styleSeeds || []) {
    const clean = String(s).trim().toLowerCase()
    if (clean && hay.includes(clean)) {
      tasteHits++
      if (tasteHits <= 2) score += 8
    }
  }
  if (tasteHits > 0) reasons.push('贴合目标风格偏好')

  const tier = score >= 70 ? '真·宝藏专辑' : score >= 50 ? '高质小众' : '小众候选'
  return { passed: true, filterReason: null, score, tier, reasons }
}

export function rankDiggerCandidates(candidates = [], config = {}, mentionSummary = null, opts = {}) {
  const seedContext = buildDiggerSeeds(config, mentionSummary, opts)
  const seen = new Set()
  const stats = {
    inputCount: candidates.length,
    tooMainstream: 0,
    tooFewComments: 0,
    tooFewTracks: 0,
    excludedExisting: 0,
    junkOrDislike: 0,
    kept: 0,
  }
  const picks = []

  for (const raw of candidates) {
    const key = raw.mid ? `mid:${String(raw.mid).toLowerCase()}` : (raw.id ? `id:${raw.id}` : `name:${String(raw.name || '').toLowerCase()}`)
    if (seen.has(key)) continue
    seen.add(key)

    const evalRes = scoreDiggerAlbum(raw, seedContext, opts)
    if (!evalRes.passed) {
      if (evalRes.filterReason === 'too_mainstream') stats.tooMainstream++
      else if (evalRes.filterReason === 'too_few_comments') stats.tooFewComments++
      else if (evalRes.filterReason === 'too_few_tracks') stats.tooFewTracks++
      else if (evalRes.filterReason === 'excluded_existing') stats.excludedExisting++
      else stats.junkOrDislike++
      continue
    }

    stats.kept++
    picks.push({
      ...raw,
      kind: 'album',
      diggerScore: evalRes.score,
      diggerTier: evalRes.tier,
      diggerReasons: evalRes.reasons,
    })
  }

  picks.sort((a, b) => (b.diggerScore - a.diggerScore) || ((a.commentCount ?? 9999) - (b.commentCount ?? 9999)))

  return {
    ok: true,
    mode: 'digger',
    seedsUsed: {
      styleSeeds: seedContext.styleSeeds,
      artistSeeds: seedContext.artistSeeds,
    },
    stats,
    picks,
  }
}
