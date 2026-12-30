import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const SERVER_MJS = path.resolve(HERE, '..', 'dist', 'server.mjs')

function createRpcClient(child) {
  let buf = ''
  let nextId = 1
  const pending = new Map()
  child.stdout.on('data', (chunk) => {
    buf += chunk.toString('utf8')
    let idx
    while ((idx = buf.indexOf('\n')) !== -1) {
      const line = buf.slice(0, idx).trim()
      buf = buf.slice(idx + 1)
      if (!line) continue
      const msg = JSON.parse(line)
      const resolver = pending.get(msg.id)
      if (resolver) {
        pending.delete(msg.id)
        resolver(msg)
      }
    }
  })
  return {
    send(method, params = {}) {
      const id = nextId++
      child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n')
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error(`RPC timeout: ${method}`)), 10_000)
        pending.set(id, (msg) => { clearTimeout(timer); resolve(msg) })
      })
    },
    notify(method, params = {}) {
      child.stdin.write(JSON.stringify({ jsonrpc: '2.0', method, params }) + '\n')
    },
  }
}

test('MCP App server exposes ui:// resource, entrypoints, and app-only state tools', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'qqm-mcp-smoke-'))
  const child = spawn(process.execPath, [SERVER_MJS], {
    env: {
      ...process.env,
      QQM_AI_DATA_DIR: tmpDir,
      QQM_AI_CONFIG: path.join(tmpDir, 'config.json'),
      QQM_SIDECAR_DIR: tmpDir,
      ANTIGRAVITY_LS_ADDRESS: '',
      ANTIGRAVITY_CSRF_TOKEN: '',
    },
    stdio: ['pipe', 'pipe', 'pipe'],
  })

  try {
    const rpc = createRpcClient(child)
    const init = await rpc.send('initialize', {
      protocolVersion: '2024-11-05',
      capabilities: {},
      clientInfo: { name: 'smoke-test', version: '1.0.0' },
    })
    assert.ok(init.result?.capabilities?.resources)
    assert.ok(init.result?.capabilities?.tools)
    rpc.notify('notifications/initialized')

    const resList = await rpc.send('resources/list')
    const appRes = resList.result.resources.find((r) => r.uri === 'ui://qqmusic-companion/app.html')
    assert.ok(appRes)
    assert.equal(appRes.mimeType, 'text/html;profile=mcp-app')

    const resRead = await rpc.send('resources/read', { uri: 'ui://qqmusic-companion/app.html' })
    const html = resRead.result.contents[0].text
    assert.ok(html.length > 5000 && html.includes('QQ音乐控制台'))
    assert.ok(!html.includes('<!-- INLINE_BUNDLE_JS -->'))

    const toolsList = await rpc.send('tools/list')
    const openTool = toolsList.result.tools.find((t) => t.name === 'open_qqmusic_panel')
    assert.ok(openTool)
    assert.equal(openTool._meta?.ui?.resourceUri, 'ui://qqmusic-companion/app.html')
    assert.equal(openTool._meta?.['com.google.antigravity/ui']?.entrypoints?.length, 2)

    const appStateTool = toolsList.result.tools.find((t) => t.name === 'app_get_state')
    assert.deepEqual(appStateTool._meta?.ui?.visibility, ['app'])

    const resolveTool = toolsList.result.tools.find((t) => t.name === 'app_resolve_share_link')
    assert.ok(resolveTool)
    assert.deepEqual(resolveTool._meta?.ui?.visibility, ['app'])

    const postTool = toolsList.result.tools.find((t) => t.name === 'app_comment_post')
    assert.ok(postTool)
    assert.deepEqual(postTool._meta?.ui?.visibility, ['app'])
    assert.equal(toolsList.result.tools.some((t) => t.name.startsWith('app_draft_')), false)

    const callOpen = await rpc.send('tools/call', { name: 'open_qqmusic_panel', arguments: {} })
    assert.equal(callOpen.result.structuredContent.initialTab, 'overview')
    assert.equal(callOpen.result.structuredContent.config.comment.mode, 'direct')

    const callOpenSched = await rpc.send('tools/call', { name: 'open_qqmusic_panel', arguments: { tab: 'schedule' } })
    assert.equal(callOpenSched.result.structuredContent.initialTab, 'schedule')

    const syncTool = toolsList.result.tools.find((t) => t.name === 'app_sync_mention_taste')
    assert.ok(syncTool)
    assert.deepEqual(syncTool._meta?.ui?.visibility, ['app'])

    const callSaveSched = await rpc.send('tools/call', {
      name: 'app_save_schedule',
      arguments: {
        schedule: { enabled: true, times: ['09:15', '21:40'], days: [1, 2, 3, 4, 5], mode: 'revisit_fav' },
        trigger: { targetMode: 'workspace_new', projectId: 'proj-abc', model: 'pro', reuseConversation: true },
      },
    })
    assert.equal(callSaveSched.result.structuredContent.ok, true)
    assert.equal(callSaveSched.result.structuredContent.config.schedule.enabled, true)
    assert.deepEqual(callSaveSched.result.structuredContent.config.schedule.times, ['09:15', '21:40'])
    assert.equal(callSaveSched.result.structuredContent.config.schedule.mode, 'revisit_fav')
    assert.equal(callSaveSched.result.structuredContent.config.trigger.targetMode, 'workspace_new')
    assert.equal(callSaveSched.result.structuredContent.config.trigger.projectId, 'proj-abc')
    assert.equal(callSaveSched.result.structuredContent.config.trigger.model, 'pro')

    const wsTool = toolsList.result.tools.find((t) => t.name === 'app_list_workspaces')
    assert.ok(wsTool)
    assert.deepEqual(wsTool._meta?.ui?.visibility, ['app'])
    const wsRes = await rpc.send('tools/call', { name: 'app_list_workspaces', arguments: {} })
    assert.equal(wsRes.result.structuredContent.ok, true)
    assert.equal(wsRes.result.structuredContent.available, false)

    const scanTool = toolsList.result.tools.find((t) => t.name === 'app_scan_replies')
    assert.ok(scanTool)
    assert.deepEqual(scanTool._meta?.ui?.visibility, ['app'])

    for (const toolName of ['app_learn_style', 'app_save_style_summary', 'app_clear_style_memory']) {
      const t = toolsList.result.tools.find((x) => x.name === toolName)
      assert.ok(t, `missing ${toolName}`)
      assert.deepEqual(t._meta?.ui?.visibility, ['app'])
    }

    const claim1 = await rpc.send('tools/call', { name: 'app_claim_schedule_slot', arguments: { slot: '2026-12-29 21:40' } })
    assert.equal(claim1.result.structuredContent.claimed, true)
    const claim2 = await rpc.send('tools/call', { name: 'app_claim_schedule_slot', arguments: { slot: '2026-12-29 21:40' } })
    assert.equal(claim2.result.structuredContent.claimed, false)

    const trigTool = toolsList.result.tools.find((t) => t.name === 'app_trigger_agent_run')
    assert.ok(trigTool)
    assert.deepEqual(trigTool._meta?.ui?.visibility, ['app'])
    const trigFallback = await rpc.send('tools/call', {
      name: 'app_trigger_agent_run',
      arguments: { prompt: 'test prompt' },
    })
    assert.equal(trigFallback.result.structuredContent.ok, false)
    assert.equal(trigFallback.result.structuredContent.fallbackCopy, true)

    const callSave = await rpc.send('tools/call', {
      name: 'app_save_config',
      arguments: {
        config: {
          comment: { dailyLimit: 2 },
          mention: { enabled: true, name: '乐迷A', position: 'prefix' },
          risk: { minGapMs: 100 },
        },
      },
    })
    assert.equal(callSave.result.structuredContent.config.comment.dailyLimit, 2)
    assert.equal(callSave.result.structuredContent.config.comment.mode, 'direct')
    assert.equal(callSave.result.structuredContent.config.mention.enabled, true)
    assert.equal(callSave.result.structuredContent.config.mention.name, '乐迷A')
    assert.equal(callSave.result.structuredContent.config.risk.minGapMs, 1000)
    assert.equal(callSave.result.structuredContent.mentionSummary.mode, 'single')

    // Multi-target roster save returns shared taste summary
    const multiSave = await rpc.send('tools/call', {
      name: 'app_save_config',
      arguments: {
        config: {
          mention: {
            enabled: true,
            position: 'suffix',
            targets: [
              { id: 'u1', name: '乐迷A', uid: 'u1', taste: { like: ['City Pop', '爵士'], artists: ['山下达郎'] } },
              { id: 'u2', name: '乐迷B', uid: 'u2', taste: { like: ['City Pop', '摇滚'], artists: ['山下达郎'] } },
            ],
            selectedIds: ['u1', 'u2'],
          },
        },
      },
    })
    const mRes = multiSave.result.structuredContent
    assert.equal(mRes.ok, true)
    assert.equal(mRes.mentionSummary.mode, 'multi')
    assert.equal(mRes.mentionSummary.selectedCount, 2)
    assert.deepEqual(mRes.mentionSummary.shared.commonLikes.map((x) => x.tag), ['City Pop'])
    assert.deepEqual(mRes.mentionSummary.shared.commonArtists.map((x) => x.name), ['山下达郎'])
    assert.equal(mRes.config.mention.name, '乐迷A，乐迷B')

    const panelMulti = await rpc.send('tools/call', { name: 'open_qqmusic_panel', arguments: { tab: 'settings' } })
    assert.equal(panelMulti.result.structuredContent.mentionSummary.mode, 'multi')
    assert.match(resRead.result.contents[0].text, /shared-box/)
    assert.match(resRead.result.contents[0].text, /target-item/)

    const diggerTool = toolsList.result.tools.find((t) => t.name === 'app_digger_scan')
    assert.ok(diggerTool)
    assert.deepEqual(diggerTool._meta?.ui?.visibility, ['app'])

    for (const toolName of ['app_style_images_list', 'app_style_image_add', 'app_style_image_delete', 'app_style_image_upload']) {
      const t = toolsList.result.tools.find((x) => x.name === toolName)
      assert.ok(t, `missing tool ${toolName}`)
      assert.deepEqual(t._meta?.ui?.visibility, ['app'])
    }

    const saveDiggerSched = await rpc.send('tools/call', {
      name: 'app_save_schedule',
      arguments: { schedule: { enabled: false, mode: 'digger', times: ['22:15'] } },
    })
    assert.equal(saveDiggerSched.result.structuredContent.ok, true)
    assert.equal(saveDiggerSched.result.structuredContent.config.schedule.mode, 'digger')
    assert.equal(saveDiggerSched.result.structuredContent.config.mention.taste.recommendMode, 'digger')
    assert.match(saveDiggerSched.result.structuredContent.scheduleMeta.promptPreview, /qqm digger/)

    const savePersona = await rpc.send('tools/call', {
      name: 'app_save_persona',
      arguments: { text: '冷静克制，结尾署名 — 测试人设' },
    })
    assert.equal(savePersona.result.structuredContent.ok, true)
    assert.match(savePersona.result.structuredContent.scheduleMeta.promptPreview, /专属乐评人设/)
    assert.match(savePersona.result.structuredContent.scheduleMeta.promptPreview, /测试人设/)

    const saveHighQuota = await rpc.send('tools/call', {
      name: 'app_save_config',
      arguments: { config: { comment: { dailyLimit: 12 } } },
    })
    assert.equal(saveHighQuota.result.structuredContent.config.comment.dailyLimit, 12)
    assert.equal(saveHighQuota.result.structuredContent.config.risk.writeDaily, 12)
    assert.equal(saveHighQuota.result.structuredContent.config.risk.writeHourly, 12)
  } finally {
    child.kill()
    fs.rmSync(tmpDir, { recursive: true, force: true })
  }
})
