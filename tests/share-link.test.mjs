import test from 'node:test'
import assert from 'node:assert/strict'
import { extractUrlFromText, isAllowedQQDomain, resolveShareLink } from '../tools/lib/share-link.mjs'

test('extractUrlFromText pulls short link out of full QQ Music share copy', () => {
  const raw = 'Godspeed You! Black Emperor《Storm》https://c6.y.qq.com/base/fcgi-bin/u?__=33E8uphWUki1 @QQ音乐'
  assert.equal(extractUrlFromText(raw), 'https://c6.y.qq.com/base/fcgi-bin/u?__=33E8uphWUki1')
  assert.equal(extractUrlFromText('没有链接'), '')
})

test('isAllowedQQDomain enforces qq.com allowlist (SSRF guard)', () => {
  assert.equal(isAllowedQQDomain('https://c6.y.qq.com/base/fcgi-bin/u?__=abc'), true)
  assert.equal(isAllowedQQDomain('https://y.qq.com/n/ryqq/profile'), true)
  assert.equal(isAllowedQQDomain('https://example.com/?hosteuin=123'), false)
  assert.equal(isAllowedQQDomain('http://127.0.0.1:8080/'), false)
  assert.equal(isAllowedQQDomain('https://evilqq.com/'), false)
})

test('resolveShareLink follows redirect hops and extracts hosteuin and songmid', async () => {
  const fakeFetch = async (url) => {
    if (url.startsWith('https://c6.y.qq.com/')) {
      return {
        status: 302,
        headers: {
          get: (k) =>
            k.toLowerCase() === 'location'
              ? 'https://i.y.qq.com/v8/playsong.html?hosteuin=oKExampleEuin01&songmid=003YIwW14UV6FK&type=0'
              : null,
        },
      }
    }
    return { status: 200, headers: { get: () => null } }
  }

  const raw = 'Godspeed You! Black Emperor《Storm》https://c6.y.qq.com/base/fcgi-bin/u?__=33E8uphWUki1 @QQ音乐'
  const res = await resolveShareLink(raw, { fetchImpl: fakeFetch })
  assert.equal(res.ok, true)
  assert.equal(res.encryptUin, 'oKExampleEuin01')
  assert.equal(res.songmid, '003YIwW14UV6FK')

  const blocked = await resolveShareLink('https://example.com/share', { fetchImpl: fakeFetch })
  assert.equal(blocked.ok, false)

  const evilRedirect = async () => ({
    status: 302,
    headers: { get: () => 'http://127.0.0.1:5000/secret' },
  })
  const blockedHop = await resolveShareLink('https://c6.y.qq.com/base/fcgi-bin/u?__=bad', { fetchImpl: evilRedirect })
  assert.equal(blockedHop.ok, false)
})
