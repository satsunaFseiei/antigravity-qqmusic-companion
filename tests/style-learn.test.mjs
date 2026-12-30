import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {
  addLocalStyleImage,
  analyzeCommentCorpus,
  buildStyleImagePreviewDataUrl,
  buildStyleMemoryClause,
  clearStyleMemory,
  detectImageMeta,
  downloadAndSaveCommentImage,
  isAllowedCommentImageUrl,
  isQualityHumanComment,
  learnStyleFromMentionAlbums,
  readStyleMemory,
  removeStyleImage,
  resolveStyleImageRef,
  saveStyleImageUploadedUrl,
} from '../tools/lib/style-learn.mjs'
import { sanitizeConfig } from '../tools/lib/config.mjs'

test('isQualityHumanComment rejects encyclopedias, ads, emoji-only, and overlong essays', () => {
  assert.equal(isQualityHumanComment('曲序正确\n年份：2000\nRYM评分：4.24/5.0'), false)
  assert.equal(isQualityHumanComment('Allmusic: 5/5 Pitchfork: 9.0/10'), false)
  assert.equal(isQualityHumanComment('加群领无损资源 https://example.com'), false)
  assert.equal(isQualityHumanComment('🎵🎵🎵'), false)
  assert.equal(isQualityHumanComment('好'), false)
  assert.equal(isQualityHumanComment('字'.repeat(160)), false)

  assert.equal(isQualityHumanComment('睡前听这段吉他真的很难绷住'), true)
  assert.equal(isQualityHumanComment('这鼓点进来一下给我整清醒了'), true)
  assert.equal(isQualityHumanComment('still my favorite album'), true)
})

test('analyzeCommentCorpus and buildStyleMemoryClause produce concise anti-AI guidance', () => {
  const samples = [
    { text: '半夜戴耳机听这首太绝了', kind: 'comment', praiseNum: 50 },
    { text: '吉他音色好干净', kind: 'comment', praiseNum: 30 },
    { text: '同感 半夜听更明显', kind: 'reply', praiseNum: 5 },
    { text: '前面那段鼓一进来鸡皮疙瘩全起来了', kind: 'comment', praiseNum: 20 },
  ]
  const stats = analyzeCommentCorpus(samples)
  assert.equal(stats.sampleCount, 4)
  assert.ok(stats.medianLength > 0 && stats.medianLength <= 20)
  assert.equal(stats.shortRatio, 1)
  assert.match(stats.punctuationStyle, /不打句号/)
  assert.ok(stats.topPhrases.includes('半夜'))

  const clause = buildStyleMemoryClause(
    { stats, customSummary: '随手短句，别端着', antiAiRules: ['禁用排比总结'], samples },
    { enabled: true, maxReplyChars: 40, injectExamples: 3, avoidAiCliches: true },
  )
  assert.match(clause, /真人语感记忆/)
  assert.match(clause, /随手短句/)
  assert.match(clause, /禁用排比总结/)
  assert.match(clause, /半夜戴耳机听这首太绝了/)

  const disabled = buildStyleMemoryClause({ stats, samples }, { enabled: false })
  assert.equal(disabled, '')
})

test('learnStyleFromMentionAlbums spreads across singers, filters noise, deduplicates, and supports reset', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qqm-style-learn-'))
  const memFile = path.join(dir, 'style-memory.json')
  try {
    const config = sanitizeConfig({
      mention: {
        enabled: true,
        targets: [
          {
            id: 't1',
            name: '好友甲',
            uid: 'u1',
            taste: {
              favAlbumsSample: [
                { id: 101, mid: 'm1', name: 'Album 1', singer: 'Band A' },
                { id: 102, mid: 'm2', name: 'Album 2', singer: 'Band A' },
                { id: 103, mid: 'm3', name: 'Album 3', singer: 'Band B' },
              ],
            },
          },
        ],
        selectedIds: ['t1'],
      },
      styleLearn: { enabled: true, albumSampleCount: 2, commentsPerAlbum: 10, saveImages: false },
    })

    const visited = []
    const runBridge = async (_cmd, args) => {
      const bizId = Number(args[args.indexOf('--biz-id') + 1])
      visited.push(bizId)
      return {
        ok: true,
        comments: [
          { content: '曲序正确\n年份：1999\n风格：独立摇滚', praiseNum: 99 },
          {
            content: bizId === 101 ? '鼓进来那一秒太对味了' : '睡前循环根本停不下来',
            praiseNum: 20,
            subComments: [{ content: '我也觉得那段很顶', praiseNum: 3 }],
          },
        ],
      }
    }

    const r1 = await learnStyleFromMentionAlbums({
      config,
      runBridge,
      trafficGuard: { runGuarded: ({ fn }) => fn() },
      albumCount: 2,
      file: memFile,
    })
    assert.equal(r1.ok, true)
    // Should spread across Band A (101) and Band B (103)
    assert.deepEqual(visited, [101, 103])
    // 2 main comments + 1 deduplicated sub-comment = 3
    assert.equal(r1.sampleCount, 3)

    // Re-running with reset clears and re-saves cleanly
    const r2 = await learnStyleFromMentionAlbums({
      config,
      runBridge,
      trafficGuard: { runGuarded: ({ fn }) => fn() },
      albumCount: 2,
      reset: true,
      file: memFile,
    })
    assert.equal(r2.ok, true)
    assert.equal(r2.sampleCount, 3)

    const loaded = readStyleMemory(memFile)
    assert.equal(loaded.samples.length, 3)

    clearStyleMemory(memFile)
    assert.equal(readStyleMemory(memFile).samples.length, 0)
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

const TINY_PNG = Buffer.from(
  '89504e470d0a1a0a0000000d4948445200000002000000030806000000222f4b560000000d49444154789c63f8cfc0f01f00050001ff89993d1d0000000049454e44ae426082',
  'hex',
)

test('image URL allowlist, format detection, download/dedup, local add, upload cache, and remove', async () => {
  assert.equal(isAllowedCommentImageUrl('https://music-file.y.qq.com/comment/u/abc/test.png'), true)
  assert.equal(isAllowedCommentImageUrl('http://y.gtimg.cn/music/photo.jpg'), true)
  assert.equal(isAllowedCommentImageUrl('https://evil.example.com/a.png'), false)
  assert.equal(isAllowedCommentImageUrl('file:///etc/passwd'), false)

  const pngMeta = detectImageMeta(TINY_PNG)
  assert.equal(pngMeta.mime, 'image/png')
  assert.equal(pngMeta.ext, 'png')
  assert.equal(pngMeta.width, 2)
  assert.equal(pngMeta.height, 3)
  assert.equal(pngMeta.picSize, '2x3')
  assert.equal(detectImageMeta(Buffer.from('not an image at all')), null)

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qqm-style-img-'))
  const memFile = path.join(dir, 'style-memory.json')
  const imgDir = path.join(dir, 'style-images')
  const localSrc = path.join(dir, 'my-meme.png')
  fs.writeFileSync(localSrc, TINY_PNG)

  try {
    const mockFetch = async () => ({
      ok: true,
      status: 200,
      arrayBuffer: async () => TINY_PNG,
    })

    // Download from QQ Music comment CDN
    const dl = await downloadAndSaveCommentImage({
      url: 'https://music-file.y.qq.com/comment/u/abc/test.png',
      commentText: '经典',
      album: { id: 123, name: 'Test Album', singer: 'Band A' },
      praiseNum: 10,
      imagesDir: imgDir,
      fetchImpl: mockFetch,
    })
    assert.equal(dl.ok, true)
    assert.equal(dl.entry.picSize, '2x3')
    assert.ok(fs.existsSync(dl.entry.file))
    assert.ok(dl.entry.uploadedUrl.startsWith('https://music-file.y.qq.com/comment/'))

    // Local image add & preview data URL
    const added = addLocalStyleImage({ filePath: localSrc, caption: '听哭了', memoryFile: memFile, imagesDir: imgDir })
    assert.equal(added.ok, true)
    assert.equal(added.entry.commentText, '听哭了')
    const dataUrl = buildStyleImagePreviewDataUrl(added.entry, imgDir)
    assert.match(dataUrl, /^data:image\/png;base64,/)

    // Upload URL caching & resolveStyleImageRef
    assert.equal(saveStyleImageUploadedUrl({ id: added.entry.id, uploadedUrl: 'https://music-file.y.qq.com/comment/cached.png', memoryFile: memFile }), true)
    const resolved = resolveStyleImageRef(added.entry.id, memFile, imgDir)
    assert.equal(resolved.uploadedUrl, 'https://music-file.y.qq.com/comment/cached.png')

    // buildStyleMemoryClause mentions saved images
    const clause = buildStyleMemoryClause({ images: [added.entry], samples: [], stats: {} }, { enabled: true, saveImages: true })
    assert.match(clause, /已收藏 1 张评论区配图/)
    assert.match(clause, /20013/)

    // Remove deletes metadata & file
    const rem = removeStyleImage({ id: added.entry.id, memoryFile: memFile, imagesDir: imgDir })
    assert.equal(rem.ok, true)
    assert.equal(fs.existsSync(added.entry.file), false)
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('learnStyleFromMentionAlbums extracts images from new comments when hot comments have none', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qqm-style-learn-img-'))
  const memFile = path.join(dir, 'style-memory.json')
  const imgDir = path.join(dir, 'style-images')
  try {
    const config = sanitizeConfig({
      mention: {
        enabled: true,
        targets: [
          {
            id: 't1',
            name: '好友甲',
            uid: 'u1',
            taste: { favAlbumsSample: [{ id: 201, mid: 'm201', name: 'Album X', singer: 'Band X' }] },
          },
        ],
        selectedIds: ['t1'],
      },
      styleLearn: { enabled: true, albumSampleCount: 1, commentsPerAlbum: 10, saveImages: true, maxImages: 5 },
    })

    const kinds = []
    const runBridge = async (_cmd, args) => {
      const kind = args[args.indexOf('--kind') + 1]
      kinds.push(kind)
      if (kind === 'hot') {
        return { ok: true, comments: [{ content: '鼓点一出来就起鸡皮疙瘩了', praiseNum: 30 }] }
      }
      return {
        ok: true,
        comments: [
          {
            content: '太神了',
            praiseNum: 2,
            pic: 'https://music-file.y.qq.com/comment/u/demo/pic1.png',
            picSize: '2x3',
          },
        ],
      }
    }

    const res = await learnStyleFromMentionAlbums({
      config,
      runBridge,
      trafficGuard: { runGuarded: ({ fn }) => fn() },
      file: memFile,
      imagesDir: imgDir,
      fetchImpl: async () => ({ ok: true, status: 200, arrayBuffer: async () => TINY_PNG }),
    })
    assert.equal(res.ok, true)
    assert.deepEqual(kinds, ['hot', 'new'])
    assert.equal(res.sampleCount, 1)
    assert.equal(res.imagesSavedNew, 1)
    assert.equal(res.imagesCount, 1)

    clearStyleMemory(memFile, imgDir)
    assert.equal(readStyleMemory(memFile).images.length, 0)
    assert.equal(fs.existsSync(res.memory.images[0].file), false)
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})
