#!/usr/bin/env node
/**
 * qqm.mjs — Antigravity qqmusic-companion 统一命令行工具
 *
 *   deps [--verify]
 *   login start --type qq|wx|mobile [--with-data-url]
 *   login poll --id <id> [--timeout 25]
 *   login cancel --id <id>
 *   whoami [--refresh]
 *   search --type album|song|songlist|singer --keyword <kw> [--num 10] [--page 1]
 *   album --id <mid_or_id> [--songs 20]
 *   song --id <mid_or_id> [--no-lyric]
 *   recommend --kind home|guess|radar|newsong|songlist [--num 15]
 *   taste [--num 15]
 *   comments --type song|album|playlist --id <bizId> [--kind hot|new|recommend] [--num 15] [--page 1]
 *   comment --type song|album|playlist --id <bizId> --content <text> [--reply-id <id>] [--title <t>] [--artist <a>] [--mid <mid>] [--reason <r>] [--go] [--force-direct]
 *   draft list | add ... | edit <id> --content <text> | approve <id> [--content <text>] | drop <id>
 *   diary append --kind public|private --text <text> | read --kind public|private [--tail 2000]
 *   config get | set --key <dot.path> --value <val>
 *   traffic status | resume --go
 */
import fs from 'node:fs'
import path from 'node:path'
import {
  configPath,
  credentialsPath,
  dataDir,
  diaryPrivatePath,
  diaryPublicPath,
  logPath,
} from './lib/paths.mjs'
import { applyMention, buildAtList, readConfig, sanitizeConfig, setConfigKey, summarizeMentionAlbums, writeConfig } from './lib/config.mjs'
import { getScheduleMeta, syncScheduleSidecar } from './lib/schedule.mjs'
import { fetchMentionAlbumsPaginated, parseCacheLimit } from './lib/mention-sync.mjs'
import { resolvePythonBridge } from './lib/runtime.mjs'
import { PLUGIN_ROOT, runBridge } from './lib/bridge.mjs'
import { defaultTrafficGuard, TrafficError } from './lib/traffic.mjs'
import { canCommentTarget, recordComment, todayStats } from './lib/quota.mjs'
import { resolveShareLink } from './lib/share-link.mjs'

function parseArgs(argv) {
  const pos = []
  const flags = {}
  for (let i = 0; i < argv.length; i++) {
    const tok = argv[i]
    if (tok.startsWith('--')) {
      const eq = tok.indexOf('=')
      if (eq !== -1) {
        flags[tok.slice(2, eq)] = tok.slice(eq + 1)
      } else {
        const key = tok.slice(2)
        const next = argv[i + 1]
        if (next !== undefined && !next.startsWith('--')) {
          flags[key] = next
          i++
        } else {
          flags[key] = true
        }
      }
    } else {
      pos.push(tok)
    }
  }
  return { pos, flags }
}

function out(obj, exitCode = 0) {
  process.stdout.write(JSON.stringify(obj, null, 2) + '\n')
  if (exitCode) process.exitCode = exitCode
}

function appendLog(entry) {
  try {
    fs.mkdirSync(path.dirname(logPath), { recursive: true })
    fs.appendFileSync(logPath, JSON.stringify({ at: new Date().toISOString(), ...entry }) + '\n', 'utf8')
  } catch {}
}

function currentAccountKey() {
  try {
    const raw = JSON.parse(fs.readFileSync(credentialsPath, 'utf8'))
    if (raw?.musicid) return `qqm:${raw.musicid}`
  } catch {}
  const cfg = readConfig()
  if (cfg.self?.musicid) return `qqm:${cfg.self.musicid}`
  return 'anonymous'
}

function inferH5Url(bizType, bizId, mid = '', explicitUrl = '') {
  if (explicitUrl) return String(explicitUrl)
  if (mid) {
    if (bizType === 'album') return `https://i2.y.qq.com/a/album/${mid}`
    if (bizType === 'song') return `https://i2.y.qq.com/a/song/${mid}`
  }
  if (bizType === 'playlist' && bizId) return `https://i2.y.qq.com/a/playlist/${bizId}`
  return ''
}

async function postCommentDirect({ bizType, bizId, content, replyId = '', atList = [], title = '', acct }) {
  const opKey = `comment:${bizType}:${bizId}:${replyId}:${content}`
  const res = await defaultTrafficGuard.runGuarded({
    kind: 'write',
    accountKey: acct,
    opKey,
    fn: () => {
      const args = ['--biz-type', bizType, '--biz-id', String(bizId), '--content', content]
      if (replyId) args.push('--reply-id', replyId)
      if (Array.isArray(atList) && atList.length > 0) args.push('--at-list', JSON.stringify(atList))
      return runBridge('comment-post', args)
    },
  })
  if (res.ok) {
    recordComment({ bizType, bizId, title, cmId: res.cmId || '', content })
    appendLog({ kind: 'comment-sent', target: `${bizType}:${bizId}`, title, cmId: res.cmId || '', note: content.slice(0, 60) })
  } else {
    appendLog({ kind: 'comment-failed', target: `${bizType}:${bizId}`, title, note: String(res.msg || res.error || '').slice(0, 120) })
  }
  return res
}

async function cmdDeps(flags) {
  const items = [
    { name: 'Node 运行时', ok: true, detail: `${process.version} (${process.execPath})` },
  ]
  const bridgeInfo = resolvePythonBridge(PLUGIN_ROOT)
  items.push({
    name: 'Python 桥接模式',
    ok: fs.existsSync(bridgeInfo.script),
    detail: `${bridgeInfo.mode} · ${bridgeInfo.command}`,
  })
  const py = await runBridge('deps', flags.verify ? ['--verify'] : [])
  if (py.ok) {
    items.push({ name: 'qqmusic-api-python', ok: true, detail: `v${py.qqmusicApiVersion} (Python ${py.python})` })
    const cred = py.credential || {}
    if (cred.present && cred.valid) {
      const label = py.verified?.name
        ? `已登录：${py.verified.name}（musicid ${py.verified.musicid}）`
        : `已保存凭据（musicid ${cred.musicid || '未知'}${cred.expired ? ' · 需刷新或重扫' : ''}）`
      items.push({ name: 'QQ音乐登录态', ok: !cred.expired, detail: label })
    } else {
      items.push({ name: 'QQ音乐登录态', ok: false, detail: '尚未扫码登录（运行 login start --type qq|wx|mobile）' })
    }
  } else {
    items.push({ name: 'qqmusic-api-python', ok: false, detail: py.error || '桥接调用失败' })
  }
  try {
    fs.mkdirSync(dataDir, { recursive: true })
    items.push({ name: '数据目录', ok: true, detail: dataDir })
  } catch (e) {
    items.push({ name: '数据目录', ok: false, detail: e.message })
  }
  const runtimeOk = items.filter((i) => i.name !== 'QQ音乐登录态').every((i) => i.ok)
  out({ ok: items.every((i) => i.ok), runtimeOk, configPath, dataDir, account: py.verified || null, items })
}

async function main() {
  const { pos, flags } = parseArgs(process.argv.slice(2))
  const cmd = pos[0] || 'help'
  const acct = currentAccountKey()

  try {
    if (cmd === 'deps') {
      await cmdDeps(flags)
      return
    }

    if (cmd === 'login') {
      const sub = pos[1] || 'start'
      if (sub === 'start') {
        const type = String(flags.type || 'qq').toLowerCase()
        const args = ['--type', type]
        if (flags['with-data-url']) args.push('--with-data-url')
        const res = await runBridge('qr-start', args)
        out(res, res.ok ? 0 : 1)
        return
      }
      if (sub === 'poll') {
        const id = String(flags.id || pos[2] || '').trim()
        if (!id) { out({ ok: false, error: '请提供 --id' }, 1); return }
        const cfg = readConfig()
        const args = ['--id', id, '--timeout', String(flags.timeout || 25)]
        const res = await runBridge('qr-poll', args, { timeoutMs: 45_000 })
        if (res.status === 'success' && res.account) {
          writeConfig({ ...cfg, self: res.account })
          appendLog({ kind: 'login-success', note: `${res.account.name} (${res.account.musicid})` })
        }
        out(res, res.ok ? 0 : 1)
        return
      }
      if (sub === 'cancel') {
        const id = String(flags.id || pos[2] || '').trim()
        if (!id) { out({ ok: false, error: '请提供 --id' }, 1); return }
        const res = await runBridge('qr-cancel', ['--id', id])
        out(res, res.ok ? 0 : 1)
        return
      }
      out({ ok: false, error: `未知 login 子命令：${sub}` }, 1)
      return
    }

    if (cmd === 'resolve-link') {
      const text = String(flags.text || pos.slice(1).join(' ') || '').trim()
      if (!text) { out({ ok: false, error: '请提供分享链接或完整分享文本' }, 1); return }
      const resolved = await resolveShareLink(text)
      if (!resolved.ok) { out(resolved, 1); return }
      let name = ''
      let avatar = ''
      try {
        const info = await defaultTrafficGuard.runGuarded({
          kind: 'read',
          accountKey: acct,
          fn: () => runBridge('user-info', ['--euin', resolved.encryptUin]),
        })
        if (info?.ok && info.user) {
          name = info.user.name || ''
          avatar = info.user.avatar || ''
        }
      } catch {}
      out({ ...resolved, name, avatar })
      return
    }

    if (cmd === 'user-albums') {
      const cfg = readConfig()
      const firstUid = String(cfg.mention?.uid || '').split(/[,，\s]+/).map((s) => s.trim()).filter(Boolean)[0] || ''
      const euin = String(flags.euin || pos[1] || firstUid).trim()
      if (!euin) { out({ ok: false, error: '请提供 --euin（或先在配置里设置 mention.uid）' }, 1); return }
      const page = String(flags.page || 1)
      const num = String(flags.num || 30)
      const res = await defaultTrafficGuard.runGuarded({
        kind: 'read',
        accountKey: acct,
        fn: () => runBridge('user-albums', ['--euin', euin, '--page', page, '--num', num]),
      })
      out(res, res.ok ? 0 : 1)
      return
    }

    if (cmd === 'mention-sync') {
      const cfg = readConfig()
      const firstUid = String(cfg.mention?.uid || '').split(/[,，\s]+/).map((s) => s.trim()).filter(Boolean)[0] || ''
      const euin = String(flags.euin || pos[1] || firstUid).trim()
      if (!euin) { out({ ok: false, error: '请提供 --euin（或先在配置里设置 mention.uid）' }, 1); return }
      const limit = parseCacheLimit(flags.limit ?? flags.num, cfg.mention?.taste?.cacheLimit ?? 30)
      const res = await fetchMentionAlbumsPaginated({
        euin,
        limit,
        accountKey: acct,
        runBridge,
        trafficGuard: defaultTrafficGuard,
      })
      if (!res.ok) { out(res, 1); return }
      const prevTotal = cfg.mention?.taste?.favAlbumTotal || 0
      const totalToSave = limit === 0 ? prevTotal : (res.total || prevTotal)
      const nextTaste = summarizeMentionAlbums(res.albums || [], totalToSave, cfg.mention?.taste || {}, limit)
      const next = sanitizeConfig({
        ...cfg,
        mention: { ...(cfg.mention || {}), taste: nextTaste },
      })
      writeConfig(next)
      appendLog({
        kind: 'mention-taste-synced',
        note: `${next.mention.name || euin} · ${nextTaste.favAlbumTotal} 张收藏（缓存 ${nextTaste.favAlbumsSample.length} 张）`,
      })
      out({
        ok: true,
        encryptUin: euin,
        limit,
        total: nextTaste.favAlbumTotal,
        syncedCount: nextTaste.favAlbumsSample.length,
        pagesFetched: res.pagesFetched,
        partialWarning: res.partialWarning || null,
        taste: nextTaste,
      })
      return
    }

    if (cmd === 'schedule') {
      const sub = pos[1] || 'show'
      const cfg = readConfig()
      if (sub === 'show') {
        out({ ok: true, schedule: cfg.schedule, meta: getScheduleMeta(cfg) })
        return
      }
      if (sub === 'sync') {
        const meta = syncScheduleSidecar(cfg)
        appendLog({ kind: 'schedule-saved', note: `${meta.daysLabel} ${meta.times.join(',')} (${cfg.schedule?.mode || 'discover_new'})` })
        out({ ok: true, schedule: cfg.schedule, meta })
        return
      }
      out({ ok: false, error: `未知 schedule 子命令：${sub}` }, 1)
      return
    }

    if (cmd === 'whoami') {
      const res = await defaultTrafficGuard.runGuarded({
        kind: 'read',
        accountKey: acct,
        fn: () => runBridge('whoami', flags.refresh ? ['--refresh'] : []),
      })
      if (res.ok && res.account) {
        const cfg = readConfig()
        writeConfig({ ...cfg, self: res.account })
      }
      out(res, res.ok ? 0 : 1)
      return
    }

    if (cmd === 'search') {
      const keyword = String(flags.keyword || pos[1] || '').trim()
      if (!keyword) { out({ ok: false, error: '请提供 --keyword' }, 1); return }
      const type = String(flags.type || 'album')
      const num = String(flags.num || 10)
      const page = String(flags.page || 1)
      const res = await defaultTrafficGuard.runGuarded({
        kind: 'read',
        accountKey: acct,
        fn: () => runBridge('search', ['--type', type, '--keyword', keyword, '--num', num, '--page', page]),
      })
      out(res, res.ok ? 0 : 1)
      return
    }

    if (cmd === 'album') {
      const id = String(flags.id || pos[1] || '').trim()
      if (!id) { out({ ok: false, error: '请提供专辑 --id（mid 或数字 id）' }, 1); return }
      const songs = String(flags.songs || 20)
      const res = await defaultTrafficGuard.runGuarded({
        kind: 'read',
        accountKey: acct,
        fn: () => runBridge('album-detail', ['--id', id, '--songs', songs]),
      })
      out(res, res.ok ? 0 : 1)
      return
    }

    if (cmd === 'song') {
      const id = String(flags.id || pos[1] || '').trim()
      if (!id) { out({ ok: false, error: '请提供歌曲 --id（mid 或数字 id）' }, 1); return }
      const args = ['--id', id]
      if (flags['no-lyric']) args.push('--no-lyric')
      const res = await defaultTrafficGuard.runGuarded({
        kind: 'read',
        accountKey: acct,
        fn: () => runBridge('song-detail', args),
      })
      out(res, res.ok ? 0 : 1)
      return
    }

    if (cmd === 'recommend') {
      const kind = String(flags.kind || pos[1] || 'guess')
      const num = String(flags.num || 15)
      const res = await defaultTrafficGuard.runGuarded({
        kind: 'read',
        accountKey: acct,
        fn: () => runBridge('recommend', ['--kind', kind, '--num', num]),
      })
      out(res, res.ok ? 0 : 1)
      return
    }

    if (cmd === 'taste') {
      const num = String(flags.num || 15)
      const res = await defaultTrafficGuard.runGuarded({
        kind: 'read',
        accountKey: acct,
        fn: () => runBridge('taste', ['--num', num]),
      })
      out(res, res.ok ? 0 : 1)
      return
    }

    if (cmd === 'comments') {
      const bizId = String(flags.id || '').trim()
      if (!bizId) { out({ ok: false, error: '请提供 --id（数字 bizId）' }, 1); return }
      const bizType = String(flags.type || 'song')
      const kind = String(flags.kind || 'hot')
      const num = String(flags.num || 15)
      const page = String(flags.page || 1)
      const res = await defaultTrafficGuard.runGuarded({
        kind: 'read',
        accountKey: acct,
        fn: () => runBridge('comments', ['--biz-type', bizType, '--biz-id', bizId, '--kind', kind, '--num', num, '--page', page]),
      })
      out(res, res.ok ? 0 : 1)
      return
    }

    if (cmd === 'comment') {
      const cfg = readConfig()
      if (cfg.comment?.enabled === false && !flags['force-direct']) {
        out({ ok: false, error: '评论功能已在配置中关闭（comment.enabled=false）' }, 1)
        return
      }
      const bizType = String(flags.type || 'song').toLowerCase()
      const bizId = Number(flags.id)
      const rawContent = String(flags.content || '').trim()
      const replyId = String(flags['reply-id'] || '')
      if (!Number.isInteger(bizId) || bizId <= 0) { out({ ok: false, error: '请提供有效的数字 --id' }, 1); return }
      if (!rawContent) { out({ ok: false, error: '请提供 --content 评论内容' }, 1); return }
      const content = flags['no-mention'] ? rawContent : applyMention(rawContent, cfg.mention)
      const atList = flags['no-mention'] ? [] : buildAtList(content, cfg.mention)

      const quotaCheck = canCommentTarget({
        bizType,
        bizId,
        dailyLimit: Number(cfg.comment?.dailyLimit ?? 3),
        dedupDays: Number(cfg.comment?.dedupDays ?? 30),
      })
      if (!quotaCheck.ok && !flags['ignore-quota']) {
        out({ ok: false, skipped: true, reason: quotaCheck.reason }, 1)
        return
      }

      if (!flags.go) {
        out({
          ok: true,
          dryRun: true,
          bizType,
          bizId,
          content,
          atList,
          message: '干跑预览（未实际发送）。确认发送请加 --go。',
        })
        return
      }

      const res = await postCommentDirect({ bizType, bizId, content, replyId, atList, title: flags.title || '', acct })
      out(res, res.ok ? 0 : 1)
      return
    }

    if (cmd === 'diary') {
      const sub = pos[1] || 'read'
      const kind = String(flags.kind || 'public') === 'private' ? 'private' : 'public'
      const file = kind === 'private' ? diaryPrivatePath : diaryPublicPath
      if (sub === 'append') {
        const text = String(flags.text || '').trim()
        if (!text) { out({ ok: false, error: '请提供 --text 日记内容' }, 1); return }
        fs.mkdirSync(path.dirname(file), { recursive: true })
        const stamp = new Date().toLocaleString('sv-SE')
        fs.appendFileSync(file, `\n## ${stamp}\n\n${text}\n`, 'utf8')
        appendLog({ kind: `diary-${kind}`, note: text.slice(0, 60) })
        out({ ok: true, kind, file })
        return
      }
      if (sub === 'read') {
        const tail = Math.max(200, Math.min(20_000, Number(flags.tail || 2000)))
        let text = ''
        try { text = fs.readFileSync(file, 'utf8') } catch {}
        out({ ok: true, kind, file, content: text.slice(-tail) })
        return
      }
      out({ ok: false, error: `未知 diary 子命令：${sub}` }, 1)
      return
    }

    if (cmd === 'config') {
      const sub = pos[1] || 'get'
      if (sub === 'get') {
        out({ ok: true, configPath, config: readConfig() })
        return
      }
      if (sub === 'set') {
        const key = String(flags.key || pos[2] || '').trim()
        if (!key || flags.value === undefined) {
          out({ ok: false, error: '请提供 --key <dot.path> 和 --value <val>' }, 1)
          return
        }
        const next = setConfigKey(key, flags.value)
        out({ ok: true, configPath, config: next })
        return
      }
      out({ ok: false, error: `未知 config 子命令：${sub}` }, 1)
      return
    }

    if (cmd === 'traffic') {
      const sub = pos[1] || 'status'
      if (sub === 'status') {
        out({ ...defaultTrafficGuard.status(acct), quota: todayStats() })
        return
      }
      if (sub === 'resume') {
        if (!flags.go) { out({ ok: false, error: '解除风控锁需要确认参数 --go' }, 1); return }
        const res = await defaultTrafficGuard.resume()
        appendLog({ kind: 'traffic-resumed', note: '人工解除风控锁' })
        out(res)
        return
      }
      out({ ok: false, error: `未知 traffic 子命令：${sub}` }, 1)
      return
    }

    out({
      ok: true,
      commands: [
        'deps [--verify]',
        'login start --type qq|wx|mobile',
        'login poll --id <id> [--timeout 25]',
        'login cancel --id <id>',
        'whoami [--refresh]',
        'resolve-link <分享链接或文本>',
        'user-albums [--euin <euin>] [--page 1] [--num 30]',
        'mention-sync [--euin <euin>] [--limit 0|N|all]',
        'schedule show | sync',
        'search --type album|song|songlist|singer --keyword <kw> [--num 10]',
        'album --id <mid_or_id> [--songs 20]',
        'song --id <mid_or_id> [--no-lyric]',
        'recommend --kind home|guess|radar|newsong|songlist [--num 15]',
        'taste [--num 15]',
        'comments --type song|album|playlist --id <bizId> [--kind hot|new|recommend]',
        'comment --type song|album|playlist --id <bizId> --content <text> [--no-mention] [--go]',
        'diary append --kind public|private --text <text> | read --kind public|private',
        'config get | set --key <dot.path> --value <val>',
        'traffic status | resume --go',
      ],
    })
  } catch (err) {
    if (err instanceof TrafficError) {
      out({ ok: false, code: err.code, manual: err.manual, verifyUrl: err.verifyUrl, error: err.message }, 2)
      return
    }
    out({ ok: false, error: String(err?.message ?? err) }, 1)
  }
}

main()
