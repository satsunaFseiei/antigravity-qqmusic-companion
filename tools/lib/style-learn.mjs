import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import { styleImagesDir, styleMemoryPath } from './paths.mjs'
import { getSelectedMentionTargets } from './config.mjs'

const ALLOWED_IMAGE_HOSTS = ['music-file.y.qq.com', 'y.qq.com', 'y.gtimg.cn']
const MAX_IMAGE_BYTES = 5 * 1024 * 1024
const MAX_PREVIEW_BYTES = 350_000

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
    images: [],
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
      images: Array.isArray(raw?.images) ? raw.images : [],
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

export function clearStyleMemory(file = styleMemoryPath, imagesDir = styleImagesDir) {
  const prev = readStyleMemory(file)
  for (const img of prev.images || []) {
    const fp = safeStyleImagePath(img?.fileName || '', imagesDir)
    if (fp) {
      try { fs.rmSync(fp, { force: true }) } catch {}
    }
  }
  const empty = emptyStyleMemory()
  writeStyleMemory(empty, file)
  return empty
}

export function isAllowedCommentImageUrl(rawUrl) {
  try {
    const u = new URL(String(rawUrl || '').trim())
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return false
    const host = u.hostname.toLowerCase()
    return ALLOWED_IMAGE_HOSTS.some((h) => host === h || host.endsWith(`.${h}`))
  } catch {
    return false
  }
}

export function detectImageMeta(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 10) return null
  // PNG
  if (buf.length >= 24 && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) {
    const width = buf.readUInt32BE(16)
    const height = buf.readUInt32BE(20)
    return { mime: 'image/png', ext: 'png', width, height, picSize: width > 0 && height > 0 ? `${width}x${height}` : '' }
  }
  // GIF
  if (buf.length >= 10 && buf.slice(0, 6).toString('ascii').match(/^GIF8[79]a$/)) {
    const width = buf.readUInt16LE(6)
    const height = buf.readUInt16LE(8)
    return { mime: 'image/gif', ext: 'gif', width, height, picSize: width > 0 && height > 0 ? `${width}x${height}` : '' }
  }
  // JPEG
  if (buf.length >= 4 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    let i = 2
    let width = 0
    let height = 0
    while (i + 9 < buf.length) {
      if (buf[i] !== 0xff) { i++; continue }
      const marker = buf[i + 1]
      if (marker === 0xd8 || marker === 0xd9 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
        i += 2
        continue
      }
      if (i + 4 > buf.length) break
      const segLen = buf.readUInt16BE(i + 2)
      if ([0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf].includes(marker)) {
        if (i + 9 <= buf.length) {
          height = buf.readUInt16BE(i + 5)
          width = buf.readUInt16BE(i + 7)
        }
        break
      }
      if (segLen < 2) break
      i += 2 + segLen
    }
    return { mime: 'image/jpeg', ext: 'jpg', width, height, picSize: width > 0 && height > 0 ? `${width}x${height}` : '' }
  }
  // WebP
  if (buf.length >= 30 && buf.slice(0, 4).toString('ascii') === 'RIFF' && buf.slice(8, 12).toString('ascii') === 'WEBP') {
    const chunk = buf.slice(12, 16).toString('ascii')
    let width = 0
    let height = 0
    if (chunk === 'VP8X' && buf.length >= 30) {
      width = 1 + buf.readUIntLE(24, 3)
      height = 1 + buf.readUIntLE(27, 3)
    } else if (chunk === 'VP8L' && buf.length >= 25) {
      const b0 = buf[21], b1 = buf[22], b2 = buf[23], b3 = buf[24]
      width = 1 + (((b1 & 0x3f) << 8) | b0)
      height = 1 + (((b3 & 0x0f) << 10) | (b2 << 2) | ((b1 & 0xc0) >> 6))
    } else if (chunk === 'VP8 ' && buf.length >= 30 && buf[23] === 0x9d && buf[24] === 0x01 && buf[25] === 0x2a) {
      width = buf.readUInt16LE(26) & 0x3fff
      height = buf.readUInt16LE(28) & 0x3fff
    }
    return { mime: 'image/webp', ext: 'webp', width, height, picSize: width > 0 && height > 0 ? `${width}x${height}` : '' }
  }
  return null
}

export function safeStyleImagePath(fileName, imagesDir = styleImagesDir) {
  const base = path.basename(String(fileName || '').trim())
  if (!base || base === '.' || base === '..' || !/^[a-zA-Z0-9._-]+$/.test(base)) return ''
  const resolvedDir = path.resolve(imagesDir)
  const resolved = path.resolve(resolvedDir, base)
  if (!resolved.startsWith(resolvedDir + path.sep)) return ''
  return resolved
}

function writeImageBytesAtomic(destPath, buf) {
  fs.mkdirSync(path.dirname(destPath), { recursive: true })
  const tmp = `${destPath}.${process.pid}.${crypto.randomUUID()}.tmp`
  try {
    fs.writeFileSync(tmp, buf)
    fs.renameSync(tmp, destPath)
  } finally {
    fs.rmSync(tmp, { force: true })
  }
}

export async function downloadAndSaveCommentImage({
  url,
  picSize = '',
  commentText = '',
  kind = 'comment',
  album = null,
  praiseNum = 0,
  imagesDir = styleImagesDir,
  fetchImpl = globalThis.fetch,
  maxBytes = MAX_IMAGE_BYTES,
}) {
  const cleanUrl = String(url || '').trim()
  if (!isAllowedCommentImageUrl(cleanUrl)) {
    return { ok: false, error: '不支持的图片来源域名' }
  }
  const normalizedUrl = cleanUrl.startsWith('http://') ? `https://${cleanUrl.slice(7)}` : cleanUrl
  const resp = await fetchImpl(normalizedUrl, { signal: AbortSignal.timeout(12_000) })
  if (!resp.ok) {
    return { ok: false, error: `下载图片失败（HTTP ${resp.status}）` }
  }
  const arrBuf = await resp.arrayBuffer()
  const buf = Buffer.from(arrBuf)
  if (!buf.length || buf.length > maxBytes) {
    return { ok: false, error: buf.length ? '图片超过 5 MB 上限' : '图片为空' }
  }
  const meta = detectImageMeta(buf)
  if (!meta) {
    return { ok: false, error: '无法识别图片格式（仅支持 PNG/JPG/GIF/WebP）' }
  }
  const sha1 = crypto.createHash('sha1').update(buf).digest('hex')
  const fileName = `${sha1}.${meta.ext}`
  const destPath = safeStyleImagePath(fileName, imagesDir)
  if (!destPath) return { ok: false, error: '目标文件名不合法' }
  if (!fs.existsSync(destPath)) {
    writeImageBytesAtomic(destPath, buf)
  }
  const finalPicSize = meta.picSize || String(picSize || '').trim()
  let width = meta.width
  let height = meta.height
  if ((!width || !height) && /^\d+x\d+$/i.test(finalPicSize)) {
    const [w, h] = finalPicSize.toLowerCase().split('x').map(Number)
    width = w || 0
    height = h || 0
  }
  return {
    ok: true,
    entry: {
      id: `img_${sha1.slice(0, 10)}`,
      fileName,
      file: destPath,
      ext: meta.ext,
      mime: meta.mime,
      width,
      height,
      picSize: finalPicSize,
      sizeBytes: buf.length,
      sha1,
      source: 'comment',
      sourceUrl: normalizedUrl,
      uploadedUrl: normalizedUrl.startsWith('https://music-file.y.qq.com/comment/') ? normalizedUrl : '',
      commentText: String(commentText || '').replace(/\s+/g, ' ').trim().slice(0, 120),
      kind: kind === 'reply' ? 'reply' : 'comment',
      albumId: album?.id || 0,
      albumName: String(album?.name || ''),
      singer: String(album?.singer || ''),
      praiseNum: Number(praiseNum || 0),
      createdAt: new Date().toISOString(),
    },
  }
}

export function addLocalStyleImage({
  filePath,
  caption = '',
  memoryFile = styleMemoryPath,
  imagesDir = styleImagesDir,
}) {
  const src = path.resolve(String(filePath || '').trim())
  if (!src || !fs.existsSync(src) || !fs.statSync(src).isFile()) {
    return { ok: false, error: `本地图片不存在：${filePath}` }
  }
  const buf = fs.readFileSync(src)
  if (!buf.length || buf.length > MAX_IMAGE_BYTES) {
    return { ok: false, error: buf.length ? '图片大小超过 5 MB 上限' : '图片为空' }
  }
  const meta = detectImageMeta(buf)
  if (!meta) {
    return { ok: false, error: '不支持的图片格式（仅支持 PNG/JPG/GIF/WebP）' }
  }
  const sha1 = crypto.createHash('sha1').update(buf).digest('hex')
  const fileName = `${sha1}.${meta.ext}`
  const destPath = safeStyleImagePath(fileName, imagesDir)
  if (!fs.existsSync(destPath)) {
    writeImageBytesAtomic(destPath, buf)
  }
  const mem = readStyleMemory(memoryFile)
  const existingIdx = mem.images.findIndex((x) => x.sha1 === sha1)
  const entry = {
    id: `img_${sha1.slice(0, 10)}`,
    fileName,
    file: destPath,
    ext: meta.ext,
    mime: meta.mime,
    width: meta.width,
    height: meta.height,
    picSize: meta.picSize,
    sizeBytes: buf.length,
    sha1,
    source: 'local',
    sourceUrl: '',
    uploadedUrl: existingIdx >= 0 ? (mem.images[existingIdx].uploadedUrl || '') : '',
    commentText: String(caption || path.basename(src)).trim().slice(0, 120),
    kind: 'comment',
    albumId: 0,
    albumName: '',
    singer: '',
    praiseNum: 0,
    createdAt: new Date().toISOString(),
  }
  if (existingIdx >= 0) {
    mem.images[existingIdx] = { ...mem.images[existingIdx], ...entry, commentText: caption ? entry.commentText : mem.images[existingIdx].commentText }
  } else {
    mem.images.unshift(entry)
  }
  mem.updatedAt = new Date().toISOString()
  writeStyleMemory(mem, memoryFile)
  return { ok: true, entry: existingIdx >= 0 ? mem.images[existingIdx] : entry, memory: mem }
}

export function removeStyleImage({
  id,
  memoryFile = styleMemoryPath,
  imagesDir = styleImagesDir,
}) {
  const key = String(id || '').trim()
  if (!key) return { ok: false, error: '缺少图片 id' }
  const mem = readStyleMemory(memoryFile)
  const target = mem.images.find((x) => x.id === key || x.sha1?.startsWith(key))
  if (!target) return { ok: false, error: `未找到图片：${key}` }
  mem.images = mem.images.filter((x) => x.id !== target.id)
  const stillUsed = mem.images.some((x) => x.fileName === target.fileName)
  if (!stillUsed) {
    const fp = safeStyleImagePath(target.fileName, imagesDir)
    if (fp) {
      try { fs.rmSync(fp, { force: true }) } catch {}
    }
  }
  mem.updatedAt = new Date().toISOString()
  writeStyleMemory(mem, memoryFile)
  return { ok: true, removed: target, memory: mem }
}

export function resolveStyleImageRef(ref, memoryFile = styleMemoryPath, imagesDir = styleImagesDir) {
  const raw = String(ref || '').trim()
  if (!raw) return null
  const mem = readStyleMemory(memoryFile)
  const hit = mem.images.find((x) => x.id === raw || x.fileName === raw || (raw.length >= 6 && x.sha1?.startsWith(raw)))
  if (hit) {
    const fp = safeStyleImagePath(hit.fileName, imagesDir) || hit.file
    return { ...hit, file: fp, exists: Boolean(fp && fs.existsSync(fp)) }
  }
  const abs = path.resolve(raw)
  if (fs.existsSync(abs) && fs.statSync(abs).isFile()) {
    const buf = fs.readFileSync(abs)
    const meta = detectImageMeta(buf)
    if (!meta) return { error: '不支持的图片格式（仅支持 PNG/JPG/GIF/WebP）' }
    return {
      id: '',
      file: abs,
      fileName: path.basename(abs),
      mime: meta.mime,
      ext: meta.ext,
      width: meta.width,
      height: meta.height,
      picSize: meta.picSize,
      uploadedUrl: '',
      source: 'path',
      exists: true,
    }
  }
  return { error: `未找到已保存配图或本地文件：${raw}` }
}

export function saveStyleImageUploadedUrl({ id, uploadedUrl, picSize = '', width = 0, height = 0, memoryFile = styleMemoryPath }) {
  if (!id || !uploadedUrl) return false
  const mem = readStyleMemory(memoryFile)
  const idx = mem.images.findIndex((x) => x.id === id)
  if (idx < 0) return false
  mem.images[idx] = {
    ...mem.images[idx],
    uploadedUrl: String(uploadedUrl),
    picSize: picSize || mem.images[idx].picSize || '',
    width: width || mem.images[idx].width || 0,
    height: height || mem.images[idx].height || 0,
  }
  mem.updatedAt = new Date().toISOString()
  writeStyleMemory(mem, memoryFile)
  return true
}

export function buildStyleImagePreviewDataUrl(entry, imagesDir = styleImagesDir, maxBytes = MAX_PREVIEW_BYTES) {
  if (!entry) return ''
  const fp = safeStyleImagePath(entry.fileName || '', imagesDir) || entry.file
  if (!fp || !fs.existsSync(fp)) return ''
  try {
    const stat = fs.statSync(fp)
    if (stat.size <= 0 || stat.size > maxBytes) return ''
    const buf = fs.readFileSync(fp)
    const mime = entry.mime || detectImageMeta(buf)?.mime || 'image/jpeg'
    return `data:${mime};base64,${buf.toString('base64')}`
  } catch {
    return ''
  }
}

export function formatStyleImagesSummary(images = [], imagesDir = styleImagesDir, { withThumb = false, limit = 40 } = {}) {
  return (Array.isArray(images) ? images : []).slice(0, limit).map((img) => ({
    id: img.id,
    fileName: img.fileName,
    mime: img.mime,
    width: img.width || 0,
    height: img.height || 0,
    picSize: img.picSize || '',
    sizeBytes: img.sizeBytes || 0,
    source: img.source || 'comment',
    uploadedUrl: img.uploadedUrl || '',
    commentText: img.commentText || '',
    albumName: img.albumName || '',
    singer: img.singer || '',
    praiseNum: img.praiseNum || 0,
    createdAt: img.createdAt || '',
    dataUrl: withThumb ? buildStyleImagePreviewDataUrl(img, imagesDir) : '',
  }))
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
  const imgs = Array.isArray(mem.images) ? mem.images : []
  if (imgs.length && styleLearnConfig.saveImages !== false) {
    const hints = imgs
      .slice(0, 6)
      .map((img) => `${img.id}${img.commentText ? `(${String(img.commentText).slice(0, 14)})` : (img.albumName ? `(${String(img.albumName).slice(0, 12)})` : '')}`)
      .join(' / ')
    bits.push(`已收藏 ${imgs.length} 张评论区配图（发评/回复若账号具备带图权限且语境合适，可加 --image <id>；若返回无图片权限/20013 请立即改用纯文字发送）：${hints}`)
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
  saveImages,
  maxImages,
  reset = false,
  file = styleMemoryPath,
  imagesDir = styleImagesDir,
  fetchImpl = globalThis.fetch,
}) {
  const styleCfg = config.styleLearn || {}
  const maxAlbums = Math.max(1, Math.min(30, Math.floor(Number(albumCount ?? styleCfg.albumSampleCount) || 10)))
  const perAlbum = Math.max(5, Math.min(25, Math.floor(Number(commentsPerAlbum ?? styleCfg.commentsPerAlbum) || 15)))
  const shouldSaveImages = saveImages !== undefined ? Boolean(saveImages) : styleCfg.saveImages !== false
  const imageCap = Math.max(0, Math.min(120, Math.floor(Number(maxImages ?? styleCfg.maxImages) || 40)))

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
  if (reset) {
    for (const img of readStyleMemory(file).images || []) {
      const fp = safeStyleImagePath(img?.fileName || '', imagesDir)
      if (fp) {
        try { fs.rmSync(fp, { force: true }) } catch {}
      }
    }
  }
  const sampleMap = new Map()
  for (const s of existing.samples || []) {
    const key = String(s?.text || '').replace(/\s+/g, ' ').trim()
    if (key) sampleMap.set(key, s)
  }

  const imageMap = new Map()
  for (const img of existing.images || []) {
    if (img?.sha1) imageMap.set(img.sha1, img)
  }
  const imageUrlSeen = new Set((existing.images || []).map((x) => x.sourceUrl).filter(Boolean))

  let rawSeen = 0
  let keptNew = 0
  let imagesSavedNew = 0
  const albumNames = []
  const errors = []

  const maybeCollectImage = async (picUrl, picSize, commentText, kind, album, praiseNum) => {
    if (!shouldSaveImages || imageCap <= 0 || imageMap.size >= imageCap) return
    const clean = String(picUrl || '').trim()
    if (!clean || !isAllowedCommentImageUrl(clean) || imageUrlSeen.has(clean)) return
    imageUrlSeen.add(clean)
    try {
      const dl = await downloadAndSaveCommentImage({
        url: clean,
        picSize,
        commentText,
        kind,
        album,
        praiseNum,
        imagesDir,
        fetchImpl,
      })
      if (dl.ok && dl.entry && !imageMap.has(dl.entry.sha1)) {
        imageMap.set(dl.entry.sha1, dl.entry)
        imagesSavedNew++
      }
    } catch {}
  }

  for (const album of chosen) {
    try {
      const hotRes = await trafficGuard.runGuarded({
        kind: 'read',
        accountKey,
        fn: () => runBridge('comments', ['--biz-type', 'album', '--biz-id', String(album.id), '--kind', 'hot', '--num', String(perAlbum)]),
      })
      if (!hotRes?.ok) {
        errors.push({ album: album.name || String(album.id), error: hotRes?.error || '读取评论失败' })
        continue
      }
      albumNames.push(album.name || String(album.id))
      let picsInAlbum = 0
      for (const cm of Array.isArray(hotRes.comments) ? hotRes.comments : []) {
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
        if (cm?.pic) {
          picsInAlbum++
          await maybeCollectImage(cm.pic, cm.picSize, mainText, 'comment', album, cm?.praiseNum)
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
          if (sc?.pic) {
            picsInAlbum++
            await maybeCollectImage(sc.pic, sc.picSize, subText, 'reply', album, sc?.praiseNum)
          }
        }
      }

      // Hot comments rarely carry meme/reaction pics; scan recent comments when hot had none and cap not reached
      if (shouldSaveImages && imageCap > 0 && imageMap.size < imageCap && picsInAlbum === 0) {
        try {
          const newRes = await trafficGuard.runGuarded({
            kind: 'read',
            accountKey,
            fn: () => runBridge('comments', ['--biz-type', 'album', '--biz-id', String(album.id), '--kind', 'new', '--num', '25']),
          })
          if (newRes?.ok) {
            for (const cm of Array.isArray(newRes.comments) ? newRes.comments : []) {
              if (imageMap.size >= imageCap) break
              if (cm?.pic) {
                await maybeCollectImage(cm.pic, cm.picSize, String(cm?.content || '').trim(), 'comment', album, cm?.praiseNum)
              }
              for (const sc of Array.isArray(cm?.subComments) ? cm.subComments : []) {
                if (imageMap.size >= imageCap) break
                if (sc?.pic) {
                  await maybeCollectImage(sc.pic, sc.picSize, String(sc?.content || '').trim(), 'reply', album, sc?.praiseNum)
                }
              }
            }
          }
        } catch (err) {
          if (String(err?.code || '').includes('LOCK') || String(err?.code || '').includes('RATE')) {
            errors.push({ album: album.name || String(album.id), error: String(err?.message || err) })
            break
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
  // Keep local user images plus top comment images up to cap
  const allImages = [...imageMap.values()].sort((a, b) => {
    if (a.source === 'local' && b.source !== 'local') return -1
    if (b.source === 'local' && a.source !== 'local') return 1
    return (Number(b.praiseNum) || 0) - (Number(a.praiseNum) || 0)
  })
  const keptImages = imageCap > 0 ? allImages.slice(0, Math.max(imageCap, allImages.filter((x) => x.source === 'local').length)) : allImages.filter((x) => x.source === 'local')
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
      imagesCount: keptImages.length,
      targetNames: [...new Set(targetNames)],
    },
    stats,
    customSummary: existing.customSummary || '',
    antiAiRules: existing.antiAiRules?.length ? existing.antiAiRules : [...DEFAULT_ANTI_AI_RULES],
    samples: allSamples,
    images: keptImages,
  }

  writeStyleMemory(memory, file)
  return {
    ok: true,
    albumsThisRun: albumNames.length,
    rawSeen,
    keptNew,
    imagesSavedNew,
    imagesCount: keptImages.length,
    sampleCount: allSamples.length,
    stats,
    errors,
    memory,
  }
}
