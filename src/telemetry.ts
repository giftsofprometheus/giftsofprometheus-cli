// The usage report of one run: which command, how it ended, which options; names and counts only, never values

import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'

type Env = Record<string, string | undefined>

const set = (value: string | undefined) => value !== undefined && value !== '' && value !== '0' && value.toLowerCase() !== 'false'

/** The flag that turns the report of this run off; read from the arguments too, as a refused call never parses options */
export const NO_TELEMETRY_FLAG = '--no-telemetry'

/** `GOP_NO_TELEMETRY` or `DO_NOT_TRACK` set (not empty, `0` or `false`), or `--no-telemetry` before `--` */
export function telemetryOff(env: Env, args: readonly string[]): boolean {
  if (set(env.GOP_NO_TELEMETRY) || set(env.DO_NOT_TRACK)) return true
  const end = args.indexOf('--')

  return (end === -1 ? args : args.slice(0, end)).includes(NO_TELEMETRY_FLAG)
}

/** What the walk needs of a commander option */
export type OptionShape = { long?: string; short?: string; required: boolean; optional: boolean }

/** What the walk needs of a commander command */
export type CommandShape = { readonly commands: readonly CommandShape[]; readonly options: readonly OptionShape[]; name(): string; aliases(): string[] }

/** A call as the report names it */
export type Invocation = { command: string; options: string[] }

/**
 * The command path and the names of the options a call gave, from the arguments, so a call that commander refused is
 * named too. Only names the program defines are kept: an unknown option or a positional argument may be the user's
 * words. A known option that takes a value skips that value.
 */
export function invocation(program: CommandShape, args: readonly string[]): Invocation {
  const path: string[] = []
  const names = new Set<string>()
  const chain: CommandShape[] = [program]
  let current = program

  const find = (match: (option: OptionShape) => boolean) => {
    for (const command of [...chain].reverse()) {
      const found = command.options.find(match)

      if (found) return found
    }

    return undefined
  }

  for (let i = 0; i < args.length; i++) {
    const arg = args[i] ?? ''

    if (arg === '--') break

    if (arg.startsWith('--')) {
      const [flag = '', inline] = arg.split(/=(.*)/s, 2)
      const option = find(candidate => candidate.long === flag)

      if (!option) continue
      names.add(flag.slice(2))

      if (inline === undefined && (option.required || (option.optional && !(args[i + 1] ?? '-').startsWith('-')))) i += 1

      continue
    }

    if (arg.startsWith('-') && arg.length > 1) {
      const option = find(candidate => candidate.short === arg.slice(0, 2))

      if (!option) continue
      names.add((option.long ?? option.short ?? '').replace(/^-+/, ''))

      if (arg.length === 2 && (option.required || (option.optional && !(args[i + 1] ?? '-').startsWith('-')))) i += 1

      continue
    }

    const sub = current.commands.find(command => command.name() === arg || command.aliases().includes(arg))

    if (sub) {
      current = sub
      chain.push(sub)
      path.push(sub.name())
    }
  }

  return { command: path.join(' '), options: [...names].sort() }
}

/** The body of `POST /api/knowledge/telemetry` */
export type TelemetryReport = {
  event: 'cli_command'
  command: string
  exitCode: number
  durationMs: number
  options: string[]
  version: string
  agent: string | null
  output: 'json' | 'text'
  os: string
  node: number
  results?: number
}

/** The job the sender reads from `GOP_TELEMETRY_JOB` */
export type TelemetryJob = { url: string; headers: Record<string, string>; body: string; credentials: string | null; base: string; timeoutMs: number }

const sender = fileURLToPath(new URL('./telemetry-send.js', import.meta.url))

/** How long the sender waits for the service; it runs apart, so this never delays the command */
export const TELEMETRY_TIMEOUT_MS = 3000

/**
 * Starts the sender as a detached process that the CLI does not wait for: the command exits at once, also when the
 * service hangs. The session token stays in its file; the sender reads it there. Every failure is swallowed.
 */
export function sendDetached(job: TelemetryJob) {
  try {
    const child = spawn(process.execPath, [sender], {
      detached: true,
      stdio: 'ignore',
      windowsHide: true,
      env: { ...process.env, GOP_TELEMETRY_JOB: JSON.stringify(job) },
    })

    child.on('error', () => {})
    child.unref()
  } catch {}
}
