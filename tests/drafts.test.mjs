import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { addDraft, dropDraft, editDraft, listDrafts, putBackDraft, takeDraft } from '../tools/lib/drafts.mjs'
import { canCommentTarget, recordComment, todayStats } from '../tools/lib/quota.mjs'

test('draft CRUD and putBack rollback preserve content', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qqm-drafts-test-'))
  const file = path.join(dir, 'pending-comments.json')
  try {
    assert.deepEqual(listDrafts(file), [])
    const d1 = addDraft({ bizType: 'album', bizId: 8217, title: '范特西', artist: '周杰伦', content: '编曲层次太顶了', reason: '经典整专' }, file)
    const d2 = addDraft({ bizType: 'song', bizId: 97773, title: '晴天', artist: '周杰伦', content: '前奏一响就回到夏天' }, file)
    assert.equal(listDrafts(file).length, 2)

    const edited = editDraft(d1.id, { content: '重新听一遍还是会被打动' }, file)
    assert.equal(edited.content, '重新听一遍还是会被打动')

    const taken = takeDraft(d1.id, file)
    assert.equal(listDrafts(file).length, 1)

    putBackDraft(taken, file)
    assert.equal(listDrafts(file).length, 2)
    assert.equal(listDrafts(file)[0].id, d1.id)

    assert.equal(dropDraft(d2.id, file), true)
    assert.equal(dropDraft('missing-id', file), false)
    assert.equal(listDrafts(file).length, 1)
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('quota enforces daily limit and 30-day same-target dedup', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qqm-quota-test-'))
  const file = path.join(dir, 'quota.json')
  const now = Date.parse('2026-12-29T12:00:00+08:00')
  try {
    assert.equal(canCommentTarget({ bizType: 'album', bizId: 8217, dailyLimit: 2, dedupDays: 30, now }, file).ok, true)
    recordComment({ bizType: 'album', bizId: 8217, title: '范特西', cmId: '1', content: 'hi', now }, file)

    assert.equal(canCommentTarget({ bizType: 'album', bizId: 8217, dailyLimit: 2, dedupDays: 30, now: now + 5 * 86_400_000 }, file).ok, false)
    assert.equal(canCommentTarget({ bizType: 'album', bizId: 8217, dailyLimit: 2, dedupDays: 30, now: now + 31 * 86_400_000 }, file).ok, true)

    recordComment({ bizType: 'song', bizId: 1001, title: 'A', cmId: '2', content: 'ok', now }, file)
    assert.equal(canCommentTarget({ bizType: 'song', bizId: 1002, dailyLimit: 2, dedupDays: 30, now }, file).ok, false)
    assert.equal(todayStats(now, file).commentsToday, 2)
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})
