import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import { styleMemoryPath } from './paths.mjs'
import { getSelectedMentionTargets } from './config.mjs'

export const DEFAULT_ANTI_AI_RULES = [
  '禁用「从……到……再到……」式排比总结，不要写完整起承转合的乐评提纲',
  '禁用「层层递进」「浑然一体」「余波」「氛围感拉满」「情绪推高」「娓娓道来」「堪称神作」「不容错过」等 AI 常用套话',
  '少用冒号解释和破折号抒情，不要每句末尾都工整加句号，像平时在评论区随手留一句话',
  '每次只抓 1 个具体听感瞬间或直白情绪，说人话，可以带一点克制的口语或停顿',
  '长度尽量贴近真实评论区短评中位数，宁短勿长、宁留白勿说满',
]

const NOISE_PATTERNS = [
  /RYM\s*评分/i,
  /\bAllmusic\b/i,
  /\bPitchfork\b/i,
  /\bRolling\s*Stone\b/i,
  /曲序正确/,
  /(^|\n)\s*(时长|风格|年份|流派|厂牌|评分)\s*[：:]/,
  /https?:\/\//i,
  /加群|微信|WX|QQ群|互关|私信领|公众号|关注我/i,
]

const STOP_PHRASES = new Set([
  '真的', '觉得', '感觉', '一张', '这张', '这首', '那个', '这个', '就是', '不是',
  '没有', '还是', '可以', '非常', '特别', '一个', '一种', '什么', '怎么', '因为',
  '所以', '但是', '虽然', '如果', '已经', '现在', '时候', '喜欢', '好听', '专辑',
  '音乐', '我们', '你们', '他们', '自己', '知道', '听到', '听完', '还有', '这么',
  '那么', '突然', '一直', '每次', '开始', '最后', '里面', '有点', '一点', '一下',
  '比较', '完全', '其实', '确实', '应该', '可能', '大概', '甚至', '只是', '居然',
])

export function emptyStyleMemory() {
  return {
    version: 1,
    updatedAt: '',
    sourceSummary: { albumsScanned: 0, albumNames: [], rawSeen: 0, keptCount: 0, targetNames: [] },
    stats: {
      sampleCount: 0,
      medianLength: 0,
      p25Length: 0,
      p75Length: 0,
      shortRatio: 0,
      multilineRatio: 0,
      punctuationStyle: '',
      topPhrases: [],
    },
    customSummary: '',
    antiAiRules: [...DEFAULT_ANTI_AI_RULES],
    samples: [],
  }
}

export function readStyleMemory(file = styleMemoryPath) {
  try {
    const raw = JSON.parse(fs.readFileSync(file, 'utf8'))
    const base = emptyStyleMemory()
    return {
      ...base,
      ...(raw || {}),
      sourceSummary: { ...base.sourceSummary, ...(raw?.sourceSummary || {}) },
      stats: { ...base.stats, ...(raw?.stats || {}) },
      antiAiRules: Array.isArray(raw?.antiAiRules) && raw.antiAiRules.length
        ? raw.antiAiRules.map((s) => String(s).trim()).filter(Boolean)
        : [...DEFAULT_ANTI_AI_RULES],
      samples: Array.isArray(raw?.samples) ? raw.samples : [],
    }
  } catch (e) {
    if (e.code === 'ENOENT') return emptyStyleMemory()
    return emptyStyleMemory()
  }
}

export function writeStyleMemory(data, file = styleMemoryPath) {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  const tmp = `${file}.${process.pid}.${crypto.randomUUID()}.tmp`
  try {
    fs.writeFileSync(tmp, JSON.stringify(data, null, 2) + '\n', 'utf8')
    fs.renameSync(tmp, file)
  } finally {
    fs.rmSync(tmp, { force: true })
  }
}

export function clearStyleMemory(file = styleMemoryPath) {
  const empty = emptyStyleMemory()
  writeStyleMemory(empty, file)
  return empty
}

export function isQualityHumanComment(text) {
  const clean = String(text ?? '').replace(/\r\n/g, '\n').trim()
  const codeLen = [...clean].length
  if (codeLen < 4 || codeLen > 140) return false
  if (NOISE_PATTERNS.some((re) => re.test(clean))) return false
  // Require at least 2 CJK chars or 4 ASCII letters/digits (filter pure punctuation/emoji)
  const cjkCount = (clean.match(/[\u4e00-\u9fff]/g) || []).length
  const alphaCount = (clean.match(/[a-zA-Z0-9]/g) || []).length
  if (cjkCount < 2 && alphaCount < 4) return false
  return true
}

function percentile(sortedNums, p) {
  if (!sortedNums.length) return 0
  const idx = Math.min(sortedNums.length - 1, Math.max(0, Math.floor((sortedNums.length - 1) * p)))
  return sortedNums[idx]
}

export function analyzeCommentCorpus(samples = []) {
  const list = Array.isArray(samples) ? samples.filter((s) => s?.text) : []
  if (!list.length) {
    return emptyStyleMemory().stats
  }
  const lengths = list.map((s) => [...String(s.text).trim()].length).sort((a, b) => a - b)
  const shortCount = lengths.filter((n) => n <= 40).length
  const multilineCount = list.filter((s) => String(s.text).includes('\n')).length
  const colonCount = list.filter((s) => /[：:]/.test(String(s.text))).length
  const dashCount = list.filter((s) => /——|--/.test(String(s.text))).length
  const periodEndCount = list.filter((s) => /[。.!！]$/.test(String(s.text).trim())).length

  const styleHints = []
  if (periodEndCount / list.length < 0.35) styleHints.push('多数评论结尾不打句号')
  else styleHints.push('句尾常自然收句')
  if (colonCount / list.length < 0.1) styleHints.push('极少用冒号总起')
  if (dashCount / list.length < 0.08) styleHints.push('极少用破折号抒情')

  const phraseCounts = new Map()
  for (const s of list) {
    const runs = String(s.text).match(/[\u4e00-\u9fff]{2,}/g) || []
    const seenInOne = new Set()
    for (const run of runs) {
      for (const n of [2, 3]) {
        for (let i = 0; i <= run.length - n; i++) {
          const gram = run.slice(i, i + n)
          if (STOP_PHRASES.has(gram) || seenInOne.has(gram)) continue
          seenInOne.add(gram)
          phraseCounts.set(gram, (phraseCounts.get(gram) || 0) + 1)
        }
      }
    }
  }
  const topPhrases = [...phraseCounts.entries()]
    .filter(([, cnt]) => cnt >= 2)
    .sort((a, b) => b[1] - a[1] || b[0].length - a[0].length)
    .slice(0, 12)
    .map(([phrase]) => phrase)

  return {
    sampleCount: list.length,
    medianLength: percentile(lengths, 0.5),
    p25Length: percentile(lengths, 0.25),
    p75Length: percentile(lengths, 0.75),
    shortRatio: Number((shortCount / list.length).toFixed(2)),
    multilineRatio: Number((multilineCount / list.length).toFixed(2)),
    punctuationStyle: styleHints.join('、'),
    topPhrases,
  }
}

export function pickDiverseExamples(samples = [], count = 10) {
  const limit = Math.max(0, Math.floor(Number(count) || 10))
  if (!limit || !samples.length) return []
  const sorted = [...samples].sort((a, b) => (Number(b.praiseNum) || 0) - (Number(a.praiseNum) || 0))
  const shortBucket = sorted.filter((s) => [...String(s.text)].length <= 24)
  const midBucket = sorted.filter((s) => {
    const len = [...String(s.text)].length
    return len > 24 && len <= 60
  })
  const replyBucket = sorted.filter((s) => s.kind === 'reply')

  const picked = []
  const seen = new Set()
  const take = (arr) => {
    for (const item of arr) {
      if (picked.length >= limit) break
      const key = String(item.text).trim()
      if (!key || seen.has(key)) continue
      seen.add(key)
      picked.push(item)
      return true
    }
    return false
  }

  let progressed = true
  while (picked.length < limit && progressed) {
    progressed = false
    if (take(shortBucket)) progressed = true
    if (picked.length < limit && take(midBucket)) progressed = true
    if (picked.length < limit && take(replyBucket)) progressed = true
    if (!progressed && take(sorted)) progressed = true
  }
  return picked
}

export function buildStyleMemoryClause(memory = null, styleLearnConfig = {}) {
  if (!styleLearnConfig || styleLearnConfig.enabled === false) return ''
  const mem = memory || emptyStyleMemory()
  const maxChars = Math.max(15, Math.min(120, Math.floor(Number(styleLearnConfig.maxReplyChars) || 45)))
  const injectExamples = Math.max(3, Math.min(20, Math.floor(Number(styleLearnConfig.injectExamples) || 10)))
  const avoidCliches = styleLearnConfig.avoidAiCliches !== false

  const bits = []
  bits.push(`【真人语感记忆（写评论与回复必须遵守）】字数控制在约 ${Math.min(maxChars, mem.stats?.p75Length || maxChars)} 字以内（参考上限 ${maxChars} 字）`)
  if (mem.stats?.sampleCount > 0) {
    bits.push(
      `目标评论区真实统计（${mem.stats.sampleCount} 条语料）：中位长度 ${mem.stats.medianLength} 字，${Math.round(mem.stats.shortRatio * 100)}% 在 40 字内，${mem.stats.punctuationStyle || '口语短句为主'}${mem.stats.topPhrases?.length ? `，常见口语词：${mem.stats.topPhrases.slice(0, 8).join('/')}` : ''}`,
    )
  }
  if (mem.customSummary) {
    bits.push(`风格提炼：${String(mem.customSummary).trim().slice(0, 500)}`)
  }
  if (avoidCliches && mem.antiAiRules?.length) {
    bits.push(`去 AI 味铁律：${mem.antiAiRules.slice(0, 5).join('；')}`)
  }
  const examples = pickDiverseExamples(mem.samples || [], injectExamples)
  if (examples.length) {
    const quoted = examples
      .map((s) => `「${String(s.text).replace(/\s+/g, ' ').trim().slice(0, 80)}」`)
      .join(' ')
    bits.push(`社区真实语感例句（只学松弛语气、停顿与克制感，绝不照抄原句）：${quoted}`)
  }
  return bits.join('。') + '。'
}

function selectSpreadAlbums(albums = [], count = 10) {
  const valid = []
  const seenId = new Set()
  for (const a of albums) {
    const id = Math.floor(Number(a?.id) || 0)
    if (id <= 0 || seenId.has(id)) continue
    seenId.add(id)
    valid.push({ id, mid: String(a.mid || ''), name: String(a.name || ''), singer: String(a.singer || '') })
  }
  if (valid.length <= count) return valid

  // Spread across distinct singers first
  const chosen = []
  const usedSinger = new Set()
  const rest = []
  for (const a of valid) {
    const key = a.singer.trim().toLowerCase()
    if (key && !usedSinger.has(key)) {
      usedSinger.add(key)
      chosen.push(a)
      if (chosen.length >= count) return chosen
    } else {
      rest.push(a)
    }
  }
  for (const a of rest) {
    if (chosen.length >= count) break
    chosen.push(a)
  }
  return chosen
}

export async function learnStyleFromMentionAlbums({
  config = {},
  accountKey = 'anonymous',
  runBridge,
  trafficGuard,
  albumCount,
  commentsPerAlbum,
  reset = false,
  file = styleMemoryPath,
}) {
  const styleCfg = config.styleLearn || {}
  const maxAlbums = Math.max(1, Math.min(30, Math.floor(Number(albumCount ?? styleCfg.albumSampleCount) || 10)))
  const perAlbum = Math.max(5, Math.min(25, Math.floor(Number(commentsPerAlbum ?? styleCfg.commentsPerAlbum) || 15)))

  const selectedTargets = getSelectedMentionTargets(config.mention)
  const rawPool = []
  const targetNames = []
  if (selectedTargets.length) {
    for (const t of selectedTargets) {
      if (t.name) targetNames.push(t.name)
      for (const a of t.taste?.favAlbumsSample || []) rawPool.push(a)
    }
  } else if (Array.isArray(config.mention?.taste?.favAlbumsSample)) {
    rawPool.push(...config.mention.taste.favAlbumsSample)
    if (config.mention?.name) targetNames.push(String(config.mention.name).replace(/^@+/, '').trim())
  }

  const chosen = selectSpreadAlbums(rawPool, maxAlbums)
  if (!chosen.length) {
    return {
      ok: false,
      error: '请先在「记住 @ 指定人喜好」中同步至少 1 位好友的收藏专辑。',
    }
  }

  const existing = reset ? emptyStyleMemory() : readStyleMemory(file)
  const sampleMap = new Map()
  for (const s of existing.samples || []) {
    const key = String(s?.text || '').replace(/\s+/g, ' ').trim()
    if (key) sampleMap.set(key, s)
  }

  let rawSeen = 0
  let keptNew = 0
  const albumNames = []
  const errors = []

  for (const album of chosen) {
    try {
      const res = await trafficGuard.runGuarded({
        kind: 'read',
        accountKey,
        fn: () => runBridge('comments', ['--biz-type', 'album', '--biz-id', String(album.id), '--kind', 'hot', '--num', String(perAlbum)]),
      })
      if (!res?.ok) {
        errors.push({ album: album.name || String(album.id), error: res?.error || '读取评论失败' })
        continue
      }
      albumNames.push(album.name || String(album.id))
      for (const cm of Array.isArray(res.comments) ? res.comments : []) {
        rawSeen++
        const mainText = String(cm?.content || '').trim()
        if (isQualityHumanComment(mainText)) {
          const norm = mainText.replace(/\s+/g, ' ').trim()
          if (!sampleMap.has(norm)) {
            sampleMap.set(norm, {
              text: mainText,
              kind: 'comment',
              albumId: album.id,
              albumName: album.name,
              singer: album.singer,
              praiseNum: Number(cm?.praiseNum || 0),
            })
            keptNew++
          }
        }
        for (const sc of Array.isArray(cm?.subComments) ? cm.subComments : []) {
          rawSeen++
          const subText = String(sc?.content || '').trim()
          if (isQualityHumanComment(subText)) {
            const norm = subText.replace(/\s+/g, ' ').trim()
            if (!sampleMap.has(norm)) {
              sampleMap.set(norm, {
                text: subText,
                kind: 'reply',
                albumId: album.id,
                albumName: album.name,
                singer: album.singer,
                praiseNum: Number(sc?.praiseNum || 0),
              })
              keptNew++
            }
          }
        }
      }
    } catch (err) {
      errors.push({ album: album.name || String(album.id), error: String(err?.message || err) })
      // Stop immediately on manual lock or rate limit
      if (String(err?.code || '').includes('LOCK') || String(err?.code || '').includes('RATE')) {
        break
      }
    }
  }

  if (!albumNames.length && errors.length) {
    return {
      ok: false,
      error: `抽样学习失败：${errors[0].error}`,
      errors,
    }
  }

  // Keep up to 250 high-signal diverse samples (top praised + replies)
  const allSamples = [...sampleMap.values()]
    .sort((a, b) => (Number(b.praiseNum) || 0) - (Number(a.praiseNum) || 0))
    .slice(0, 250)
  const stats = analyzeCommentCorpus(allSamples)

  const prevNames = reset ? [] : (existing.sourceSummary?.albumNames || [])
  const mergedAlbumNames = [...new Set([...prevNames, ...albumNames])].slice(-60)

  const memory = {
    version: 1,
    updatedAt: new Date().toISOString(),
    sourceSummary: {
      albumsScanned: mergedAlbumNames.length,
      albumNames: mergedAlbumNames,
      rawSeen: (reset ? 0 : (existing.sourceSummary?.rawSeen || 0)) + rawSeen,
      keptCount: allSamples.length,
      targetNames: [...new Set(targetNames)],
    },
    stats,
    customSummary: existing.customSummary || '',
    antiAiRules: existing.antiAiRules?.length ? existing.antiAiRules : [...DEFAULT_ANTI_AI_RULES],
    samples: allSamples,
  }

  writeStyleMemory(memory, file)
  return {
    ok: true,
    albumsThisRun: albumNames.length,
    rawSeen,
    keptNew,
    sampleCount: allSamples.length,
    stats,
    errors,
    memory,
  }
}
