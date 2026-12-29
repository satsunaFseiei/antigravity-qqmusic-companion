/**
 * Mention target public favorite-album cache limit & paginated sync helpers.
 */

export function parseCacheLimit(raw, fallback = 30) {
  if (raw === undefined || raw === null || raw === '') return fallback
  const s = String(raw).trim().toLowerCase()
  if (s === '-1' || s === 'all' || s === '全部') return -1
  const n = Math.floor(Number(raw))
  if (!Number.isFinite(n)) return fallback
  if (n < 0) return -1
  return Math.min(2000, n)
}

/**
 * Fetch up to `limit` favorited albums for `euin` (`-1` = all up to 2000, `0` = no network call).
 * Deduplicates across pages by `id || mid`, stops on reaching `limit`/`total`/short page,
 * and gracefully returns partial results with `partialWarning` if page >= 2 fails.
 */
export async function fetchMentionAlbumsPaginated({
  euin,
  limit = 30,
  accountKey = 'anonymous',
  runBridge,
  trafficGuard,
  maxPages = 40,
}) {
  const normLimit = parseCacheLimit(limit, 30)
  if (normLimit === 0) {
    return {
      ok: true,
      encryptUin: euin,
      total: 0,
      albums: [],
      pagesFetched: 0,
      partialWarning: null,
    }
  }

  const targetCount = normLimit === -1 ? 2000 : normLimit
  const pageSize = normLimit > 0 && normLimit < 50 ? normLimit : 50
  const seen = new Set()
  const collected = []
  let total = 0
  let pagesFetched = 0
  let partialWarning = null

  for (let page = 1; page <= maxPages; page++) {
    let res
    try {
      res = await trafficGuard.runGuarded({
        kind: 'read',
        accountKey,
        fn: () => runBridge('user-albums', ['--euin', euin, '--page', String(page), '--num', String(pageSize)]),
      })
    } catch (err) {
      if (pagesFetched === 0) {
        return {
          ok: false,
          error: String(err?.message || err),
        }
      }
      partialWarning = `第 ${page} 页拉取中断：${String(err?.message || err)}，已保留前 ${collected.length} 张。`
      break
    }

    if (!res?.ok) {
      if (pagesFetched === 0) return res || { ok: false, error: '拉取收藏专辑失败' }
      partialWarning = `第 ${page} 页返回异常：${res.error || '未知错误'}，已保留前 ${collected.length} 张。`
      break
    }

    pagesFetched++
    const pageAlbums = Array.isArray(res.albums) ? res.albums : []
    total = Math.max(total, Math.floor(Number(res.total) || 0))
    for (const a of pageAlbums) {
      const key = a?.id ? `id:${a.id}` : a?.mid ? `mid:${a.mid}` : ''
      if (key && seen.has(key)) continue
      if (key) seen.add(key)
      collected.push(a)
      if (collected.length >= targetCount) break
    }

    if (collected.length >= targetCount) break
    if (total > 0 && collected.length >= total) break
    if (pageAlbums.length < pageSize) break
  }

  return {
    ok: true,
    encryptUin: euin,
    total: Math.max(total, collected.length),
    albums: collected.slice(0, targetCount),
    pagesFetched,
    partialWarning,
  }
}
