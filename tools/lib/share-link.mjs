/**
 * Safe QQ Music share-link resolver.
 * Extracts `hosteuin` / `euin` / profile `uin` / `id` and optional song/album mids
 * while enforcing a strict `qq.com` / `*.qq.com` allowlist on every redirect hop.
 */

const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308])

export function extractUrlFromText(rawText) {
  const text = String(rawText ?? '')
  const match = text.match(/https?:\/\/[^\s<>"'，。！？）】]+/i)
  return match ? match[0] : ''
}

export function isAllowedQQDomain(input) {
  let u
  try {
    u = input instanceof URL ? input : new URL(String(input))
  } catch {
    return false
  }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return false
  const host = u.hostname.toLowerCase()
  return host === 'qq.com' || host.endsWith('.qq.com')
}

export function parseShareParams(urlObj) {
  const sp = urlObj.searchParams
  const p = urlObj.pathname.toLowerCase()
  const isProfilePath = /profile|homepage|user|personal/.test(p)
  const hosteuin = (sp.get('hosteuin') || '').trim()
  const euin = (sp.get('euin') || '').trim()
  const uin = (sp.get('uin') || '').trim()
  const id = (sp.get('id') || '').trim()
  const encryptUin = hosteuin || euin || (isProfilePath ? (uin || id) : '')
  return {
    encryptUin,
    hosteuin,
    euin,
    songmid: (sp.get('songmid') || sp.get('songMid') || '').trim(),
    albummid: (sp.get('albummid') || sp.get('albumMid') || '').trim(),
    songid: (sp.get('songid') || sp.get('songId') || '').trim(),
  }
}

export async function resolveShareLink(rawText, { fetchImpl = globalThis.fetch, maxHops = 5 } = {}) {
  const startUrl = extractUrlFromText(rawText)
  if (!startUrl) {
    return { ok: false, error: '未在文本中找到 http/https 链接，请粘贴完整的 QQ 音乐分享文本或短链。' }
  }
  if (!isAllowedQQDomain(startUrl)) {
    return { ok: false, error: '出于安全考虑，仅允许解析 qq.com 域名下的分享链接。' }
  }

  let current = startUrl
  const merged = {
    encryptUin: '',
    songmid: '',
    albummid: '',
    songid: '',
  }

  const mergeFrom = (urlStr) => {
    try {
      const u = new URL(urlStr)
      const parsed = parseShareParams(u)
      if (!merged.encryptUin && parsed.encryptUin) merged.encryptUin = parsed.encryptUin
      if (!merged.songmid && parsed.songmid) merged.songmid = parsed.songmid
      if (!merged.albummid && parsed.albummid) merged.albummid = parsed.albummid
      if (!merged.songid && parsed.songid) merged.songid = parsed.songid
    } catch {}
  }

  mergeFrom(current)

  for (let hop = 0; hop < maxHops; hop++) {
    let resp
    try {
      resp = await fetchImpl(current, {
        method: 'GET',
        redirect: 'manual',
        headers: { 'user-agent': 'Mozilla/5.0' },
        signal: AbortSignal.timeout(10_000),
      })
    } catch (err) {
      if (merged.encryptUin) break
      return { ok: false, error: `展开短链失败：${err?.message || err}` }
    }

    const status = Number(resp?.status || 0)
    const location = resp?.headers?.get?.('location') || ''
    if (!REDIRECT_STATUSES.has(status) || !location) break

    let nextUrl
    try {
      nextUrl = new URL(location, current).toString()
    } catch {
      break
    }
    if (!isAllowedQQDomain(nextUrl)) {
      return { ok: false, error: '重定向目标不在 qq.com 域名白名单内，已停止解析。' }
    }
    current = nextUrl
    mergeFrom(current)
  }

  if (!merged.encryptUin) {
    return {
      ok: false,
      finalUrl: current,
      songmid: merged.songmid,
      albummid: merged.albummid,
      error: '已展开链接，但未找到 hosteuin / encryptUin 参数（请让对方从手机 QQ 音乐 App 分享一首歌或个人主页链接）。',
    }
  }

  return {
    ok: true,
    encryptUin: merged.encryptUin,
    songmid: merged.songmid,
    albummid: merged.albummid,
    songid: merged.songid,
    finalUrl: current,
  }
}
