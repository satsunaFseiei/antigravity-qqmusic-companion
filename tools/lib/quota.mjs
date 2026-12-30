import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import { quotaPath } from './paths.mjs'

const dayOf = (ms = Date.now()) => new Date(ms).toLocaleDateString('sv-SE')

function readStore(file = quotaPath) {
  try {
    const raw = JSON.parse(fs.readFileSync(file, 'utf8'))
    return {
      log: Array.isArray(raw?.log) ? raw.log : [],
      targets: raw?.targets && typeof raw.targets === 'object' ? raw.targets : {},
      replyLog: Array.isArray(raw?.replyLog) ? raw.replyLog : [],
      repliedCmIds: raw?.repliedCmIds && typeof raw.repliedCmIds === 'object' ? raw.repliedCmIds : {},
      threadTurns: raw?.threadTurns && typeof raw.threadTurns === 'object' ? raw.threadTurns : {},
    }
  } catch (e) {
    if (e.code === 'ENOENT') {
      return { log: [], targets: {}, replyLog: [], repliedCmIds: {}, threadTurns: {} }
    }
    throw e
  }
}

export function readQuotaState(file = quotaPath) {
  return readStore(file)
}

function writeStore(store, file = quotaPath) {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  const tmp = `${file}.${process.pid}.${crypto.randomUUID()}.tmp`
  try {
    fs.writeFileSync(tmp, JSON.stringify(store, null, 2) + '\n', 'utf8')
    fs.renameSync(tmp, file)
  } finally {
    fs.rmSync(tmp, { force: true })
  }
}

export function targetKey(bizType, bizId) {
  return `${String(bizType).toLowerCase()}:${Number(bizId)}`
}

export function canCommentTarget({ bizType, bizId, dailyLimit = 3, dedupDays = 30, now = Date.now() }, file = quotaPath) {
  const store = readStore(file)
  const today = dayOf(now)
  const usedToday = store.log.filter((x) => dayOf(x.at) === today).length
  if (usedToday >= dailyLimit) {
    return { ok: false, reason: `今日评论额度已用完（${usedToday}/${dailyLimit}）` }
  }
  const key = targetKey(bizType, bizId)
  const lastAt = store.targets[key]
  if (lastAt && dedupDays > 0) {
    const diffDays = (now - Date.parse(lastAt)) / 86_400_000
    if (diffDays < dedupDays) {
      return {
        ok: false,
        reason: `同一目标（${key}）在 ${dedupDays} 天去重窗口内已评论过（上次：${String(lastAt).slice(0, 10)}）`,
      }
    }
  }
  return { ok: true, usedToday, dailyLimit }
}

export function canReplyTarget({ replyToCmId, rootCmId = '', dailyReplyLimit = 3, maxTurnsPerThread = 2, now = Date.now() }, file = quotaPath) {
  const store = readStore(file)
  const targetId = String(replyToCmId || '').trim()
  if (!targetId) return { ok: false, reason: '缺少目标评论 replyToCmId' }
  const today = dayOf(now)
  const usedToday = store.replyLog.filter((x) => dayOf(x.at) === today).length
  if (usedToday >= dailyReplyLimit) {
    return { ok: false, reason: `今日自动回复额度已用完（${usedToday}/${dailyReplyLimit}）` }
  }
  if (store.repliedCmIds[targetId]) {
    return { ok: false, reason: `该条评论已回复过（${String(store.repliedCmIds[targetId]).slice(0, 10)}）` }
  }
  const threadKey = String(rootCmId || targetId).trim()
  const turns = Number(store.threadTurns[threadKey] || 0)
  if (maxTurnsPerThread > 0 && turns >= maxTurnsPerThread) {
    return { ok: false, reason: `该楼层已达到最大回复轮次（${turns}/${maxTurnsPerThread}）` }
  }
  return { ok: true, usedToday, dailyReplyLimit, turns }
}

export function recordComment({ bizType, bizId, title = '', cmId = '', content = '', now = Date.now() }, file = quotaPath) {
  const store = readStore(file)
  const at = new Date(now).toISOString()
  const key = targetKey(bizType, bizId)
  store.log.push({ at, target: key, title, cmId, preview: String(content).slice(0, 80) })
  if (store.log.length > 500) store.log = store.log.slice(-500)
  store.targets[key] = at
  writeStore(store, file)
  return { ok: true, at, target: key }
}

export function recordReply({ bizType, bizId, title = '', replyToCmId, rootCmId = '', cmId = '', nick = '', content = '', now = Date.now() }, file = quotaPath) {
  const store = readStore(file)
  const at = new Date(now).toISOString()
  const key = targetKey(bizType, bizId)
  const targetId = String(replyToCmId || '').trim()
  const threadKey = String(rootCmId || targetId).trim()
  store.replyLog.push({
    at,
    target: key,
    title,
    replyToCmId: targetId,
    rootCmId: threadKey,
    cmId: String(cmId || ''),
    nick: String(nick || ''),
    preview: String(content).slice(0, 80),
  })
  if (store.replyLog.length > 500) store.replyLog = store.replyLog.slice(-500)
  if (targetId) store.repliedCmIds[targetId] = at
  if (threadKey) store.threadTurns[threadKey] = Number(store.threadTurns[threadKey] || 0) + 1
  writeStore(store, file)
  return { ok: true, at, target: key, threadTurns: store.threadTurns[threadKey] || 0 }
}

export function listTrackedComments(limit = 20, file = quotaPath) {
  const store = readStore(file)
  const out = []
  for (let i = store.log.length - 1; i >= 0 && out.length < limit; i--) {
    const item = store.log[i]
    if (!item?.cmId || !item?.target) continue
    const [bizType, bizIdRaw] = String(item.target).split(':')
    const bizId = Number(bizIdRaw)
    if (!bizType || !Number.isInteger(bizId) || bizId <= 0) continue
    out.push({
      bizType,
      bizId,
      target: item.target,
      title: String(item.title || ''),
      cmId: String(item.cmId),
      preview: String(item.preview || ''),
      at: String(item.at || ''),
    })
  }
  return out
}

export function todayStats(now = Date.now(), file = quotaPath) {
  const store = readStore(file)
  const today = dayOf(now)
  const todays = store.log.filter((x) => dayOf(x.at) === today)
  const repliesToday = store.replyLog.filter((x) => dayOf(x.at) === today)
  return {
    today,
    commentsToday: todays.length,
    totalTargets: Object.keys(store.targets).length,
    recent: store.log.slice(-5).reverse(),
    repliesToday: repliesToday.length,
    totalReplied: Object.keys(store.repliedCmIds).length,
    recentReplies: store.replyLog.slice(-5).reverse(),
  }
}
