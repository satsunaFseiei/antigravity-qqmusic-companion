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
  personaPath,
} from './lib/paths.mjs'
import { applyMention, analyzeSharedTaste, buildAtList, computeMentionSummary, getSelectedMentionTargets, readConfig, readPersona, sanitizeConfig, setConfigKey, summarizeMentionAlbums, writeConfig, writePersona } from './lib/config.mjs'
import { buildDiggerSeeds, DIGGER_DEFAULTS, rankDiggerCandidates } from './lib/digger.mjs'
import { getScheduleMeta, syncScheduleSidecar } from './lib/schedule.mjs'
import { fetchMentionAlbumsPaginated, parseCacheLimit } from './lib/mention-sync.mjs'
import { resolvePythonBridge } from './lib/runtime.mjs'
import { PLUGIN_ROOT, runBridge } from './lib/bridge.mjs'
import { defaultTrafficGuard, TrafficError } from './lib/traffic.mjs'
import { canCommentTarget, canReplyTarget, recordComment, recordReply, todayStats } from './lib/quota.mjs'
import { scanIncomingReplies } from './lib/reply-scan.mjs'
import {
  addLocalStyleImage,
  buildStyleMemoryClause,
  clearStyleMemory,
  downloadAndSaveCommentImage,
  formatStyleImagesSummary,
  learnStyleFromMentionAlbums,
  readStyleMemory,
  removeStyleImage,
  resolveStyleImageRef,
  saveStyleImageUploadedUrl,
  writeStyleMemory,
} from './lib/style-learn.mjs'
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

async function postCommentDirect({ bizType, bizId, content, replyId = '', rootId = '', replyNick = '', atList = [], picUrl = '', picSize = '', title = '', acct }) {
  const opKey = `comment:${bizType}:${bizId}:${replyId}:${content}:${picUrl}`
  const res = await defaultTrafficGuard.runGuarded({
    kind: 'write',
    accountKey: acct,
    opKey,
    fn: () => {
      const args = ['--biz-type', bizType, '--biz-id', String(bizId), '--content', content]
      if (replyId) args.push('--reply-id', replyId)
      if (Array.isArray(atList) && atList.length > 0) args.push('--at-list', JSON.stringify(atList))
      if (picUrl) {
        args.push('--pic-url', picUrl)
        if (picSize) args.push('--pic-size', picSize)
      }
      return runBridge('comment-post', args)
    },
  })
  if (res.ok) {
    const picNote = picUrl ? ' [带图]' : ''
    if (replyId) {
      recordReply({ bizType, bizId, title, replyToCmId: replyId, rootCmId: rootId || replyId, cmId: res.cmId || '', nick: replyNick, content })
      appendLog({ kind: 'reply-sent', target: `${bizType}:${bizId}`, title, cmId: res.cmId || '', note: `${replyNick ? `回复 ${replyNick}：` : ''}${content.slice(0, 60)}${picNote}` })
    } else {
      recordComment({ bizType, bizId, title, cmId: res.cmId || '', content })
      appendLog({ kind: 'comment-sent', target: `${bizType}:${bizId}`, title, cmId: res.cmId || '', note: `${content.slice(0, 60)}${picNote}` })
    }
  } else {
    appendLog({ kind: 'comment-failed', target: `${bizType}:${bizId}`, title, note: String(res.msg || res.error || '').slice(0, 120) })
  }
  return res
}

async function resolveAndUploadCommentImage(imageRef, { explicitPicUrl = '', explicitPicSize = '', dryRun = false } = {}) {
  const cleanExplicit = String(explicitPicUrl || '').trim()
  if (cleanExplicit) {
    return { ok: true, picUrl: cleanExplicit, picSize: String(explicitPicSize || '').trim(), source: 'url' }
  }
  if (!imageRef) return { ok: true, picUrl: '', picSize: '', source: '' }
  const resolved = resolveStyleImageRef(imageRef)
  if (!resolved || resolved.error) {
    return { ok: false, error: resolved?.error || `未找到配图：${imageRef}` }
  }
  if (resolved.uploadedUrl) {
    return {
      ok: true,
      id: resolved.id,
      picUrl: resolved.uploadedUrl,
      picSize: resolved.picSize || '',
      cached: true,
      source: resolved.source,
    }
  }
  if (!resolved.exists || !resolved.file) {
    return { ok: false, error: `本地图片文件缺失：${resolved.fileName || imageRef}` }
  }
  if (dryRun) {
    return {
      ok: true,
      id: resolved.id,
      file: resolved.file,
      picUrl: '',
      picSize: resolved.picSize || '',
      willUpload: true,
      source: resolved.source,
    }
  }
  const up = await runBridge('upload-comment-image', ['--file', resolved.file], { timeoutMs: 45_000 })
  if (!up?.ok || !up.cdnUrl) {
    return { ok: false, error: up?.error || '上传评论图片失败' }
  }
  if (resolved.id) {
    saveStyleImageUploadedUrl({
      id: resolved.id,
      uploadedUrl: up.cdnUrl,
      picSize: up.picSize || '',
      width: up.width || 0,
      height: up.height || 0,
    })
  }
  return {
    ok: true,
    id: resolved.id,
    picUrl: up.cdnUrl,
    picSize: up.picSize || resolved.picSize || '',
    cached: false,
    source: resolved.source,
  }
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

    if (cmd === 'mention') {
      const sub = pos[1] || 'list'
      const cfg = readConfig()
      const targets = Array.isArray(cfg.mention?.targets) ? [...cfg.mention.targets] : []
      const selectedIds = Array.isArray(cfg.mention?.selectedIds) ? [...cfg.mention.selectedIds] : []

      if (sub === 'list') {
        out({
          ok: true,
          enabled: Boolean(cfg.mention?.enabled),
          position: cfg.mention?.position || 'prefix',
          selectedIds,
          targets,
          summary: computeMentionSummary(cfg.mention),
        })
        return
      }

      if (sub === 'add') {
        const cleanName = String(flags.name || '').replace(/^@+/, '').trim()
        const cleanUid = String(flags.uid || '').trim()
        if (!cleanName && !cleanUid) {
          out({ ok: false, error: '请提供 --name 或 --uid' }, 1)
          return
        }
        const existingIdx = targets.findIndex((t) =>
          (cleanUid && t.uid === cleanUid) || (cleanName && t.name === cleanName),
        )
        let targetId
        if (existingIdx >= 0) {
          const cur = targets[existingIdx]
          targets[existingIdx] = {
            ...cur,
            name: cleanName || cur.name,
            uid: cleanUid || cur.uid,
          }
          targetId = cur.id
        } else {
          targetId = cleanUid || `name:${cleanName}`
          let suffix = 2
          while (targets.some((t) => t.id === targetId)) targetId = `${cleanUid || `name:${cleanName}`}_${suffix++}`
          targets.push({ id: targetId, name: cleanName || cleanUid, uid: cleanUid })
        }
        const nextSel = [...selectedIds]
        if ((flags.select || targets.length === 1) && !nextSel.includes(targetId)) {
          nextSel.push(targetId)
        }
        const next = sanitizeConfig({
          ...cfg,
          mention: { ...(cfg.mention || {}), targets, selectedIds: nextSel },
        })
        writeConfig(next)
        out({
          ok: true,
          target: next.mention.targets.find((t) => t.id === targetId),
          summary: computeMentionSummary(next.mention),
        })
        return
      }

      if (sub === 'remove' || sub === 'del') {
        const key = String(flags.id || pos[2] || flags.name || flags.uid || '').replace(/^@+/, '').trim()
        if (!key) { out({ ok: false, error: '请提供要删除的 --id / 昵称 / encryptUin' }, 1); return }
        const remain = targets.filter((t) => t.id !== key && t.uid !== key && t.name !== key)
        if (remain.length === targets.length) {
          out({ ok: false, error: `未找到 @ 对象：${key}` }, 1)
          return
        }
        const remainIds = new Set(remain.map((t) => t.id))
        const next = sanitizeConfig({
          ...cfg,
          mention: { ...(cfg.mention || {}), targets: remain, selectedIds: selectedIds.filter((id) => remainIds.has(id)) },
        })
        writeConfig(next)
        out({ ok: true, summary: computeMentionSummary(next.mention) })
        return
      }

      if (sub === 'select') {
        const raw = String(flags.ids || pos[2] || '').trim()
        if (!raw) { out({ ok: false, error: '请提供要勾选的 id/昵称列表（逗号分隔）或 all / none' }, 1); return }
        let nextSel = []
        if (raw.toLowerCase() === 'all') {
          nextSel = targets.map((t) => t.id)
        } else if (raw.toLowerCase() === 'none') {
          nextSel = []
        } else {
          for (const tok of raw.split(/[,，\s]+/).map((s) => s.replace(/^@+/, '').trim()).filter(Boolean)) {
            const hit = targets.find((t) => t.id === tok || t.uid === tok || t.name === tok)
            if (hit && !nextSel.includes(hit.id)) nextSel.push(hit.id)
          }
        }
        const next = sanitizeConfig({
          ...cfg,
          mention: {
            ...(cfg.mention || {}),
            enabled: flags.enable !== undefined ? Boolean(flags.enable) : cfg.mention?.enabled,
            targets,
            selectedIds: nextSel,
          },
        })
        writeConfig(next)
        out({ ok: true, selectedIds: next.mention.selectedIds, summary: computeMentionSummary(next.mention) })
        return
      }

      if (sub === 'analyze') {
        const rawIds = String(flags.ids || '').trim()
        let chosen
        if (rawIds) {
          chosen = []
          for (const tok of rawIds.split(/[,，\s]+/).map((s) => s.replace(/^@+/, '').trim()).filter(Boolean)) {
            const hit = targets.find((t) => t.id === tok || t.uid === tok || t.name === tok)
            if (hit && !chosen.includes(hit)) chosen.push(hit)
          }
        } else {
          chosen = getSelectedMentionTargets(cfg.mention)
        }
        const shared = chosen.length >= 2 ? analyzeSharedTaste(chosen, cfg.mention?.taste?.recommendMode) : null
        out({
          ok: true,
          mode: chosen.length >= 2 ? 'multi' : chosen.length === 1 ? 'single' : 'none',
          targets: chosen.map((t) => ({ id: t.id, name: t.name, uid: t.uid, favAlbumTotal: t.taste?.favAlbumTotal || 0, like: t.taste?.like || [], artists: t.taste?.artists || [] })),
          shared,
        })
        return
      }

      out({ ok: false, error: `未知 mention 子命令：${sub}` }, 1)
      return
    }

    if (cmd === 'user-albums') {
      const cfg = readConfig()
      const selected = getSelectedMentionTargets(cfg.mention)
      const firstUid = selected.find((t) => t.uid)?.uid || String(cfg.mention?.uid || '').split(/[,，\s]+/).map((s) => s.trim()).filter(Boolean)[0] || ''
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
      const targets = Array.isArray(cfg.mention?.targets) ? [...cfg.mention.targets] : []
      const selectedIds = Array.isArray(cfg.mention?.selectedIds) ? [...cfg.mention.selectedIds] : []
      const wantId = String(flags.id || '').trim()
      const wantEuin = String(flags.euin || (pos[1] && pos[1] !== 'all' ? pos[1] : '') || '').trim()
      const limit = parseCacheLimit(flags.limit ?? flags.num, cfg.mention?.taste?.cacheLimit ?? 30)

      let syncList = []
      if (wantId || wantEuin) {
        const hit = targets.find((t) => (wantId && t.id === wantId) || (wantEuin && t.uid === wantEuin))
        if (hit) syncList = [{ target: hit, euin: wantEuin || hit.uid }]
        else if (wantEuin) syncList = [{ target: null, euin: wantEuin }]
      } else {
        const selectedWithUid = targets.filter((t) => selectedIds.includes(t.id) && t.uid)
        syncList = selectedWithUid.map((t) => ({ target: t, euin: t.uid }))
      }

      if (!syncList.length) {
        out({ ok: false, error: '请提供 --euin / --id，或先添加并勾选带有 encryptUin 的 @ 对象' }, 1)
        return
      }

      const syncedTargets = []
      const warnings = []
      for (const item of syncList) {
        const res = await fetchMentionAlbumsPaginated({
          euin: item.euin,
          limit,
          accountKey: acct,
          runBridge,
          trafficGuard: defaultTrafficGuard,
        })
        if (!res.ok) {
          if (syncList.length === 1) { out(res, 1); return }
          warnings.push(`@${item.target?.name || item.euin}：${res.error || '同步失败'}`)
          continue
        }
        if (res.partialWarning) warnings.push(`@${item.target?.name || item.euin}：${res.partialWarning}`)
        const prevTaste = item.target?.taste || cfg.mention?.taste || {}
        const prevTotal = prevTaste.favAlbumTotal || 0
        const totalToSave = limit === 0 ? prevTotal : (res.total || prevTotal)
        const nextTaste = summarizeMentionAlbums(res.albums || [], totalToSave, prevTaste, limit)
        if (item.target) {
          const idx = targets.findIndex((x) => x.id === item.target.id)
          if (idx >= 0) targets[idx] = { ...targets[idx], taste: nextTaste }
        } else {
          targets.push({ id: item.euin, name: item.euin, uid: item.euin, taste: nextTaste })
          if (!selectedIds.includes(item.euin)) selectedIds.push(item.euin)
        }
        syncedTargets.push({ id: item.target?.id || item.euin, name: item.target?.name || item.euin, uid: item.euin, total: nextTaste.favAlbumTotal, syncedCount: nextTaste.favAlbumsSample.length })
      }

      if (!syncedTargets.length) {
        out({ ok: false, error: warnings.join('；') || '同步收藏失败' }, 1)
        return
      }

      const next = sanitizeConfig({
        ...cfg,
        mention: { ...(cfg.mention || {}), targets, selectedIds },
      })
      writeConfig(next)
      appendLog({
        kind: 'mention-taste-synced',
        note: syncedTargets.map((s) => `@${s.name}(${s.total}张)`).join('、'),
      })
      out({
        ok: true,
        limit,
        syncedTargets,
        partialWarning: warnings.length ? warnings.join('；') : null,
        summary: computeMentionSummary(next.mention),
        taste: next.mention.taste,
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

    if (cmd === 'singer-similar') {
      const args = []
      if (flags.mid) args.push('--mid', String(flags.mid))
      if (flags.keyword || pos[1]) args.push('--keyword', String(flags.keyword || pos[1]))
      args.push('--num', String(flags.num || 10))
      const res = await defaultTrafficGuard.runGuarded({
        kind: 'read',
        accountKey: acct,
        fn: () => runBridge('singer-similar', args),
      })
      out(res, res.ok ? 0 : 1)
      return
    }

    if (cmd === 'singer-albums') {
      const mid = String(flags.mid || pos[1] || '').trim()
      if (!mid) { out({ ok: false, error: '请提供歌手 --mid' }, 1); return }
      const res = await defaultTrafficGuard.runGuarded({
        kind: 'read',
        accountKey: acct,
        fn: () => runBridge('singer-albums', [
          '--mid', mid,
          '--page', String(flags.page || 1),
          '--num', String(flags.num || 15),
          '--filter', String(flags.filter || 'all'),
        ]),
      })
      out(res, res.ok ? 0 : 1)
      return
    }

    if (cmd === 'digger') {
      const cfg = readConfig()
      let diaryText = ''
      try { diaryText = fs.readFileSync(diaryPublicPath, 'utf8') } catch {}
      const mentionSummary = computeMentionSummary(cfg.mention)
      const seedOpts = {
        keyword: String(flags.seed || flags.keyword || ''),
        artists: String(flags.artists || flags.artist || ''),
        diaryText,
        minComments: flags['min-comments'] ?? DIGGER_DEFAULTS.minComments,
        maxComments: flags['max-comments'] ?? DIGGER_DEFAULTS.maxComments,
        minTracks: flags['min-tracks'] ?? DIGGER_DEFAULTS.minTracks,
      }
      const seeds = buildDiggerSeeds(cfg, mentionSummary, seedOpts)
      const bridgeArgs = [
        '--seeds', seeds.styleSeeds.join(','),
        '--artists', seeds.artistSeeds.join(','),
        '--page', String(flags.page || DIGGER_DEFAULTS.deepPage),
        '--limit', String(flags.limit || DIGGER_DEFAULTS.candidateLimit),
        '--min-comments', String(seedOpts.minComments),
        '--max-comments', String(seedOpts.maxComments),
        '--min-tracks', String(seedOpts.minTracks),
        '--exclude-ids', seeds.excludeIds.join(','),
      ]
      const res = await defaultTrafficGuard.runGuarded({
        kind: 'read',
        accountKey: acct,
        fn: () => runBridge('digger-scan', bridgeArgs, { timeoutMs: 90_000 }),
      })
      if (!res.ok) {
        out(res, 1)
        return
      }
      const ranked = rankDiggerCandidates(res.candidates || [], cfg, mentionSummary, seedOpts)
      out({
        ...ranked,
        similarArtistsUsed: res.similarArtistsUsed || [],
        searchedSeeds: res.searchedSeeds || seeds.styleSeeds,
        scannedCount: res.scannedCount || 0,
        bridgeStats: res.filteredStats || {},
      })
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

    if (cmd === 'replies-scan') {
      const cfg = readConfig()
      const maxTargets = Math.max(1, Math.min(20, Number(flags.limit || 8)))
      const res = await scanIncomingReplies({
        config: cfg,
        accountKey: acct,
        runBridge,
        trafficGuard: defaultTrafficGuard,
        maxTargets,
      })
      out({ ...res, quota: todayStats() }, res.ok ? 0 : 1)
      return
    }

    if (cmd === 'style') {
      const sub = pos[1] || 'show'
      const cfg = readConfig()
      if (sub === 'show') {
        const mem = readStyleMemory()
        out({
          ok: true,
          styleLearn: cfg.styleLearn,
          updatedAt: mem.updatedAt,
          sourceSummary: mem.sourceSummary,
          stats: mem.stats,
          customSummary: mem.customSummary,
          antiAiRules: mem.antiAiRules,
          sampleCount: mem.samples.length,
          imagesCount: mem.images.length,
          previewSamples: mem.samples.slice(0, 15),
          images: formatStyleImagesSummary(mem.images),
        })
        return
      }
      if (sub === 'learn') {
        const res = await learnStyleFromMentionAlbums({
          config: cfg,
          accountKey: acct,
          runBridge,
          trafficGuard: defaultTrafficGuard,
          albumCount: flags.albums,
          commentsPerAlbum: flags['per-album'],
          saveImages: flags['no-images'] ? false : undefined,
          maxImages: flags['max-images'],
          reset: Boolean(flags.reset),
        })
        if (!res.ok) { out(res, 1); return }
        appendLog({
          kind: 'style-learned',
          note: `抽样 ${res.albumsThisRun} 张专辑 · 新增 ${res.keptNew} 条语料、${res.imagesSavedNew || 0} 张配图（共 ${res.sampleCount} 条 / ${res.imagesCount || 0} 图）`,
        })
        const meta = getScheduleMeta(cfg)
        if (meta.sidecarExists) syncScheduleSidecar(cfg)
        out({
          ok: true,
          albumsThisRun: res.albumsThisRun,
          rawSeen: res.rawSeen,
          keptNew: res.keptNew,
          imagesSavedNew: res.imagesSavedNew || 0,
          imagesCount: res.imagesCount || 0,
          sampleCount: res.sampleCount,
          stats: res.stats,
          errors: res.errors,
          previewSamples: res.memory.samples.slice(0, 10),
          previewImages: formatStyleImagesSummary(res.memory.images, undefined, { limit: 10 }),
        })
        return
      }
      if (sub === 'images') {
        const action = pos[2] || 'list'
        if (action === 'list') {
          const mem = readStyleMemory()
          out({ ok: true, count: mem.images.length, images: formatStyleImagesSummary(mem.images, undefined, { limit: 120 }) })
          return
        }
        if (action === 'add') {
          if (flags.url) {
            const dl = await downloadAndSaveCommentImage({
              url: String(flags.url),
              picSize: String(flags['pic-size'] || ''),
              commentText: String(flags.caption || ''),
              album: flags.album ? { name: String(flags.album) } : null,
            })
            if (!dl.ok) { out(dl, 1); return }
            const mem = readStyleMemory()
            if (!mem.images.some((x) => x.sha1 === dl.entry.sha1)) {
              mem.images.unshift(dl.entry)
              mem.updatedAt = new Date().toISOString()
              writeStyleMemory(mem)
            }
            out({ ok: true, image: formatStyleImagesSummary([dl.entry])[0], count: mem.images.length })
            return
          }
          const filePath = String(flags.file || pos[3] || '').trim()
          if (!filePath) { out({ ok: false, error: '请提供 --file <本地图片路径> 或 --url <QQ音乐评论图片URL>' }, 1); return }
          const res = addLocalStyleImage({ filePath, caption: String(flags.caption || '') })
          if (!res.ok) { out(res, 1); return }
          out({ ok: true, image: formatStyleImagesSummary([res.entry])[0], count: res.memory.images.length })
          return
        }
        if (action === 'remove' || action === 'del') {
          const id = String(flags.id || pos[3] || '').trim()
          const res = removeStyleImage({ id })
          if (!res.ok) { out(res, 1); return }
          out({ ok: true, removedId: res.removed.id, count: res.memory.images.length })
          return
        }
        if (action === 'upload') {
          const id = String(flags.id || pos[3] || '').trim()
          if (!id) { out({ ok: false, error: '请提供 --id <图片ID>' }, 1); return }
          const up = await resolveAndUploadCommentImage(id)
          out(up, up.ok ? 0 : 1)
          return
        }
        out({ ok: false, error: `未知 style images 子命令：${action}` }, 1)
        return
      }
      if (sub === 'prompt') {
        const mem = readStyleMemory()
        const override = flags.examples
          ? { ...(cfg.styleLearn || {}), injectExamples: Number(flags.examples) || 10 }
          : (cfg.styleLearn || {})
        out({ ok: true, prompt: buildStyleMemoryClause(mem, override) })
        return
      }
      if (sub === 'summary') {
        const text = String(flags.text ?? pos.slice(2).join(' ') ?? '').trim()
        const mem = readStyleMemory()
        mem.customSummary = text.slice(0, 1000)
        mem.updatedAt = new Date().toISOString()
        writeStyleMemory(mem)
        const meta = getScheduleMeta(cfg)
        if (meta.sidecarExists) syncScheduleSidecar(cfg)
        out({ ok: true, customSummary: mem.customSummary })
        return
      }
      if (sub === 'clear') {
        clearStyleMemory()
        out({ ok: true, cleared: true })
        return
      }
      out({ ok: false, error: `未知 style 子命令：${sub}` }, 1)
      return
    }

    if (cmd === 'comment') {
      const cfg = readConfig()
      const bizType = String(flags.type || 'song').toLowerCase()
      const bizId = Number(flags.id)
      const rawContent = String(flags.content || '').trim()
      const replyId = String(flags['reply-id'] || '').trim()
      const rootId = String(flags['root-id'] || replyId).trim()
      const replyNick = String(flags['reply-nick'] || '').trim()
      const isReply = Boolean(replyId)

      if (!isReply && cfg.comment?.enabled === false && !flags['force-direct']) {
        out({ ok: false, error: '评论功能已在配置中关闭（comment.enabled=false）' }, 1)
        return
      }
      if (isReply && cfg.reply?.enabled === false && !flags['force-direct']) {
        out({ ok: false, error: '评论区自动回复已在配置中关闭（reply.enabled=false）' }, 1)
        return
      }
      if (!Number.isInteger(bizId) || bizId <= 0) { out({ ok: false, error: '请提供有效的数字 --id' }, 1); return }
      const imageRef = String(flags.image || '').trim()
      const explicitPicUrl = String(flags['pic-url'] || '').trim()
      const explicitPicSize = String(flags['pic-size'] || '').trim()
      if (!rawContent && !imageRef && !explicitPicUrl) { out({ ok: false, error: '请提供 --content 评论内容或 --image 配图' }, 1); return }

      const shouldMention = isReply
        ? (!flags['no-mention'] && Boolean(cfg.reply?.attachMentionOnReply))
        : !flags['no-mention']
      const content = shouldMention ? applyMention(rawContent, cfg.mention) : rawContent
      const atList = shouldMention ? buildAtList(content, cfg.mention) : []

      const quotaCheck = isReply
        ? canReplyTarget({
            replyToCmId: replyId,
            rootCmId: rootId,
            dailyReplyLimit: Number(cfg.reply?.dailyLimit ?? 3),
            maxTurnsPerThread: Number(cfg.reply?.maxTurnsPerThread ?? 2),
          })
        : canCommentTarget({
            bizType,
            bizId,
            dailyLimit: Number(cfg.comment?.dailyLimit ?? 3),
            dedupDays: Number(cfg.comment?.dedupDays ?? 30),
          })
      if (!quotaCheck.ok && !flags['ignore-quota']) {
        out({ ok: false, skipped: true, reason: quotaCheck.reason }, 1)
        return
      }

      const imgRes = await resolveAndUploadCommentImage(imageRef, {
        explicitPicUrl,
        explicitPicSize,
        dryRun: !flags.go,
      })
      if (!imgRes.ok) {
        out({ ok: false, error: imgRes.error }, 1)
        return
      }

      if (!flags.go) {
        out({
          ok: true,
          dryRun: true,
          isReply,
          bizType,
          bizId,
          replyId: replyId || undefined,
          rootId: isReply ? rootId : undefined,
          content,
          atList,
          image: imageRef || explicitPicUrl ? { id: imgRes.id || '', picUrl: imgRes.picUrl || '', picSize: imgRes.picSize || '', willUpload: Boolean(imgRes.willUpload) } : undefined,
          message: '干跑预览（未实际发送）。确认发送请加 --go。',
        })
        return
      }

      const res = await postCommentDirect({
        bizType,
        bizId,
        content,
        replyId,
        rootId,
        replyNick,
        atList,
        picUrl: imgRes.picUrl || '',
        picSize: imgRes.picSize || '',
        title: flags.title || '',
        acct,
      })
      out(res, res.ok ? 0 : 1)
      return
    }

    if (cmd === 'persona') {
      const sub = pos[1] || 'get'
      if (sub === 'set') {
        const text = String(flags.text ?? pos.slice(2).join(' ') ?? '')
        if (text.length > 20_000) { out({ ok: false, error: '人设正文超过 20000 字上限' }, 1); return }
        writePersona(text)
        const cfg = readConfig()
        const meta = getScheduleMeta(cfg)
        if (meta.sidecarExists) syncScheduleSidecar(cfg)
        out({ ok: true, path: personaPath, bytes: Buffer.byteLength(text, 'utf8'), persona: text })
        return
      }
      const persona = readPersona(personaPath, 20_000)
      out({ ok: true, path: personaPath, exists: fs.existsSync(personaPath), persona })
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
        'mention list | add --name <昵称> [--uid <euin>] [--select] | remove --id <id> | select <ids|all|none> | analyze',
        'mention-sync [--id <targetId> | --euin <euin>] [--limit 0|N|all]',
        'schedule show | sync',
        'search --type album|song|songlist|singer --keyword <kw> [--num 10]',
        'album --id <mid_or_id> [--songs 20]',
        'song --id <mid_or_id> [--no-lyric]',
        'recommend --kind home|guess|radar|newsong|songlist [--num 15]',
        'taste [--num 15]',
        'comments --type song|album|playlist --id <bizId> [--kind hot|new|recommend]',
        'replies-scan [--limit 8]',
        'style show | learn [--albums 10] [--per-album 15] [--no-images] [--reset] | images [list|add --file|--url|remove --id|upload --id] | prompt | summary --text <t> | clear',
        'comment --type song|album|playlist --id <bizId> --content <text> [--image <id_or_path>] [--pic-url <url>] [--reply-id <id>] [--root-id <id>] [--reply-nick <nick>] [--no-mention] [--go]',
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
