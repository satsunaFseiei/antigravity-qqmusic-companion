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
    }
  } catch (e) {
    if (e.code === 'ENOENT') return { log: [], targets: {} }
    throw e
  }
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

export function todayStats(now = Date.now(), file = quotaPath) {
  const store = readStore(file)
  const today = dayOf(now)
  const todays = store.log.filter((x) => dayOf(x.at) === today)
  return {
    today,
    commentsToday: todays.length,
    totalTargets: Object.keys(store.targets).length,
    recent: store.log.slice(-5).reverse(),
  }
}
