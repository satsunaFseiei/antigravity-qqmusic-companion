import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

export function resolveUv(options = {}) {
  const env = options.env ?? process.env
  const platform = options.platform ?? process.platform
  const home = options.home ?? (env.USERPROFILE || env.HOME || os.homedir())
  const bin = platform === 'win32' ? 'uv.exe' : 'uv'
  const cands = [env.QQM_UV_PATH]
  const sep = platform === 'win32' ? ';' : ':'
  for (const dir of String(env.PATH ?? '').split(sep)) {
    if (dir) cands.push(path.join(dir.replace(/^"|"$/g, ''), bin))
  }
  cands.push(path.join(home, '.local', 'bin', bin), path.join(home, '.cargo', 'bin', bin))
  for (const file of new Set(cands.filter(Boolean))) {
    try {
      if (fs.statSync(file).isFile()) return file
    } catch {}
  }
  return bin
}

/**
 * Resolve how to invoke pybridge/qqm_bridge.py.
 * Prefers the pre-warmed pybridge/.venv python directly for fast startup;
 * falls back to `uv run --project pybridge python`.
 */
export function resolvePythonBridge(pluginRoot, options = {}) {
  const platform = options.platform ?? process.platform
  const pybridgeDir = path.join(pluginRoot, 'pybridge')
  const script = path.join(pybridgeDir, 'qqm_bridge.py')
  const venvPy = platform === 'win32'
    ? path.join(pybridgeDir, '.venv', 'Scripts', 'python.exe')
    : path.join(pybridgeDir, '.venv', 'bin', 'python')
  if (fs.existsSync(venvPy)) {
    return { command: venvPy, prefixArgs: [script], mode: 'venv', script, pybridgeDir }
  }
  const uv = resolveUv(options)
  return { command: uv, prefixArgs: ['run', '--project', pybridgeDir, 'python', script], mode: 'uv', script, pybridgeDir }
}
