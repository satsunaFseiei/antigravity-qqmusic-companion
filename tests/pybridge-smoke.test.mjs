import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const QQM_MJS = path.resolve(HERE, '..', 'tools', 'qqm.mjs')

test('qqm.mjs deps runs offline and detects Python + qqmusic-api-python', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qqm-smoke-'))
  try {
    const out = execFileSync(process.execPath, [QQM_MJS, 'deps'], {
      env: { ...process.env, QQM_AI_DATA_DIR: dir, QQM_AI_CONFIG: path.join(dir, 'config.json') },
      encoding: 'utf8',
      timeout: 30_000,
    })
    const parsed = JSON.parse(out)
    assert.equal(parsed.runtimeOk, true)
    const apiItem = parsed.items.find((i) => i.name === 'qqmusic-api-python')
    assert.ok(apiItem && apiItem.ok === true, `Expected qqmusic-api-python ok, got: ${JSON.stringify(apiItem)}`)
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('qqm_bridge Credential helpers handle snake_case fields and callable methods', () => {
  const pyExe = path.resolve(HERE, '..', 'pybridge', '.venv', 'Scripts', 'python.exe')
  const pyDir = path.resolve(HERE, '..', 'pybridge')
  const out = execFileSync(pyExe, [
    '-c',
    [
      `import json, sys, time; sys.path.insert(0, ${JSON.stringify(pyDir)})`,
      'import qqm_bridge as qb',
      'from qqmusic_api import Credential',
      'c = Credential(musicid=12345, musickey="demo_key", encrypt_uin="euin_demo", login_type=2, musickey_create_time=int(time.time()), key_expires_in=3600)',
      'assert qb.cred_is_valid(c) is True',
      'assert qb.cred_is_expired(c) is False',
      'acc = qb.safe_account(c, name="测试用户")',
      'assert acc["musicid"] == 12345 and acc["loginType"] == 2 and acc["encryptUin"] == "euin_demo"',
      'assert acc["isValid"] is True and acc["isExpired"] is False',
      'parser = qb.build_parser()',
      'parsed = [parser.parse_args([subcmd, *extra]).cmd for subcmd, extra in [("digger-scan", ["--seeds", "Post-Rock"]), ("singer-similar", ["--keyword", "Mono"]), ("singer-albums", ["--mid", "m1"])]]',
      'assert parsed == ["digger-scan", "singer-similar", "singer-albums"]',
      'print(json.dumps({"ok": True}))',
    ].join('; '),
  ], { encoding: 'utf8', timeout: 15_000 })
  assert.equal(JSON.parse(out).ok, true)
})
