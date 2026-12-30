import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import {
  canCommentTarget,
  canReplyTarget,
  listTrackedComments,
  recordComment,
  recordReply,
  todayStats,
} from '../tools/lib/quota.mjs'
import { extractReplyCandidates } from '../tools/lib/reply-scan.mjs'
import { sanitizeConfig } from '../tools/lib/config.mjs'
import { buildSchedulePrompt } from '../tools/lib/schedule.mjs'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const QQM_MJS = path.resolve(HERE, '..', 'tools', 'qqm.mjs')

function runCli(args, dataDir) {
  try {
    const out = execFileSync(process.execPath, [QQM_MJS, ...args], {
      env: { ...process.env, QQM_AI_DATA_DIR: dataDir, QQM_AI_CONFIG: path.join(dataDir, 'config.json') },
      encoding: 'utf8',
      timeout: 15_000,
    })
    return { code: 0, json: JSON.parse(out) }
  } catch (e) {
    return { code: e.status || 1, json: JSON.parse(String(e.stdout || '{}')) }
  }
}

test('reply quota enforces daily limit, reply cmId dedup, and thread turn cap independently of 30d comment dedup', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qqm-reply-quota-'))
  const file = path.join(dir, 'quota.json')
  try {
    recordComment({ bizType: 'song', bizId: 1001, title: 'Track A', cmId: 'root-1', content: '好听' }, file)
    // Main comment dedup blocks a second root comment on same song
    assert.equal(canCommentTarget({ bizType: 'song', bizId: 1001, dailyLimit: 3, dedupDays: 30 }, file).ok, false)
    // Reply quota still allows replying under that song
    assert.equal(canReplyTarget({ replyToCmId: 'sub-1', rootCmId: 'root-1', dailyReplyLimit: 2, maxTurnsPerThread: 2 }, file).ok, true)

    recordReply({ bizType: 'song', bizId: 1001, title: 'Track A', replyToCmId: 'sub-1', rootCmId: 'root-1', cmId: 'r-1', nick: '好友甲', content: '谢谢' }, file)
    // Duplicate sub comment is blocked
    assert.equal(canReplyTarget({ replyToCmId: 'sub-1', rootCmId: 'root-1', dailyReplyLimit: 2, maxTurnsPerThread: 2 }, file).ok, false)

    // Second reply in same thread allowed up to maxTurnsPerThread=2
    assert.equal(canReplyTarget({ replyToCmId: 'sub-2', rootCmId: 'root-1', dailyReplyLimit: 2, maxTurnsPerThread: 2 }, file).ok, true)
    recordReply({ bizType: 'song', bizId: 1001, title: 'Track A', replyToCmId: 'sub-2', rootCmId: 'root-1', cmId: 'r-2', nick: '好友甲', content: '同感' }, file)

    // Thread turn cap reached & daily reply limit reached
    assert.equal(canReplyTarget({ replyToCmId: 'sub-3', rootCmId: 'root-1', dailyReplyLimit: 5, maxTurnsPerThread: 2 }, file).ok, false)
    assert.equal(canReplyTarget({ replyToCmId: 'sub-4', rootCmId: 'root-2', dailyReplyLimit: 2, maxTurnsPerThread: 2 }, file).ok, false)

    const tracked = listTrackedComments(10, file)
    assert.equal(tracked.length, 1)
    assert.equal(tracked[0].cmId, 'root-1')

    const stats = todayStats(Date.now(), file)
    assert.equal(stats.commentsToday, 1)
    assert.equal(stats.repliesToday, 2)
    assert.equal(stats.totalReplied, 2)
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('extractReplyCandidates filters by whoFilter, self, repliedCmIds, and maxTurnsPerThread', () => {
  const trackedComments = [
    { bizType: 'song', bizId: 200, target: 'song:200', title: 'Storm', cmId: 'root-a', preview: '好听' },
    { bizType: 'song', bizId: 201, target: 'song:201', title: 'Sleep', cmId: 'root-b', preview: '氛围绝了' },
  ]
  const fetchedByTarget = {
    'song:200': [
      {
        id: 'root-a',
        subComments: [
          { id: 's-self', nick: '乐迷A', encryptUin: 'selfUin', content: '自言自语' },
          { id: 's-friend', nick: '好友甲', encryptUin: 'friendUin1', content: '确实很抓耳' },
          { id: 's-done', nick: '好友甲', encryptUin: 'friendUin1', content: '已回过' },
          { id: 's-stranger', nick: '路人乙', encryptUin: 'strangerUin', content: '路过' },
        ],
      },
    ],
    'song:201': [
      {
        id: 'root-b',
        subComments: [
          { id: 's-capped', nick: '好友甲', encryptUin: 'friendUin1', content: '超过轮次' },
        ],
      },
    ],
  }
  const quotaState = {
    repliedCmIds: { 's-done': '2026-12-30T00:00:00.000Z' },
    threadTurns: { 'root-b': 2 },
  }

  // mention_only matches friendUin1 only, skips self/done/stranger/capped
  const onlyFriend = extractReplyCandidates({
    trackedComments,
    fetchedByTarget,
    selfUin: 'selfUin',
    selfNick: '乐迷A',
    replyConfig: { whoFilter: 'mention_only', whitelistUins: [], maxTurnsPerThread: 2 },
    mentionConfig: { name: '好友甲', uid: 'friendUin1' },
    quotaState,
  })
  assert.deepEqual(onlyFriend.map((x) => x.replyToCmId), ['s-friend'])

  // everyone matches both friend and stranger, still skips self/done/capped
  const everyone = extractReplyCandidates({
    trackedComments,
    fetchedByTarget,
    selfUin: 'selfUin',
    selfNick: '乐迷A',
    replyConfig: { whoFilter: 'everyone', whitelistUins: [], maxTurnsPerThread: 2 },
    mentionConfig: { name: '好友甲', uid: 'friendUin1' },
    quotaState,
  })
  assert.deepEqual(everyone.map((x) => x.replyToCmId), ['s-friend', 's-stranger'])
})

test('CLI comment --reply-id respects reply.enabled and attachMentionOnReply offline', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qqm-reply-cli-'))
  try {
    // Default reply.enabled is false -> blocked
    const blocked = runCli([
      'comment', '--type', 'song', '--id', '200', '--reply-id', 'sub-1', '--content', '同感',
    ], dir)
    assert.equal(blocked.code, 1)
    assert.equal(blocked.json.ok, false)

    // Enable reply + mention, leave attachMentionOnReply=false
    runCli(['config', 'set', '--key', 'reply.enabled', '--value', 'true'], dir)
    runCli(['config', 'set', '--key', 'mention.enabled', '--value', 'true'], dir)
    runCli(['config', 'set', '--key', 'mention.name', '--value', '好友甲'], dir)
    runCli(['config', 'set', '--key', 'mention.uid', '--value', 'oKExampleEuin01'], dir)

    const dryNoAt = runCli([
      'comment', '--type', 'song', '--id', '200', '--reply-id', 'sub-1', '--root-id', 'root-1', '--content', '同感',
    ], dir)
    assert.equal(dryNoAt.code, 0)
    assert.equal(dryNoAt.json.dryRun, true)
    assert.equal(dryNoAt.json.isReply, true)
    assert.equal(dryNoAt.json.content, '同感')
    assert.deepEqual(dryNoAt.json.atList, [])

    // Enable attachMentionOnReply=true -> attaches @好友甲 + AtList
    runCli(['config', 'set', '--key', 'reply.attachMentionOnReply', '--value', 'true'], dir)
    const dryWithAt = runCli([
      'comment', '--type', 'song', '--id', '200', '--reply-id', 'sub-1', '--root-id', 'root-1', '--content', '同感',
    ], dir)
    assert.equal(dryWithAt.code, 0)
    assert.equal(dryWithAt.json.content, '@好友甲 同感')
    assert.deepEqual(dryWithAt.json.atList, [{ T: 0, S: 0, E: 3, ID: 'oKExampleEuin01' }])
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('buildSchedulePrompt includes auto-reply instructions when reply.enabled is true', () => {
  const cfg = sanitizeConfig({
    reply: {
      enabled: true,
      replyToIncoming: true,
      proactiveHotReply: true,
      whoFilter: 'mention_only',
      dailyLimit: 3,
      maxTurnsPerThread: 2,
    },
  })
  const prompt = buildSchedulePrompt(cfg)
  assert.match(prompt, /qqm replies-scan/)
  assert.match(prompt, /主动回热评/)
  assert.match(prompt, /每日回复上限 3 条/)
})
