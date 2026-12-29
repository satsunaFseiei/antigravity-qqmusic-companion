import path from 'node:path'
import { execFile } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { resolvePythonBridge } from './runtime.mjs'
import { credentialsPath, qrDirPath, qrImagePath, dataDir } from './paths.mjs'

const HERE = path.dirname(fileURLToPath(import.meta.url))
export const PLUGIN_ROOT = path.resolve(HERE, '..', '..')

export function runBridge(subcmd, args = [], {
  pluginRoot = PLUGIN_ROOT,
  credFile = credentialsPath,
  qrDir = qrDirPath,
  qrImage = qrImagePath,
  timeoutMs = 45_000,
} = {}) {
  const bridge = resolvePythonBridge(pluginRoot)
  const fullArgs = [
    ...bridge.prefixArgs,
    '--cred-file', credFile,
    '--qr-dir', qrDir,
    '--qr-image', qrImage,
    subcmd,
    ...args.map(String),
  ]
  const env = {
    ...process.env,
    PYTHONIOENCODING: 'utf-8',
    PYTHONUTF8: '1',
    QQM_AI_DATA_DIR: dataDir,
  }
  return new Promise((resolve) => {
    execFile(bridge.command, fullArgs, { env, timeout: timeoutMs, windowsHide: true, maxBuffer: 8 * 1024 * 1024 }, (err, stdout, stderr) => {
      const text = String(stdout || '').trim()
      const lines = text ? text.split(/\r?\n/) : []
      const lastLine = lines[lines.length - 1] || ''
      try {
        resolve(JSON.parse(lastLine))
        return
      } catch {}
      resolve({
        ok: false,
        error: String(stderr || err?.message || text || 'Python 桥接无输出').slice(0, 600),
      })
    })
  })
}
