import test from 'node:test'
import assert from 'node:assert/strict'
import { getRecommendModeLabel, normalizeRecommendMode, sanitizeConfig } from '../tools/lib/config.mjs'
import { buildSchedulePrompt } from '../tools/lib/schedule.mjs'
import { buildDiggerSeeds, isJunkAlbumTitle, rankDiggerCandidates, scoreDiggerAlbum } from '../tools/lib/digger.mjs'

test('normalizeRecommendMode and labels support digger alongside discover_new and revisit_fav', () => {
  assert.equal(normalizeRecommendMode('digger'), 'digger')
  assert.equal(normalizeRecommendMode('revisit_fav'), 'revisit_fav')
  assert.equal(normalizeRecommendMode('unknown', 'digger'), 'digger')
  assert.equal(getRecommendModeLabel('digger'), 'Digger 淘碟')

  const cfg = sanitizeConfig({
    mention: {
      enabled: true,
      name: '乐迷甲',
      uid: 'u1',
      taste: { recommendMode: 'digger' },
    },
    schedule: { mode: 'digger' },
  })
  assert.equal(cfg.mention.taste.recommendMode, 'digger')
  assert.equal(cfg.schedule.mode, 'digger')
  assert.equal(cfg.mention.targets[0].taste.recommendMode, 'digger')
})

test('buildDiggerSeeds extracts shared multi-@ seeds and excludes collected & diary albums', () => {
  const cfg = sanitizeConfig({
    preferences: { like: ['氛围音乐', '后摇'], artists: ['Mono'], dislike: ['口水歌'] },
    mention: {
      enabled: true,
      targets: [
        {
          id: 'u1',
          name: '友1',
          uid: 'u1',
          taste: {
            like: ['Shoegaze', 'Slowcore'],
            artists: ['Toe'],
            dislike: ['DJ串烧'],
            favAlbumsSample: [{ id: 101, mid: 'm101', name: 'Already Fav', singer: 'Toe' }],
          },
        },
        {
          id: 'u2',
          name: '友2',
          uid: 'u2',
          taste: {
            like: ['Slowcore', 'Math Rock'],
            artists: ['Toe'],
            dislike: [],
            favAlbumsSample: [],
          },
        },
      ],
      selectedIds: ['u1', 'u2'],
    },
  })

  const seeds = buildDiggerSeeds(cfg, null, {
    diaryText: '## 2026-12-28\n推荐《Diary Pick》 https://i2.y.qq.com/a/album/mDiary99\n',
  })
  assert.equal(seeds.styleSeeds[0], 'Slowcore')
  assert.equal(seeds.artistSeeds[0], 'Toe')
  assert.ok(seeds.excludeIds.includes(101))
  assert.ok(seeds.excludeTokens.has('name:diary pick'))
  assert.ok(seeds.excludeTokens.has('mid:mdiary99'))
  assert.ok(seeds.dislikes.includes('DJ串烧'))
  assert.ok(seeds.dislikes.includes('口水歌'))
})

test('scoreDiggerAlbum and rankDiggerCandidates enforce true-niche & high-quality thresholds', () => {
  assert.equal(isJunkAlbumTitle({ name: '2026抖音最火DJ串烧', singer: '群星' }), true)
  assert.equal(isJunkAlbumTitle({ name: 'For Long Tomorrow', singer: 'Toe' }), false)

  const cfg = sanitizeConfig({
    preferences: { like: ['Post-Rock', 'Slowcore'], dislike: ['口水歌'] },
    mention: {
      enabled: true,
      targets: [{
        id: 'u1',
        name: '友1',
        uid: 'u1',
        taste: {
          like: ['Slowcore'],
          favAlbumsSample: [{ id: 999, mid: 'm_collected', name: 'Collected LP', singer: 'Someone' }],
        },
      }],
      selectedIds: ['u1'],
    },
  })

  const candidates = [
    // Mainstream hit (> 800 comments) -> rejected
    { id: 1, mid: 'm1', name: 'Viral Hit LP', singer: 'Pop Star', totalSongs: 12, commentCount: 5400, genre: 'Pop', desc: 'Huge mainstream hit album description over twenty five chars.', source: 'deep_page' },
    // Dead upload (< 3 comments) -> rejected
    { id: 2, mid: 'm2', name: 'Zero Listener Demo', singer: 'Unknown', totalSongs: 8, commentCount: 1, source: 'deep_page' },
    // Snippet (< 4 tracks) -> rejected
    { id: 3, mid: 'm3', name: 'Two Track Single', singer: 'Indie Band', totalSongs: 2, commentCount: 45, source: 'similar_artist' },
    // Junk compilation -> rejected
    { id: 4, mid: 'm4', name: '抖音热歌合集 DJ版', singer: 'Various Artists', totalSongs: 20, commentCount: 80, source: 'deep_page' },
    // Already in friend's favorites -> rejected
    { id: 999, mid: 'm_collected', name: 'Collected LP', singer: 'Someone', totalSongs: 10, commentCount: 60, source: 'similar_artist' },
    // Mid-tier niche candidate (commentCount=420, no desc/label)
    { id: 5, mid: 'm5', name: 'Echoes In Fog', singer: 'Small Band', totalSongs: 6, commentCount: 420, source: 'deep_page' },
    // True hidden gem (commentCount=48, studio LP, Slowcore + label + desc + thoughtful hot comments)
    {
      id: 6,
      mid: 'm6',
      name: 'Quiet Streets After Midnight',
      singer: 'Harbor Quartet',
      totalSongs: 10,
      commentCount: 48,
      genre: 'Slowcore / Post-Rock',
      company: 'Sub Pop Indie Press',
      desc: 'Recorded live to analog tape in an abandoned warehouse with slowcore guitar textures and patient dynamics.',
      source: 'similar_artist',
      hotCommentMaxPraise: 14,
      hotCommentsSample: [
        { content: '第三轨吉他渐强进来那段鸡皮疙瘩起来了，整专气质极统一。', praiseNum: 14 },
        { content: '比主流摇滚耐听太多，深夜循环刚好。', praiseNum: 6 },
      ],
    },
  ]

  const res = rankDiggerCandidates(candidates, cfg, null)
  assert.equal(res.ok, true)
  assert.equal(res.stats.tooMainstream, 1)
  assert.equal(res.stats.tooFewComments, 1)
  assert.equal(res.stats.tooFewTracks, 1)
  assert.equal(res.stats.excludedExisting, 1)
  assert.equal(res.stats.junkOrDislike, 1)
  assert.equal(res.stats.kept, 2)
  assert.equal(res.picks[0].mid, 'm6')
  assert.equal(res.picks[0].diggerTier, '真·宝藏专辑')
  assert.ok(res.picks[0].diggerScore > res.picks[1].diggerScore)
})

test('buildSchedulePrompt emits genuine niche digger instructions when mode=digger', () => {
  const cfg = sanitizeConfig({
    preferences: { like: ['Post-Rock', 'Slowcore'] },
    mention: { enabled: true, name: '好友A', uid: 'uidA', taste: { recommendMode: 'digger', like: ['Slowcore'] } },
    schedule: { enabled: true, times: ['22:00'], mode: 'digger', action: 'discover_and_comment' },
  })
  const prompt = buildSchedulePrompt(cfg, cfg.schedule)
  assert.match(prompt, /Digger 淘碟/)
  assert.match(prompt, /qqm digger/)
  assert.match(prompt, /3~800 条/)
  assert.match(prompt, /@好友A/)
})
