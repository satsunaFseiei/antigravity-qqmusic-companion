import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import { draftsPath } from './paths.mjs'

function readStore(file = draftsPath) {
  try {
    const raw = JSON.parse(fs.readFileSync(file, 'utf8'))
    if (raw && Array.isArray(raw.items)) return raw
    return { items: [] }
  } catch (e) {
    if (e.code === 'ENOENT') return { items: [] }
    throw e
  }
}

function writeStore(store, file = draftsPath) {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  const tmp = `${file}.${process.pid}.${crypto.randomUUID()}.tmp`
  try {
    fs.writeFileSync(tmp, JSON.stringify(store, null, 2) + '\n', 'utf8')
    fs.renameSync(tmp, file)
  } finally {
    fs.rmSync(tmp, { force: true })
  }
}

export function listDrafts(file = draftsPath) {
  return readStore(file).items
}

export function addDraft(entry, file = draftsPath) {
  const store = readStore(file)
  const item = {
    id: entry.id || crypto.randomBytes(6).toString('hex'),
    createdAt: entry.createdAt || new Date().toISOString(),
    bizType: String(entry.bizType || 'song'),
    bizId: Number(entry.bizId),
    mid: String(entry.mid || ''),
    title: String(entry.title || ''),
    artist: String(entry.artist || ''),
    h5Url: String(entry.h5Url || ''),
    replyId: String(entry.replyId || ''),
    content: String(entry.content || '').trim(),
    reason: String(entry.reason || '').trim(),
    musicid: Number(entry.musicid || 0),
  }
  if (!Number.isInteger(item.bizId) || item.bizId <= 0) {
    throw new Error('草稿需要有效的数字 bizId')
  }
  if (!item.content) {
    throw new Error('草稿评论内容不能为空')
  }
  store.items.push(item)
  writeStore(store, file)
  return item
}

export function editDraft(id, patch, file = draftsPath) {
  const store = readStore(file)
  const idx = store.items.findIndex((x) => x.id === id)
  if (idx === -1) return null
  const cur = store.items[idx]
  if (typeof patch.content === 'string') {
    const trimmed = patch.content.trim()
    if (!trimmed) throw new Error('评论内容不能为空')
    cur.content = trimmed
  }
  if (typeof patch.reason === 'string') cur.reason = patch.reason.trim()
  cur.updatedAt = new Date().toISOString()
  writeStore(store, file)
  return cur
}

export function takeDraft(id, file = draftsPath) {
  const store = readStore(file)
  const idx = store.items.findIndex((x) => x.id === id)
  if (idx === -1) return null
  const [item] = store.items.splice(idx, 1)
  writeStore(store, file)
  return item
}

export function dropDraft(id, file = draftsPath) {
  return Boolean(takeDraft(id, file))
}

export function putBackDraft(item, file = draftsPath) {
  if (!item || !item.id) return false
  const store = readStore(file)
  if (store.items.some((x) => x.id === item.id)) return true
  store.items.unshift(item)
  writeStore(store, file)
  return true
}
