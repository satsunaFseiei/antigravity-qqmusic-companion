import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import { dataDir } from './paths.mjs'
import { riskSettings } from './config.mjs'

const BACKOFF_MINUTES = [5, 10, 20, 30]
const digest = (value) => crypto.createHash('sha256').update(String(value)).digest('hex')

export class TrafficError extends Error {
  constructor(message, { code = 'QQM_TRAFFIC_PAUSED', manual = false, verifyUrl = '' } = {}) {
    super(message)
    this.name = 'TrafficError'
    this.code = code
    this.manual = manual
    this.verifyUrl = verifyUrl
  }
}

export function createTrafficGuard({
  directory = dataDir,
  settings = riskSettings,
  now = Date.now,
  sleep = delay,
} = {}) {
  const stateFile = path.join(directory, 'traffic-state.json')
  const lockFile = stateFile + '.lock'

  function readState() {
    try {
      const s = JSON.parse(fs.readFileSync(stateFile, 'utf8'))
      if (!s || typeof s !== 'object') throw Error('invalid state')
      return s
    } catch (e) {
      if (e.code === 'ENOENT') return {}
      throw new TrafficError('请求保护状态文件损坏，请检查 traffic-state.json；已停止请求')
    }
  }

  async function locked(fn) {
    fs.mkdirSync(directory, { recursive: true })
    const deadline = Date.now() + 10_000
    let fd
    while (fd === undefined) {
      try {
        fd = fs.openSync(lockFile, 'wx')
        fs.writeFileSync(fd, JSON.stringify({ pid: process.pid }))
      } catch (e) {
        if (e.code !== 'EEXIST') throw e
        try {
          const age = Date.now() - fs.statSync(lockFile).mtimeMs
          let pid
          try { pid = JSON.parse(fs.readFileSync(lockFile, 'utf8')).pid } catch {}
          let dead = false
          if (Number.isInteger(pid) && pid > 0) {
            try { process.kill(pid, 0) } catch (x) { dead = x.code === 'ESRCH' }
          }
          if (dead || (!pid && age > 10_000)) {
            fs.unlinkSync(lockFile)
            continue
          }
        } catch {}
        if (Date.now() >= deadline) throw new TrafficError('请求保护锁繁忙，本次停止；请稍后再试')
        await delay(25)
      }
    }
    try {
      const s = readState()
      const result = fn(s)
      const temp = `${stateFile}.${process.pid}.${Date.now()}.tmp`
      try {
        fs.writeFileSync(temp, JSON.stringify(s, null, 2) + '\n', 'utf8')
        fs.renameSync(temp, stateFile)
      } finally {
        fs.rmSync(temp, { force: true })
      }
      return result
    } finally {
      try { fs.closeSync(fd) } catch {}
      try { fs.unlinkSync(lockFile) } catch {}
    }
  }

  function ensureNotBlocked(s, accountKey, timestamp) {
    if (s.manual?.[accountKey]) {
      const info = s.manual[accountKey]
      const extra = info.verifyUrl ? `（验证链接：${info.verifyUrl}）` : ''
      throw new TrafficError(
        `账号触发安全校验或人工限制，已锁停：${info.reason || '需人工处理'}${extra}。处理完成后运行 traffic resume --go`,
        { code: 'QQM_MANUAL_LOCK', manual: true, verifyUrl: info.verifyUrl || '' },
      )
    }
    if (Number(s.until ?? 0) > timestamp) {
      throw new TrafficError(
        `请求已因风控暂停至 ${new Date(s.until).toLocaleString('sv-SE')}（${s.reason ?? '平台限流'}）`,
        { code: 'QQM_TRAFFIC_PAUSED' },
      )
    }
  }

  function accountBucket(s, accountKey, timestamp) {
    s.accounts ??= {}
    s.operations ??= {}
    const a = s.accounts[accountKey] ??= {}
    const date = new Date(timestamp).toLocaleDateString('sv-SE')
    if (a.date !== date) {
      a.date = date
      a.readDay = 0
      a.writeDay = 0
    }
    if (!a.hourAt || timestamp - a.hourAt >= 3_600_000) {
      a.hourAt = timestamp
      a.readHour = 0
      a.writeHour = 0
    }
    for (const [k, item] of Object.entries(s.operations)) {
      if (item.status === 'done' && timestamp - Number(item.at || 0) > 86_400_000) {
        delete s.operations[k]
      }
    }
    return a
  }

  async function runGuarded({ kind = 'read', accountKey = 'anonymous', opKey = '', fn }) {
    const writing = kind === 'write'
    const cfg = settings()
    const acct = String(accountKey || 'anonymous')
    const opId = writing ? `${digest(acct).slice(0, 12)}:${digest(opKey || String(now())).slice(0, 24)}` : null
    const timestamp = now()

    const reservation = await locked((s) => {
      ensureNotBlocked(s, acct, timestamp)
      const a = accountBucket(s, acct, timestamp)
      if (writing) {
        if (s.operations[opId] && s.operations[opId].status !== 'failed_retryable') {
          throw new TrafficError(`相同写操作已提交或结果待核查，禁止重复发送（${opId}）`, { code: 'QQM_DUPLICATE_WRITE' })
        }
        if (a.lastWrite && timestamp - a.lastWrite < cfg.writeGapSec * 1000) {
          const waitSec = Math.ceil((a.lastWrite + cfg.writeGapSec * 1000 - timestamp) / 1000)
          throw new TrafficError(`写操作冷却中，还需等待 ${waitSec} 秒`, { code: 'QQM_WRITE_COOLDOWN' })
        }
        if ((a.writeHour ?? 0) >= cfg.writeHourly || (a.writeDay ?? 0) >= cfg.writeDaily) {
          throw new TrafficError('已达到本地写操作配额上限，本次不发送', { code: 'QQM_WRITE_BUDGET' })
        }
      } else {
        if ((a.readHour ?? 0) >= cfg.readHourly || (a.readDay ?? 0) >= cfg.readDaily) {
          throw new TrafficError('已达到本地读取配额上限，请等待下一窗口恢复', { code: 'QQM_READ_BUDGET' })
        }
      }
      const slot = Math.max(timestamp, Number(s.nextAt ?? 0))
      if (slot - timestamp > 30_000) {
        throw new TrafficError('请求队列已满，本次停止')
      }
      s.nextAt = slot + cfg.minGapMs
      if (writing) {
        a.writeHour = (a.writeHour ?? 0) + 1
        a.writeDay = (a.writeDay ?? 0) + 1
        a.lastWrite = timestamp
        s.operations[opId] = { at: timestamp, status: 'pending' }
      } else {
        a.readHour = (a.readHour ?? 0) + 1
        a.readDay = (a.readDay ?? 0) + 1
      }
      return { slot, opId }
    })

    const waitMs = Math.max(0, reservation.slot - now())
    if (waitMs > 0) await sleep(waitMs)

    let result
    try {
      result = await fn()
    } catch (err) {
      if (writing) {
        await locked((s) => {
          s.operations ??= {}
          s.operations[reservation.opId] = { at: now(), status: 'unknown', error: String(err?.message ?? err).slice(0, 200) }
        })
      }
      throw err
    }

    if (result && (result.needManual || result.verifyUrl)) {
      const verifyUrl = String(result.verifyUrl || '')
      const reason = String(result.msg || result.error || '平台要求安全验证')
      await locked((s) => {
        s.manual ??= {}
        s.manual[acct] = { at: now(), reason, verifyUrl }
        if (writing) {
          s.operations[reservation.opId] = { at: now(), status: 'failed_retryable', reason: 'needManual' }
        }
      })
      throw new TrafficError(
        `平台要求安全验证，已立即停止并锁定账号：${reason}${verifyUrl ? `（${verifyUrl}）` : ''}`,
        { code: 'QQM_MANUAL_LOCK', manual: true, verifyUrl },
      )
    }

    if (result && result.rateLimited) {
      const backoffMin = await locked((s) => {
        const level = Math.min(BACKOFF_MINUTES.length - 1, Number(s.backoffLevel ?? 0))
        const mins = BACKOFF_MINUTES[level]
        s.backoffLevel = level + 1
        s.until = now() + mins * 60_000
        s.reason = String(result.msg || result.error || '触发平台限流')
        if (writing) {
          s.operations[reservation.opId] = { at: now(), status: 'failed_retryable', reason: 'rateLimited' }
        }
        return mins
      })
      throw new TrafficError(`触发平台限流，已全局暂停 ${backoffMin} 分钟：${result.msg || result.error || ''}`, {
        code: 'QQM_RATE_LIMITED',
      })
    }

    await locked((s) => {
      if (s.backoffLevel) s.backoffLevel = 0
      if (writing) {
        if (result?.ok) {
          s.operations[reservation.opId] = { at: now(), status: 'done', cmId: result.cmId || '' }
        } else {
          s.operations[reservation.opId] = { at: now(), status: 'failed_retryable', error: String(result?.msg || result?.error || '').slice(0, 200) }
        }
      }
    })

    return result
  }

  function status(accountKey = 'anonymous') {
    const s = (() => {
      try { return readState() } catch { return {} }
    })()
    const timestamp = now()
    const acct = String(accountKey || 'anonymous')
    const a = s.accounts?.[acct] ?? {}
    const today = new Date(timestamp).toLocaleDateString('sv-SE')
    const isToday = a.date === today
    const hourValid = a.hourAt && timestamp - a.hourAt < 3_600_000
    const manual = s.manual?.[acct] || null
    const pausedUntil = Number(s.until ?? 0) > timestamp ? Number(s.until) : 0
    return {
      ok: true,
      paused: Boolean(pausedUntil),
      pausedUntil: pausedUntil ? new Date(pausedUntil).toISOString() : null,
      pauseReason: pausedUntil ? (s.reason || '平台限流') : null,
      manualLock: Boolean(manual),
      manual,
      backoffLevel: Number(s.backoffLevel ?? 0),
      readToday: isToday ? Number(a.readDay ?? 0) : 0,
      writeToday: isToday ? Number(a.writeDay ?? 0) : 0,
      readHour: hourValid ? Number(a.readHour ?? 0) : 0,
      writeHour: hourValid ? Number(a.writeHour ?? 0) : 0,
      lastWriteAt: a.lastWrite ? new Date(a.lastWrite).toISOString() : null,
      limits: settings(),
    }
  }

  async function resume(accountKey = '') {
    return locked((s) => {
      s.until = 0
      s.reason = ''
      s.backoffLevel = 0
      if (accountKey) {
        if (s.manual) delete s.manual[accountKey]
      } else {
        s.manual = {}
      }
      return { ok: true, resumed: true }
    })
  }

  return { runGuarded, status, resume }
}

export const defaultTrafficGuard = createTrafficGuard()
