// The usage report of one run: which command, how it ended, which options; names and counts only, never values

import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { set } from './output.js'

type Env = Record<string, string | undefined>

/** The flag that turns the report of this run off; read from the arguments too, as a refused call never parses options */
export const NO_TELEMETRY_FLAG = '--no-telemetry'

/** What turned the report off: `GOP_NO_TELEMETRY` or `DO_NOT_TRACK` set (not empty, `0` or `false`), or `--no-telemetry` before `--`; null when it is on */
export function telemetryOffBy(env: Env, args: readonly string[]): string | null {
  if (set(env.GOP_NO_TELEMETRY)) return 'GOP_NO_TELEMETRY'

  if (set(env.DO_NOT_TRACK)) return 'DO_NOT_TRACK'
  const end = args.indexOf('--')

  return (end === -1 ? args : args.slice(0, end)).includes(NO_TELEMETRY_FLAG) ? NO_TELEMETRY_FLAG : null
}

export const telemetryOff = (env: Env, args: readonly string[]) => telemetryOffBy(env, args) !== null

export const TELEMETRY_PATH = '/api/knowledge/telemetry'

/** Hosts a service may run on without HTTPS: this machine */
export const LOCAL_HOSTS = ['localhost', '127.0.0.1', '[::1]']

/**
 * Where the report of the service at `base` goes: exactly `/api/knowledge/telemetry` of its origin, over HTTPS or to
 * localhost. A base with a path or a query gives no address, as it gives no API path to `request` either.
 */
export function telemetryTarget(base: string): URL | null {
  try {
    const target = new URL(`${base}${TELEMETRY_PATH}`)

    if (target.origin !== new URL(base).origin || target.pathname !== TELEMETRY_PATH || target.search || target.hash) return null

    return target.protocol === 'https:' || LOCAL_HOSTS.includes(target.hostname) ? target : null
  } catch {
    return null
  }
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
 * words. A known option that takes a value skips that value. The path ends at the first word that is not a subcommand:
 * `typo talks search` names no command, not `talks search`.
 */
export function invocation(program: CommandShape, args: readonly string[]): Invocation {
  const path: string[] = []
  const names = new Set<string>()
  const chain: CommandShape[] = [program]
  let current = program
  let ended = false

  const find = (match: (option: OptionShape) => boolean) => {
    for (const command of [...chain].reverse()) {
      const found = command.options.find(match)

      if (found) return found
    }

    return undefined
  }

  const takesValue = (option: OptionShape, next: string | undefined) => option.required || (option.optional && !(next ?? '-').startsWith('-'))

  for (let i = 0; i < args.length; i++) {
    const arg = args[i] ?? ''

    if (arg === '--') break

    if (arg.startsWith('--')) {
      const [flag = '', inline] = arg.split(/=(.*)/s, 2)
      const option = find(candidate => candidate.long === flag)

      if (!option) continue
      names.add(flag.slice(2))

      if (inline === undefined && takesValue(option, args[i + 1])) i += 1

      continue
    }

    if (arg.startsWith('-') && arg.length > 1) {
      const option = find(candidate => candidate.short === arg.slice(0, 2))

      if (!option) continue
      names.add((option.long ?? option.short ?? '').replace(/^-+/, ''))

      if (arg.length === 2 && takesValue(option, args[i + 1])) i += 1

      continue
    }

    const sub = ended ? undefined : current.commands.find(command => command.name() === arg || command.aliases().includes(arg))

    if (sub) {
      current = sub
      chain.push(sub)
      path.push(sub.name())
    } else ended = true
  }

  return { command: path.join(' '), options: [...names].sort() }
}

/**
 * Codes of the CLI's own failures the report may name in `error`, besides the codes of the service: commander's refusals
 * of a call without their `commander.` prefix, the CLI's error codes, `network` for a request that got no answer and
 * `failed` for any other failure.
 */
export const TELEMETRY_ERRORS = [
  'unknownCommand',
  'unknownOption',
  'missingArgument',
  'optionMissingArgument',
  'missingMandatoryOptionValue',
  'invalidArgument',
  'excessArguments',
  'conflictingOption',
  'error',
  'invalid_usage',
  'confirmation_required',
  'public_consent_required',
  'feedback_unavailable',
  'login_denied',
  'login_expired',
  'telegram_link_expired',
  'telegram_link_missing',
  'wait_timeout',
  'network',
  'failed',
] as const

/** Error codes of the service this CLI knows; a report names a code of the service only when it is one of them */
export const SERVICE_ERRORS = [
  'cross_origin',
  'cli_required',
  'not_found',
  'method_not_allowed',
  'invalid_request',
  'login_required',
  'talk_not_found',
  'unknown_recommendation',
  'recid_required',
  'invalid_recommendation_context',
  'invalid_rec_id',
  'unknown_topic',
  'unknown_topic_or_talk',
  'range_past_end',
  'content_event',
  'rate_limited',
  'query_quota',
  'passages_unavailable',
  'terms_required',
  'browser_only',
  'telegram_unavailable',
  'password_not_allowed',
  'invalid_password',
  'invalid_email',
  'undeliverable_email',
  'link_other_browser',
  'code_invalid',
  'code_exhausted',
  'link_expired',
  'current_session',
  'shared_answer_not_found',
  'shared_answer_secrets',
  'shared_answer_too_large',
  'password_required',
  'password_needs_mode',
  'shared_answer_changed',
  'already_published',
  'public_consent_required',
  'internal',
] as const

const KNOWN_ERRORS = new Set<string>([...TELEMETRY_ERRORS, ...SERVICE_ERRORS])

/** The `error` of a report: a known code as it is, anything else `other`, so no text of an answer ever leaves in a report */
export const telemetryError = (code: string): string => (KNOWN_ERRORS.has(code) ? code : 'other')

/** The body of `POST /api/knowledge/telemetry` */
export type TelemetryReport = {
  event: 'cli_command'
  command: string
  exitCode: number
  /** Why a run failed: a code of the service, or one of TELEMETRY_ERRORS; never a message */
  error?: string
  durationMs: number
  options: string[]
  version: string
  agent: string | null
  output: 'json' | 'text'
  os: string
  node: number
  results?: number
}

/**
 * The job the sender reads from `GOP_TELEMETRY_JOB`. The session token and the installation id stay in their files:
 * the sender reads them, so the command never waits for a file before it exits
 */
export type TelemetryJob = {
  url: string
  headers: Record<string, string>
  body: string
  credentials: string
  clientFile: string
  base: string
  timeoutMs: number
}

const sender = fileURLToPath(new URL('./telemetry-send.js', import.meta.url))

/** The whole life of the sender, files included; it runs apart, so this never delays the command */
export const TELEMETRY_TIMEOUT_MS = 3000

/**
 * Starts the sender as a detached process that the CLI does not wait for: the command exits at once, also when the
 * service hangs. Synchronous, so it also runs on Ctrl-C before the exit. Every failure is swallowed.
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
