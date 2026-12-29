import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { buildAtList } from '../tools/lib/config.mjs'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const QQM_MJS = path.resolve(HERE, '..', 'tools', 'qqm.mjs')

function runCli(args, dataDir) {
  const out = execFileSync(process.execPath, [QQM_MJS, ...args], {
    env: { ...process.env, QQM_AI_DATA_DIR: dataDir, QQM_AI_CONFIG: path.join(dataDir, 'config.json') },
    encoding: 'utf8',
    timeout: 15_000,
  })
  return JSON.parse(out)
}

test('CLI config, direct dry-run comment with @mention, and diary read/append stay offline', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qqm-cli-test-'))
  try {
    const cfg0 = runCli(['config', 'get'], dir)
    assert.equal(cfg0.config.comment.mode, 'direct')

    const cfg1 = runCli(['config', 'set', '--key', 'risk.minGapMs', '--value', '50'], dir)
    assert.equal(cfg1.config.risk.minGapMs, 1000)

    const dry = runCli([
      'comment',
      '--type', 'album',
      '--id', '8217',
      '--title', '范特西',
      '--content', '整张专辑的编曲叙事太扎实了',
    ], dir)
    assert.equal(dry.ok, true)
    assert.equal(dry.dryRun, true)
    assert.equal(dry.content, '整张专辑的编曲叙事太扎实了')

    runCli(['diary', 'append', '--kind', 'public', '--text', '今天重新听了《范特西》。'], dir)
    const diary = runCli(['diary', 'read', '--kind', 'public'], dir)
    assert.match(diary.content, /范特西/)

    runCli(['config', 'set', '--key', 'mention.enabled', '--value', 'true'], dir)
    runCli(['config', 'set', '--key', 'mention.name', '--value', '乐迷A, 好友B'], dir)
    runCli(['config', 'set', '--key', 'mention.position', '--value', 'suffix'], dir)
    const m1 = runCli([
      'comment', '--type', 'song', '--id', '97773', '--title', '晴天', '--content', '前奏很好听',
    ], dir)
    assert.equal(m1.dryRun, true)
    assert.equal(m1.content, '前奏很好听 @乐迷A @好友B')
    const m2 = runCli([
      'comment', '--type', 'song', '--id', '97774', '--title', '七里香', '--content', '@乐迷A 副歌好治愈',
    ], dir)
    assert.equal(m2.content, '@乐迷A 副歌好治愈 @好友B')
    assert.deepEqual(m2.atList, [])

    // Configure matching encryptUins and verify structured AtList in CLI dry-run
    runCli(['config', 'set', '--key', 'mention.name', '--value', '好友甲'], dir)
    runCli(['config', 'set', '--key', 'mention.uid', '--value', 'oKExampleEuin01'], dir)
    runCli(['config', 'set', '--key', 'mention.position', '--value', 'prefix'], dir)
    const m3 = runCli([
      'comment', '--type', 'song', '--id', '252377190', '--title', 'Storm', '--content', '前段铺陈很抓人',
    ], dir)
    assert.equal(m3.dryRun, true)
    assert.equal(m3.content, '@好友甲 前段铺陈很抓人')
    assert.deepEqual(m3.atList, [{ T: 0, S: 0, E: 3, ID: 'oKExampleEuin01' }])
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('buildAtList computes Unicode code-point offsets accurately', () => {
  // Prefix
  assert.deepEqual(
    buildAtList('@好友甲 你好', { enabled: true, name: '好友甲', uid: 'oKExampleEuin01', position: 'prefix' }),
    [{ T: 0, S: 0, E: 3, ID: 'oKExampleEuin01' }],
  )
  // Suffix
  assert.deepEqual(
    buildAtList('好听 @好友甲', { enabled: true, name: '好友甲', uid: 'oKExampleEuin01', position: 'suffix' }),
    [{ T: 0, S: 3, E: 6, ID: 'oKExampleEuin01' }],
  )
  // Multiple mentions + uids
  assert.deepEqual(
    buildAtList('@甲 听歌 @乙', { enabled: true, name: '甲, 乙', uid: 'uidA, uidB', position: 'prefix' }),
    [
      { T: 0, S: 0, E: 1, ID: 'uidA' },
      { T: 0, S: 6, E: 7, ID: 'uidB' },
    ],
  )
  // Leading emoji (surrogate pair = 2 UTF-16 units, 1 Unicode code point)
  assert.deepEqual(
    buildAtList('🎵 @好友甲 来听', { enabled: true, name: '好友甲', uid: 'oKExampleEuin01', position: 'prefix' }),
    [{ T: 0, S: 2, E: 5, ID: 'oKExampleEuin01' }],
  )
  // Missing uid -> skipped
  assert.deepEqual(
    buildAtList('@甲 @乙', { enabled: true, name: '甲, 乙', uid: 'uidA', position: 'prefix' }),
    [{ T: 0, S: 0, E: 1, ID: 'uidA' }],
  )
  assert.deepEqual(
    buildAtList('@好友甲 来听', { enabled: true, name: '好友甲', uid: '', position: 'prefix' }),
    [],
  )
  // Disabled mention -> empty
  assert.deepEqual(
    buildAtList('@好友甲 来听', { enabled: false, name: '好友甲', uid: 'oKExampleEuin01', position: 'prefix' }),
    [],
  )
  // Structured targets preserve exact per-target uid alignment even when first friend has no uid
  assert.deepEqual(
    buildAtList('@甲 @乙 这张很适合', {
      enabled: true,
      position: 'prefix',
      targets: [
        { id: 'name:甲', name: '甲', uid: '' },
        { id: 'uidB', name: '乙', uid: 'uidB' },
      ],
      selectedIds: ['name:甲', 'uidB'],
    }),
    [{ T: 0, S: 3, E: 4, ID: 'uidB' }],
  )
})

test('CLI qqm mention CRUD, selection switching, analyze, and dry-run multi-@ work offline', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qqm-mention-cli-'))
  try {
    runCli(['config', 'set', '--key', 'mention.enabled', '--value', 'true'], dir)
    runCli(['config', 'set', '--key', 'mention.position', '--value', 'prefix'], dir)

    const addA = runCli(['mention', 'add', '--name', '好友A', '--uid', 'euinA', '--select'], dir)
    assert.equal(addA.ok, true)
    assert.equal(addA.summary.mode, 'single')

    // Second target without --select stays unselected until explicitly selected
    const addB = runCli(['mention', 'add', '--name', '好友B', '--uid', 'euinB'], dir)
    assert.equal(addB.ok, true)
    assert.equal(addB.summary.targetCount, 2)
    assert.equal(addB.summary.selectedCount, 1)

    // Inject tastes directly into config.json and test analyze
    const cfgPath = path.join(dir, 'config.json')
    const rawCfg = JSON.parse(fs.readFileSync(cfgPath, 'utf8'))
    rawCfg.mention.targets[0].taste = {
      like: ['后摇', '器乐'],
      artists: ['Mono', 'Toe'],
      dislike: ['DJ'],
      favAlbumsSample: [{ id: 10, mid: 'm10', name: 'Hymn', singer: 'Mono' }],
    }
    rawCfg.mention.targets[1].taste = {
      like: ['器乐', '爵士'],
      artists: ['Nujabes'],
      dislike: ['喊麦'],
      favAlbumsSample: [{ id: 10, mid: 'm10', name: 'Hymn', singer: 'Mono' }],
    }
    fs.writeFileSync(cfgPath, JSON.stringify(rawCfg, null, 2))

    const selAll = runCli(['mention', 'select', 'all'], dir)
    assert.equal(selAll.ok, true)
    assert.equal(selAll.summary.mode, 'multi')
    assert.equal(selAll.summary.selectedCount, 2)

    const analyzed = runCli(['mention', 'analyze'], dir)
    assert.equal(analyzed.ok, true)
    assert.equal(analyzed.mode, 'multi')
    assert.deepEqual(analyzed.shared.commonLikes.map((x) => x.tag), ['器乐'])
    assert.deepEqual(analyzed.shared.commonArtists.map((x) => x.name), ['Mono'])
    assert.equal(analyzed.shared.commonAlbums.length, 1)

    // Multi-@ dry-run attaches both handles & AtList
    const multiDry = runCli([
      'comment', '--type', 'album', '--id', '888', '--mid', 'm888',
      '--title', 'Album Multi', '--content', '这张器乐氛围你们都会喜欢。',
    ], dir)
    assert.equal(multiDry.ok, true)
    assert.equal(multiDry.dryRun, true)
    assert.match(multiDry.content, /^@好友A @好友B /)
    assert.deepEqual(multiDry.atList, [
      { T: 0, S: 0, E: 3, ID: 'euinA' },
      { T: 0, S: 5, E: 8, ID: 'euinB' },
    ])

    // Switch to single @好友B -> only @好友B
    const selB = runCli(['mention', 'select', '好友B'], dir)
    assert.equal(selB.summary.mode, 'single')
    const singleDry = runCli([
      'comment', '--type', 'album', '--id', '889', '--mid', 'm889',
      '--title', 'Album Single', '--content', '这张单独推给你听听。',
    ], dir)
    assert.match(singleDry.content, /^@好友B /)
    assert.deepEqual(singleDry.atList, [{ T: 0, S: 0, E: 3, ID: 'euinB' }])

    // Clear selection -> no @ prefix
    runCli(['mention', 'select', 'none'], dir)
    const noneDry = runCli([
      'comment', '--type', 'album', '--id', '890', '--mid', 'm890',
      '--title', 'Album None', '--content', '纯个人听后感。',
    ], dir)
    assert.equal(noneDry.content, '纯个人听后感。')
    assert.deepEqual(noneDry.atList, [])

    // Remove target
    const rem = runCli(['mention', 'remove', '--id', 'euinA'], dir)
    assert.equal(rem.ok, true)
    const listed = runCli(['mention', 'list'], dir)
    assert.equal(listed.targets.length, 1)
    assert.equal(listed.targets[0].id, 'euinB')

    // Persona set & get + schedule show injects persona
    const setP = runCli(['persona', 'set', '--text', '高冷克制，末尾落款 #DemoTag'], dir)
    assert.equal(setP.ok, true)
    const getP = runCli(['persona'], dir)
    assert.equal(getP.exists, true)
    assert.equal(getP.persona, '高冷克制，末尾落款 #DemoTag')
    const sched = runCli(['schedule', 'show'], dir)
    assert.match(sched.meta.promptPreview, /专属乐评人设/)
    assert.match(sched.meta.promptPreview, /#DemoTag/)
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})
