import { spawn } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { isAbsolute, normalize, relative, resolve } from 'node:path'

/**
 * Validates project or contract identifier to prevent directory traversal or invalid filesystem characters.
 */
export function validateProjectName(name: string): string {
  const trimmed = name.trim()
  if (!trimmed) {
    throw new Error('Project name cannot be empty')
  }
  if (!/^[a-zA-Z0-9_-]+$/.test(trimmed)) {
    throw new Error(`Invalid project name "${trimmed}". Only alphanumeric characters, dashes, and underscores are allowed.`)
  }
  return trimmed
}

/**
 * Safely resolves a path relative to a base directory, ensuring it does not escape the boundary.
 */
export function safeResolvePath(baseDir: string, targetPath: string): string {
  const resolvedBase = resolve(baseDir)
  const resolvedTarget = isAbsolute(targetPath) ? resolve(targetPath) : resolve(resolvedBase, targetPath)
  const rel = relative(resolvedBase, resolvedTarget)

  if (rel.startsWith('..') || isAbsolute(rel)) {
    throw new Error(`Security Violation: Target path "${targetPath}" escapes base directory "${baseDir}".`)
  }

  return normalize(resolvedTarget)
}

/**
 * Securely launches the user's default browser using spawn (avoiding raw shell exec command injection).
 */
export function openBrowserSecure(targetUrl: string): void {
  try {
    const parsed = new URL(targetUrl)
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      throw new Error(`Disallowed protocol "${parsed.protocol}". Only HTTP and HTTPS are permitted.`)
    }

    let command = 'xdg-open'
    let args: string[] = [parsed.href]

    if (process.platform === 'darwin') {
      command = 'open'
    } else if (process.platform === 'win32') {
      command = 'cmd.exe'
      args = ['/c', 'start', '', parsed.href]
    }

    const child = spawn(command, args, {
      stdio: 'ignore',
      detached: true,
    })
    child.unref()
  } catch (err) {
    console.warn(`Could not open browser automatically: ${(err as Error).message}`)
    console.log(`Please manually open this URL in your browser:\n  ${targetUrl}\n`)
  }
}

/**
 * Ensures a directory exists with strict permissions (0o700 - owner read/write/execute only).
 */
export function ensureSecureDir(dirPath: string): void {
  if (!existsSync(dirPath)) {
    mkdirSync(dirPath, { recursive: true, mode: 0o700 })
  }
  try {
    chmodSync(dirPath, 0o700)
  } catch {
    // Non-posix fallback
  }
}

/**
 * Writes a sensitive file (tokens, keys) with strict permissions (0o600 - owner read/write only).
 */
export function writeSecureFile(filePath: string, content: string): void {
  writeFileSync(filePath, content, { encoding: 'utf8', mode: 0o600 })
  try {
    chmodSync(filePath, 0o600)
  } catch {
    // Non-posix fallback
  }
}
