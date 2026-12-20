// Child processes of the launcher: each in its own process group (a terminal Ctrl-C reaches only the launcher,
// which then stops them in order), output appended to a log file, pids recorded so a launcher that was killed
// outright can have its leftovers cleaned up on the next start.
import { type ChildProcess, execFileSync, spawn } from 'node:child_process'
import { existsSync, openSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { stopProcess } from './anvil.ts'

export type Child = { name: string; proc: ChildProcess; log: string; marker: string }
type PidEntry = { pid: number; name: string; marker: string }

const alive = (pid: number) => {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

const commandOf = (pid: number) => {
  try {
    return execFileSync('ps', ['-p', String(pid), '-o', 'command='], { encoding: 'utf8' }).trim()
  } catch {
    return ''
  }
}

/** Stops processes from an earlier run that was killed before it could clean up. Returns their names. */
export async function stopLeftovers(pidFile: string): Promise<string[]> {
  if (!existsSync(pidFile)) return []
  let entries: PidEntry[] = []
  try {
    entries = JSON.parse(readFileSync(pidFile, 'utf8')) as PidEntry[]
  } catch {}
  const found = entries.filter(e => alive(e.pid) && commandOf(e.pid).includes(e.marker))
  for (const e of found) process.kill(e.pid, 'SIGTERM')
  for (let i = 0; i < 100 && found.some(e => alive(e.pid)); i++) await new Promise(r => setTimeout(r, 100))
  for (const e of found) if (alive(e.pid)) process.kill(e.pid, 'SIGKILL')
  rmSync(pidFile, { force: true })
  return found.map(e => e.name)
}

export class ProcessGroup {
  readonly children: Child[] = []
  stopping = false
  private pidFile: string
  private onUnexpectedExit: (c: Child, code: number | null) => void
  constructor(pidFile: string, onUnexpectedExit: (c: Child, code: number | null) => void) {
    this.pidFile = pidFile
    this.onUnexpectedExit = onUnexpectedExit
  }

  private record() {
    const entries: PidEntry[] = this.children
      .filter(c => c.proc.pid)
      .map(c => ({ pid: c.proc.pid as number, name: c.name, marker: c.marker }))
    writeFileSync(this.pidFile, JSON.stringify(entries, null, 2))
  }

  /** Adds an already spawned process (e.g. anvil). `marker` is a substring of its command line. */
  adopt(name: string, proc: ChildProcess, log: string, marker: string): Child {
    if (this.stopping) proc.kill('SIGTERM') // started while shutting down: don't let it outlive the launcher
    const c = { name, proc, log, marker }
    this.children.push(c)
    this.record()
    proc.once('exit', code => {
      if (!this.stopping) this.onUnexpectedExit(c, code)
    })
    return c
  }

  spawn(name: string, command: string, args: string[], opts: { env: Record<string, string>; cwd: string; log: string }): Child {
    const out = openSync(opts.log, 'a')
    const proc = spawn(command, args, { cwd: opts.cwd, env: opts.env, stdio: ['ignore', out, out], detached: true })
    return this.adopt(name, proc, opts.log, args.at(-1) ?? command)
  }

  /** Stops the given children (default: all, newest first), SIGTERM then SIGKILL after `timeoutMs`. */
  async stop(which: Child[] = [...this.children].reverse(), timeoutMs = 5000) {
    this.stopping = true
    await Promise.all(which.map(c => stopProcess(c.proc, timeoutMs)))
  }

  /** Last resort when the launcher exits without stopping its children: SIGKILL whatever still runs. */
  killAll() {
    for (const c of this.children) if (c.proc.exitCode === null && c.proc.signalCode === null) c.proc.kill('SIGKILL')
  }

  clearPidFile() {
    rmSync(this.pidFile, { force: true })
  }
}
