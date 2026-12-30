/**
 * 统一路径解析：所有数据均保存在 ~/.qqmusic-ai/ 下（支持 QQM_AI_DATA_DIR / QQM_AI_CONFIG 覆盖）。
 */
import os from 'node:os'
import path from 'node:path'

export const HOME = process.env.USERPROFILE || process.env.HOME || os.homedir() || '.'
export const dataDir = process.env.QQM_AI_DATA_DIR || path.join(HOME, '.qqmusic-ai')
export const dataPath = (...parts) => path.join(dataDir, ...parts)

export const configPath = process.env.QQM_AI_CONFIG || dataPath('config.json')
export const credentialsPath = dataPath('credentials.json')
export const draftsPath = dataPath('pending-comments.json')
export const personaPath = dataPath('persona.md')
export const quotaPath = dataPath('quota.json')
export const trafficStatePath = dataPath('traffic-state.json')
export const qrDirPath = dataPath('qr-sessions')
export const qrImagePath = dataPath('qr-latest.png')
export const diaryPublicPath = dataPath('diary-public.md')
export const diaryPrivatePath = dataPath('diary-private.md')
export const styleMemoryPath = dataPath('style-memory.json')
export const styleImagesDir = dataPath('style-images')
export const logPath = dataPath('events.jsonl')
