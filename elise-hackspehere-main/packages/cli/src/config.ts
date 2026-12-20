import { existsSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { ensureSecureDir, writeSecureFile } from './security.ts'

export interface CliConfig {
  consortiumRpc: string
  publicRpc: string
  anchorAddress: string
  portalUrl?: string
  format?: 'text' | 'json'
}

export const DEFAULT_CONFIG: CliConfig = {
  consortiumRpc: 'http://127.0.0.1:8545',
  publicRpc: 'https://sepolia.base.org',
  anchorAddress: '0x93b2CCBb4ecf21f8104efe8801265794a7BCC7d1', // Base Sepolia AnchorRegistry
  portalUrl: 'http://127.0.0.1:3001',
  format: 'text',
}

export function getConfigFilePath(): string {
  return join(homedir(), '.config', 'elise', 'config.json')
}

export function loadCliConfig(): CliConfig {
  const filePath = getConfigFilePath()
  if (!existsSync(filePath)) {
    return { ...DEFAULT_CONFIG }
  }
  try {
    const raw = readFileSync(filePath, 'utf8')
    const parsed = JSON.parse(raw)
    return { ...DEFAULT_CONFIG, ...parsed }
  } catch {
    return { ...DEFAULT_CONFIG }
  }
}

export function saveCliConfig(config: Partial<CliConfig>): CliConfig {
  const current = loadCliConfig()
  const updated = { ...current, ...config }
  const filePath = getConfigFilePath()
  ensureSecureDir(dirname(filePath))
  writeSecureFile(filePath, JSON.stringify(updated, null, 2))
  return updated
}
