import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { sanitizeConfig, summarizeMentionAlbums } from '../tools/lib/config.mjs'
import {
  buildCronExpression,
  buildSchedulePrompt,
  syncScheduleSidecar,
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
    assert.equal(raw.args[1], 'agentapi')
    assert.equal(raw.args[2], 'new-conversation')
    assert.equal(raw.args[3], '--')
    assert.ok(raw.args[4].includes('推荐新专辑'))
    assert.deepEqual(raw.agent_permissions.access_grants, ['command(node)'])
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
