import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { analyzeSharedTaste, computeMentionSummary, readConfig, readPersona, sanitizeConfig, summarizeMentionAlbums, writePersona } from '../tools/lib/config.mjs'
import {
  buildCronExpression,
  buildSchedulePrompt,
  syncScheduleSidecar,
  toWorkspaceFileUri,
} from '../tools/lib/schedule.mjs'
import { fetchMentionAlbumsPaginated, parseCacheLimit } from '../tools/lib/mention-sync.mjs'

test('summarizeMentionAlbums merges artists, keeps user edits, and caps sample', () => {
  const albums = [
    { id: 1, mid: 'm1', name: 'Album A', singer: 'Band X' },
    { id: 2, mid: 'm2', name: 'Album B', singer: 'Band Y / Band X' },
    { id: 3, mid: 'm3', name: 'OST', singer: 'Various Artists' },
  ]
  const res = summarizeMentionAlbums(albums, 396, {
    like: ['后摇', 'Midwest Emo'],
    artists: ['Existing Artist'],
    dislike: ['DJ串烧'],
    notes: '喜欢整专听',
    recommendMode: 'revisit_fav',
  })
  assert.equal(res.favAlbumTotal, 396)
  assert.equal(res.favAlbumsSample.length, 3)
  assert.equal(res.recommendMode, 'revisit_fav')
  assert.deepEqual(res.like, ['后摇', 'Midwest Emo'])
  assert.deepEqual(res.dislike, ['DJ串烧'])
  assert.equal(res.notes, '喜欢整专听')
  assert.deepEqual(res.artists.slice(0, 3), ['Existing Artist', 'Band X', 'Band Y'])
  assert.equal(res.artists.includes('Various Artists'), false)
  assert.ok(res.syncedAt)
})

test('sanitizeConfig validates mention.taste and schedule fields safely', () => {
  const cfg = sanitizeConfig({
    mention: {
      enabled: true,
      name: '好友甲',
      uid: 'oKExampleEuin01',
      taste: {
        like: '后摇，Midwest Emo，后摇',
        recommendMode: 'invalid_mode',
      },
    },
    schedule: {
      enabled: true,
      times: ['9:5', '25:00', '21:30', '09:05'],
      days: [5, 1, 1, 9, 3],
      mode: 'revisit_fav',
      action: 'discover_and_diary',
    },
  })
  assert.deepEqual(cfg.mention.taste.like, ['后摇', 'Midwest Emo'])
  assert.equal(cfg.mention.taste.recommendMode, 'discover_new')
  assert.deepEqual(cfg.schedule.times, ['09:05', '21:30'])
  assert.deepEqual(cfg.schedule.days, [1, 3, 5])
  assert.equal(cfg.schedule.mode, 'revisit_fav')
  assert.equal(cfg.schedule.action, 'discover_and_diary')
})

test('buildCronExpression handles daily, weekdays, weekend, same-minute and multi-minute warnings', () => {
  const daily = buildCronExpression({ timezone: 'Asia/Shanghai', times: ['21:30'], days: [0, 1, 2, 3, 4, 5, 6] })
  assert.equal(daily.cron, 'CRON_TZ=Asia/Shanghai 30 21 * * *')
  assert.equal(daily.daysLabel, '每天')
  assert.equal(daily.multiMinuteWarning, null)

  const weekdays = buildCronExpression({ timezone: 'Asia/Shanghai', times: ['09:00', '21:00'], days: [1, 2, 3, 4, 5] })
  assert.equal(weekdays.cron, 'CRON_TZ=Asia/Shanghai 0 9,21 * * 1-5')
  assert.equal(weekdays.daysLabel, '工作日')
  assert.equal(weekdays.multiMinuteWarning, null)

  const weekend = buildCronExpression({ timezone: 'Asia/Shanghai', times: ['10:15', '22:45'], days: [0, 6] })
  assert.equal(weekend.cron, 'CRON_TZ=Asia/Shanghai 15 10,22 * * 0,6')
  assert.equal(weekend.daysLabel, '周末')
  assert.ok(weekend.multiMinuteWarning)
})

test('buildSchedulePrompt and syncScheduleSidecar generate valid Antigravity sidecar.json', () => {
  const baseCfg = sanitizeConfig({
    mention: {
      enabled: true,
      name: '好友甲',
      uid: 'oKExampleEuin01',
      taste: {
        like: ['Midwest Emo', '后摇'],
        artists: ['Godspeed You! Black Emperor', 'Elliott Smith'],
        recommendMode: 'discover_new',
      },
    },
    schedule: {
      enabled: false,
      timezone: 'Asia/Shanghai',
      times: ['21:30'],
      days: [0, 1, 2, 3, 4, 5, 6],
      mode: 'discover_new',
      action: 'discover_and_comment',
      useMentionTaste: true,
    },
  })

  const pNew = buildSchedulePrompt(baseCfg)
  assert.match(pNew, /推荐新专辑/)
  assert.match(pNew, /避开双方已收藏/)
  assert.match(pNew, /AtList @好友甲/)

  const pRevisit = buildSchedulePrompt({ ...baseCfg, schedule: { ...baseCfg.schedule, mode: 'revisit_fav', action: 'discover_and_diary' } })
  assert.match(pRevisit, /重温收藏专辑/)
  assert.match(pRevisit, /不要发表评论/)

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'qqm-sidecar-test-'))
  try {
    const meta = syncScheduleSidecar(baseCfg, tmpDir)
    assert.equal(meta.sidecarExists, true)
    const raw = JSON.parse(fs.readFileSync(meta.sidecarPath, 'utf8'))
    assert.equal(raw.builtin, 'schedule')
    assert.equal(raw.restart_policy, 'always')
    assert.equal(raw.display_name, 'QQ音乐定时寻碟与留评')
    assert.equal(raw.args[0], 'CRON_TZ=Asia/Shanghai 30 21 * * *')
    assert.equal(raw.args[1], '--reuse-conversation')
    assert.equal(raw.args[2], 'agentapi')
    assert.equal(raw.args[3], 'new-conversation')
    assert.equal(raw.args[4], '--model=flash')
    assert.equal(raw.args[5], '--')
    assert.ok(raw.args[6].includes('推荐新专辑'))
    assert.deepEqual(raw.agent_permissions.access_grants, ['command(node)'])

    // Test custom trigger options (no reuse, pro model, workspaceUri)
    assert.equal(toWorkspaceFileUri('D:\\music\\notes'), 'file:///D:/music/notes')
    assert.equal(toWorkspaceFileUri('file:///tmp/ws'), 'file:///tmp/ws')
    const customCfg = sanitizeConfig({
      ...baseCfg,
      trigger: {
        targetMode: 'workspace_new',
        projectId: 'proj-123',
        workspaceUri: 'D:\\music\\notes',
        reuseConversation: false,
        model: 'pro',
      },
    })
    assert.equal(customCfg.trigger.targetMode, 'workspace_new')
    assert.equal(customCfg.trigger.model, 'pro')
    const meta2 = syncScheduleSidecar(customCfg, tmpDir)
    const raw2 = JSON.parse(fs.readFileSync(meta2.sidecarPath, 'utf8'))
    assert.equal(raw2.args[1], 'agentapi')
    assert.equal(raw2.args[2], 'new-conversation')
    assert.equal(raw2.args[3], '--model=pro')
    assert.equal(raw2.args[4], '--')
    assert.deepEqual(raw2.workspace_uris, ['file:///D:/music/notes'])
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true })
  }
})

test('parseCacheLimit, cacheLimit trimming (0 / 10 / -1), and paginated sync work offline', async () => {
  assert.equal(parseCacheLimit('all'), -1)
  assert.equal(parseCacheLimit('全部'), -1)
  assert.equal(parseCacheLimit(-1), -1)
  assert.equal(parseCacheLimit(0), 0)
  assert.equal(parseCacheLimit(120), 120)
  assert.equal(parseCacheLimit(9999), 2000)

  const albums = Array.from({ length: 120 }, (_, i) => ({
    id: i + 1,
    mid: `mid_${i + 1}`,
    name: `Album ${i + 1}`,
    singer: `Artist ${i % 5}`,
  }))

  // cacheLimit=0 clears sample when sanitized
  const cfgZero = sanitizeConfig({
    mention: {
      taste: { cacheLimit: 0, favAlbumTotal: 120, favAlbumsSample: albums.slice(0, 10) },
    },
  })
  assert.equal(cfgZero.mention.taste.cacheLimit, 0)
  assert.equal(cfgZero.mention.taste.favAlbumsSample.length, 0)
  assert.equal(cfgZero.mention.taste.favAlbumTotal, 120)

  // cacheLimit=10 trims sample to 10
  const sum10 = summarizeMentionAlbums(albums, 120, {}, 10)
  assert.equal(sum10.favAlbumsSample.length, 10)
  assert.equal(sum10.cacheLimit, 10)

  // cacheLimit=-1 keeps all 120 (> old 50 cap)
  const sumAll = summarizeMentionAlbums(albums, 120, {}, -1)
  assert.equal(sumAll.favAlbumsSample.length, 120)
  assert.equal(sumAll.cacheLimit, -1)

  // Paginated fetch with limit=0 performs zero calls
  let calls = 0
  const zeroRes = await fetchMentionAlbumsPaginated({
    euin: 'test',
    limit: 0,
    runBridge: async () => { calls++; return { ok: true, total: 120, albums: [] } },
    trafficGuard: { runGuarded: ({ fn }) => fn() },
  })
  assert.equal(zeroRes.ok, true)
  assert.equal(calls, 0)

  // Paginated fetch with limit=-1 paginates across 3 pages and deduplicates
  const pages = []
  const allRes = await fetchMentionAlbumsPaginated({
    euin: 'test',
    limit: -1,
    runBridge: async (_cmd, args) => {
      const page = Number(args[args.indexOf('--page') + 1])
      pages.push(page)
      const start = (page - 1) * 50
      const slice = albums.slice(start, start + 50)
      if (page === 2) slice.push(albums[0]) // duplicate to test dedup
      return { ok: true, total: 120, albums: slice }
    },
    trafficGuard: { runGuarded: ({ fn }) => fn() },
  })
  assert.equal(allRes.ok, true)
  assert.deepEqual(pages, [1, 2, 3])
  assert.equal(allRes.albums.length, 120)
  assert.equal(allRes.partialWarning, null)
})

test('sanitizeConfig migrates legacy single mention into targets/selectedIds losslessly', () => {
  const cfg = sanitizeConfig({
    mention: {
      enabled: true,
      name: '@乐迷示例',
      uid: 'demoEuin001',
      position: 'prefix',
      taste: {
        like: ['后摇', 'City Pop'],
        artists: ['落日飞车'],
        dislike: ['电音串烧'],
        recommendMode: 'revisit_fav',
        cacheLimit: 200,
        favAlbumTotal: 396,
        favAlbumsSample: [{ id: 101, mid: 'm101', name: 'Jinji Kikko', singer: 'Sunset Rollercoaster' }],
        syncedAt: '2026-12-28T10:00:00.000Z',
      },
    },
  })
  assert.equal(cfg.mention.targets.length, 1)
  assert.equal(cfg.mention.targets[0].id, 'demoEuin001')
  assert.equal(cfg.mention.targets[0].name, '乐迷示例')
  assert.equal(cfg.mention.targets[0].uid, 'demoEuin001')
  assert.equal(cfg.mention.targets[0].taste.favAlbumTotal, 396)
  assert.deepEqual(cfg.mention.selectedIds, ['demoEuin001'])
  assert.equal(cfg.mention.name, '乐迷示例')
  assert.equal(cfg.mention.uid, 'demoEuin001')
  assert.equal(cfg.mention.taste.recommendMode, 'revisit_fav')
})

test('analyzeSharedTaste computes intersection and multi-target prompt accurately', () => {
  const alice = {
    id: 'uid_alice',
    name: '好友A',
    uid: 'uid_alice',
    taste: {
      like: ['City Pop', '后摇', '爵士说唱'],
      artists: ['落日飞车', 'Nujabes'],
      dislike: ['DJ串烧'],
      recommendMode: 'discover_new',
      favAlbumTotal: 20,
      favAlbumsSample: [
        { id: 1, mid: 'm_shared', name: 'Jinji Kikko', singer: '落日飞车 / Sunset Rollercoaster' },
        { id: 2, mid: 'm_a_only', name: 'Modal Soul', singer: 'Nujabes' },
      ],
    },
  }
  const bob = {
    id: 'uid_bob',
    name: '好友B',
    uid: 'uid_bob',
    taste: {
      like: ['后摇', '氛围电子'],
      artists: ['草东没有派对'],
      dislike: ['喊麦', 'DJ串烧'],
      recommendMode: 'discover_new',
      favAlbumTotal: 15,
      favAlbumsSample: [
        { id: 1, mid: 'm_shared', name: 'Jinji Kikko', singer: '落日飞车' },
        { id: 3, mid: 'm_b_only', name: '丑奴儿', singer: '草东没有派对' },
      ],
    },
  }

  const shared = analyzeSharedTaste([alice, bob], 'discover_new')
  assert.equal(shared.memberCount, 2)
  assert.deepEqual(shared.commonLikes.map((x) => x.tag), ['后摇'])
  assert.deepEqual(shared.commonArtists.map((x) => x.name), ['落日飞车'])
  assert.equal(shared.commonAlbums.length, 1)
  assert.equal(shared.commonAlbums[0].mid, 'm_shared')
  assert.deepEqual(shared.sharedDislike, ['DJ串烧', '喊麦'])
  assert.equal(shared.totalFavSum, 35)
  assert.deepEqual(shared.effectiveTaste.like, ['后摇'])

  const cfg = sanitizeConfig({
    mention: {
      enabled: true,
      position: 'prefix',
      targets: [alice, bob],
      selectedIds: ['uid_alice', 'uid_bob'],
    },
    schedule: { enabled: true, times: ['21:30'], mode: 'discover_new', action: 'discover_and_comment' },
  })
  assert.equal(cfg.mention.name, '好友A，好友B')
  assert.equal(cfg.mention.uid, 'uid_alice,uid_bob')
  const summary = computeMentionSummary(cfg.mention)
  assert.equal(summary.mode, 'multi')
  assert.equal(summary.selectedCount, 2)
  assert.equal(summary.shared.commonAlbums.length, 1)

  const prompt = buildSchedulePrompt(cfg, cfg.schedule)
  assert.match(prompt, /多人（@好友A、@好友B）共同喜好分析/)
  assert.match(prompt, /共同风格交集：后摇\(2人\)/)
  assert.match(prompt, /共同常听歌手：落日飞车\(2人\)/)
  assert.match(prompt, /共同收藏专辑：《Jinji Kikko》/)
  assert.match(prompt, /合并避雷：DJ串烧 \/ 喊麦/)
  assert.match(prompt, /避开多方已收藏/)
})

test('readConfig auto-migrates legacy on-disk mention without targets field', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qqm-read-legacy-'))
  try {
    const file = path.join(dir, 'config.json')
    fs.writeFileSync(file, JSON.stringify({
      mention: {
        enabled: true,
        name: '老友',
        uid: 'euinOld',
        position: 'prefix',
        taste: { favAlbumTotal: 88, like: ['民谣'] },
      },
    }), 'utf8')
    const loaded = readConfig(file)
    assert.equal(loaded.mention.targets.length, 1)
    assert.equal(loaded.mention.targets[0].id, 'euinOld')
    assert.equal(loaded.mention.targets[0].taste.favAlbumTotal, 88)
    assert.deepEqual(loaded.mention.selectedIds, ['euinOld'])
    assert.equal(computeMentionSummary(loaded.mention).mode, 'single')
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('readPersona, writePersona, and buildSchedulePrompt inject persona instructions', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qqm-persona-test-'))
  try {
    const file = path.join(dir, 'persona.md')
    assert.equal(readPersona(file), '')
    writePersona('高冷克制，评论结尾加专属标签 — TEST', file)
    const loaded = readPersona(file)
    assert.equal(loaded, '高冷克制，评论结尾加专属标签 — TEST')

    const cfg = sanitizeConfig({ schedule: { mode: 'digger', action: 'discover_and_comment' } })
    const promptWithPersona = buildSchedulePrompt(cfg, {}, loaded)
    assert.match(promptWithPersona, /专属乐评人设/)
    assert.match(promptWithPersona, /高冷克制，评论结尾加专属标签 — TEST/)

    const promptEmpty = buildSchedulePrompt(cfg, {}, '')
    assert.doesNotMatch(promptEmpty, /专属乐评人设/)
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('sanitizeConfig syncs risk.writeDaily and writeHourly upward with comment.dailyLimit', () => {
  const high = sanitizeConfig({ comment: { dailyLimit: 16 } })
  assert.equal(high.comment.dailyLimit, 16)
  assert.equal(high.risk.writeDaily, 16)
  assert.equal(high.risk.writeHourly, 16)

  const low = sanitizeConfig({ comment: { dailyLimit: 2 } })
  assert.equal(low.comment.dailyLimit, 2)
  assert.equal(low.risk.writeDaily, 3)
})

test('sanitizeConfig preserves digger recommendMode from targets when mention.taste is omitted', () => {
  const single = sanitizeConfig({
    mention: {
      enabled: true,
      targets: [
        { id: 't1', name: '好友A', uid: 'uid_a', taste: { recommendMode: 'digger', like: ['后摇'] } },
      ],
      selectedIds: ['t1'],
    },
  })
  assert.equal(single.mention.taste.recommendMode, 'digger')
  assert.equal(single.mention.targets[0].taste.recommendMode, 'digger')

  const multi = sanitizeConfig({
    mention: {
      enabled: true,
      targets: [
        { id: 't1', name: '好友A', uid: 'uid_a', taste: { recommendMode: 'digger', like: ['后摇'] } },
        { id: 't2', name: '好友B', uid: 'uid_b', taste: { recommendMode: 'digger', like: ['后摇'] } },
      ],
      selectedIds: ['t1', 't2'],
    },
  })
  assert.equal(multi.mention.taste.recommendMode, 'digger')
  assert.equal(multi.mention.targets[0].taste.recommendMode, 'digger')
  assert.equal(multi.mention.targets[1].taste.recommendMode, 'digger')
})
