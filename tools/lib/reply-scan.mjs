import { listTrackedComments, readQuotaState } from './quota.mjs'

function splitClean(raw) {
  if (Array.isArray(raw)) {
    return raw.map((s) => String(s ?? '').replace(/^@+/, '').trim()).filter(Boolean)
  }
  return String(raw ?? '')
    .split(/[,，\s]+/)
    .map((s) => s.replace(/^@+/, '').trim())
    .filter(Boolean)
}

/**
 * Pure filter extracting incoming sub-comments on our previously posted root comments.
 */
export function extractReplyCandidates({
  trackedComments = [],
  fetchedByTarget = {},
  selfUin = '',
  selfNick = '',
  replyConfig = {},
  mentionConfig = {},
  quotaState = {},
}) {
  const whoFilter = replyConfig.whoFilter === 'everyone' ? 'everyone' : 'mention_only'
  const maxTurns = Math.max(1, Math.floor(Number(replyConfig.maxTurnsPerThread ?? 2)))
  const repliedCmIds = quotaState?.repliedCmIds || {}
  const threadTurns = quotaState?.threadTurns || {}

  const allowedUins = new Set([
    ...splitClean(mentionConfig?.uid),
    ...splitClean(replyConfig?.whitelistUins),
  ])
  const allowedNicks = new Set(splitClean(mentionConfig?.name))

  const seenSub = new Set()
  const out = []

  for (const root of trackedComments) {
    if (!root?.cmId || !root?.target) continue
    const turns = Number(threadTurns[root.cmId] || 0)
    if (turns >= maxTurns) continue

    const list = Array.isArray(fetchedByTarget[root.target]) ? fetchedByTarget[root.target] : []
    const matchedRoot = list.find((c) => c?.id === root.cmId)
    if (!matchedRoot) continue

    const subs = Array.isArray(matchedRoot.subComments) ? matchedRoot.subComments : []
    for (const sc of subs) {
      const subId = String(sc?.id || '').trim()
      if (!subId || seenSub.has(subId)) continue
      if (repliedCmIds[subId]) continue

      const subUin = String(sc?.encryptUin || '').trim()
      const subNick = String(sc?.nick || '').trim()
      if (selfUin && subUin && subUin === selfUin) continue
      if (!selfUin && selfNick && subNick && subNick === selfNick) continue

      if (whoFilter === 'mention_only') {
        if (allowedUins.size > 0) {
          if (!subUin || !allowedUins.has(subUin)) continue
        } else if (allowedNicks.size > 0) {
          if (!subNick || !allowedNicks.has(subNick)) continue
        } else {
          continue
        }
      }

      seenSub.add(subId)
      out.push({
        bizType: root.bizType,
        bizId: root.bizId,
        target: root.target,
        title: root.title || '',
        rootCmId: root.cmId,
        rootPreview: root.preview || '',
        replyToCmId: subId,
        nick: subNick,
        encryptUin: subUin,
        content: String(sc?.content || ''),
        pubTime: Number(sc?.pubTime || 0),
        turnsUsed: turns,
        maxTurns,
      })
    }
  }

  return out
}

/**
 * Scan our recently posted comments (grouped by target) under traffic guard.
 */
export async function scanIncomingReplies({
  config = {},
  quotaFile,
  accountKey = 'anonymous',
  runBridge,
  trafficGuard,
  maxTargets = 8,
}) {
  const tracked = listTrackedComments(30, quotaFile)
  const quotaState = readQuotaState(quotaFile)
  const byTarget = new Map()
  for (const item of tracked) {
    if (!byTarget.has(item.target)) {
      if (byTarget.size >= maxTargets) continue
      byTarget.set(item.target, { bizType: item.bizType, bizId: item.bizId, rootIds: [] })
    }
    byTarget.get(item.target).rootIds.push(item.cmId)
  }

  const fetchedByTarget = {}
  const errors = []

  for (const [target, info] of byTarget.entries()) {
    try {
      const newRes = await trafficGuard.runGuarded({
        kind: 'read',
        accountKey,
        fn: () => runBridge('comments', ['--biz-type', info.bizType, '--biz-id', String(info.bizId), '--kind', 'new', '--num', '15']),
      })
      const collected = Array.isArray(newRes?.comments) ? [...newRes.comments] : []
      const foundIds = new Set(collected.map((c) => c?.id))
      const missingRoot = info.rootIds.some((id) => !foundIds.has(id))
      if (missingRoot) {
        const hotRes = await trafficGuard.runGuarded({
          kind: 'read',
          accountKey,
          fn: () => runBridge('comments', ['--biz-type', info.bizType, '--biz-id', String(info.bizId), '--kind', 'hot', '--num', '15']),
        })
        if (Array.isArray(hotRes?.comments)) {
          for (const c of hotRes.comments) {
            if (c?.id && !foundIds.has(c.id)) {
              foundIds.add(c.id)
              collected.push(c)
            }
          }
        }
      }
      fetchedByTarget[target] = collected
    } catch (err) {
      errors.push({ target, error: String(err?.message || err) })
    }
  }

  const pendingReplies = extractReplyCandidates({
    trackedComments: tracked,
    fetchedByTarget,
    selfUin: String(config.self?.encryptUin || ''),
    selfNick: String(config.self?.name || ''),
    replyConfig: config.reply || {},
    mentionConfig: config.mention || {},
    quotaState,
  })

  return {
    ok: true,
    checkedTargets: byTarget.size,
    trackedCount: tracked.length,
    pendingReplies,
    errors,
  }
}
