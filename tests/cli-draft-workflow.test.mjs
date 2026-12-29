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
})
