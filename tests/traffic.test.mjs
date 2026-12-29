import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createTrafficGuard, TrafficError } from '../tools/lib/traffic.mjs'

function makeTmpDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'qqm-traffic-test-'))
}

test('enforces read/write budgets, cooldown, and duplicate write block', async () => {
  const dir = makeTmpDir()
  let clock = 1_700_000_000_000
  const guard = createTrafficGuard({
    directory: dir,
    now: () => clock,
    sleep: async (ms) => { clock += ms },
    settings: () => ({
      minGapMs: 1000,
      readHourly: 2,
      readDaily: 2,
      writeHourly: 2,
      writeDaily: 2,
      writeGapSec: 60,
    }),
  })

  try {
    await guard.runGuarded({ kind: 'read', accountKey: 'a', fn: async () => ({ ok: true }) })
    clock += 1000
    await guard.runGuarded({ kind: 'read', accountKey: 'a', fn: async () => ({ ok: true }) })
    await assert.rejects(
      () => guard.runGuarded({ kind: 'read', accountKey: 'a', fn: async () => ({ ok: true }) }),
      (e) => e instanceof TrafficError && e.code === 'QQM_READ_BUDGET',
    )

    await guard.runGuarded({ kind: 'write', accountKey: 'a', opKey: 'cmt:1', fn: async () => ({ ok: true, cmId: 'c1' }) })
    await assert.rejects(
      () => guard.runGuarded({ kind: 'write', accountKey: 'a', opKey: 'cmt:1', fn: async () => ({ ok: true }) }),
      (e) => e instanceof TrafficError && e.code === 'QQM_DUPLICATE_WRITE',
    )
    await assert.rejects(
      () => guard.runGuarded({ kind: 'write', accountKey: 'a', opKey: 'cmt:2', fn: async () => ({ ok: true }) }),
      (e) => e instanceof TrafficError && e.code === 'QQM_WRITE_COOLDOWN',
    )
    clock += 61_000
    await guard.runGuarded({ kind: 'write', accountKey: 'a', opKey: 'cmt:2', fn: async () => ({ ok: true, cmId: 'c2' }) })
    clock += 61_000
    await assert.rejects(
      () => guard.runGuarded({ kind: 'write', accountKey: 'a', opKey: 'cmt:3', fn: async () => ({ ok: true }) }),
      (e) => e instanceof TrafficError && e.code === 'QQM_WRITE_BUDGET',
    )
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('trips rate-limit backoff and verifyUrl manual lock, then resumes cleanly', async () => {
  const dir = makeTmpDir()
  let clock = 1_700_000_000_000
  const guard = createTrafficGuard({
    directory: dir,
    now: () => clock,
    sleep: async () => {},
    settings: () => ({
      minGapMs: 1000,
      readHourly: 100,
      readDaily: 100,
      writeHourly: 5,
      writeDaily: 5,
      writeGapSec: 60,
    }),
  })

  try {
    await assert.rejects(
      () => guard.runGuarded({ kind: 'read', accountKey: 'u1', fn: async () => ({ ok: false, rateLimited: true, msg: '429' }) }),
      (e) => e instanceof TrafficError && e.code === 'QQM_RATE_LIMITED',
    )
    const st1 = guard.status('u1')
    assert.equal(st1.paused, true)
    assert.equal(st1.backoffLevel, 1)

    await assert.rejects(
      () => guard.runGuarded({ kind: 'read', accountKey: 'u1', fn: async () => ({ ok: true }) }),
      (e) => e instanceof TrafficError && e.code === 'QQM_TRAFFIC_PAUSED',
    )

    clock += 6 * 60_000
    await assert.rejects(
      () => guard.runGuarded({
        kind: 'write',
        accountKey: 'u1',
        opKey: 'cmt:verify',
        fn: async () => ({ ok: false, needManual: true, verifyUrl: 'https://y.qq.com/verify/demo', msg: '需要安全验证' }),
      }),
      (e) => e instanceof TrafficError && e.code === 'QQM_MANUAL_LOCK' && e.manual === true && e.verifyUrl.includes('verify/demo'),
    )
    assert.equal(guard.status('u1').manualLock, true)

    await guard.resume('u1')
    assert.equal(guard.status('u1').manualLock, false)
    assert.equal(guard.status('u1').paused, false)
    const res = await guard.runGuarded({ kind: 'read', accountKey: 'u1', fn: async () => ({ ok: true, value: 42 }) })
    assert.equal(res.value, 42)
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})
