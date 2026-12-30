import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {
  analyzeCommentCorpus,
  buildStyleMemoryClause,
  clearStyleMemory,
  isQualityHumanComment,
  learnStyleFromMentionAlbums,
  readStyleMemory,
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
      styleLearn: { enabled: true, albumSampleCount: 2, commentsPerAlbum: 10 },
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
