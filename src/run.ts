// One run of the CLI, from the parsed options to the exit code: what a command returns, how it is printed, what an error
// looks like, the sign-in in the middle of a command, and the usage report at the end

import type { Command } from 'commander'
import { z } from 'zod'
import * as text from './render.js'
import { printable } from './render.js'
import { listShape } from './agent-view.js'
import { EXIT, type ExitCode, exitFor, softened, USAGE_CODE } from './exit.js'
import { commandPath } from './manifest.js'
import { type Output, OUTPUT_MODES, type OutputMode, personAtTerminal, resolveOutput } from './output.js'
import { detectedLauncher, jsonLauncher, shellQuote, version } from './package.js'
import { clientFile, credentials, releaseLocks } from './state.js'
import { invocation, sendDetached, TELEMETRY_TIMEOUT_MS, telemetryError, telemetryOffBy, type TelemetryReport, telemetryTarget } from './telemetry.js'
import { ApiError, base, DeadlineReached, rawBody, TransportError, UsageError } from './transport.js'

/** What a command gives back: its result and what the run has to know besides it */
export type Result = {
  data: unknown
  /** How many results a search found, for the usage report; its query is never reported */
  results?: number | undefined
  /** A result that is not an error but needs a person (3), is still waiting (4) or ended without what was asked (1) */
  exit?: ExitCode
  /** The code the usage report gives an `exit` of 1 */
  error?: string
  /** The answer could not be checked: the text form shows it as JSON instead of reading it */
  unchecked?: boolean
}

/** Everything a run learns on its way; the output, the exit code and the usage report are read from here only */
export type RunState = {
  /** The command that runs; unknown when commander refused the call before it */
  command?: string
  /** Resolved once the options are parsed */
  output?: Output
  /** Next steps, told on stderr after the output, so a person reads them last and stdout stays the result */
  hints: Array<{ json: string; human: string | null }>
  results?: number | undefined
  /** The exit code of a command that did not fail, applied after its output */
  outcome: ExitCode
  /** The exit code of the run before `--no-fail` */
  exit: ExitCode
  /** Why the run failed: a code of the service or of the CLI, never a message */
  error?: string
  /** An error was printed: stderr holds that one document, so no notice of an update follows */
  failed: boolean
  /** No notice of an update: the command reports the same state itself */
  quiet: boolean
  /** When the command ended, before the daily update check, which is not part of its time */
  finishedMs?: number
  /** The usage report went out, or there is nothing to report (`--help`, `--version`). Once: Ctrl-C may come after a finished run */
  reported: boolean
}

/** How a command prints its result besides the text of `Render` */
export type Printing = {
  /** What JSON shows instead of the result as it is: `agentView` for a command that prints talks. `--raw` never takes it */
  view?: (value: unknown) => unknown
}

/** Turns a command's result into text for a person; null when the result has an unexpected shape */
export type Render<Args extends unknown[]> = (value: unknown, ...args: Args) => string | null

/** A renderer that checks the shape first, so a service change shows the JSON instead of crashing the command */
export const view =
  <T, Args extends unknown[] = unknown[]>(schema: z.ZodType<T>, format: (value: T, ...args: Args) => string): Render<Args> =>
  (value, ...args) => {
    const parsed = schema.safeParse(value)

    try {
      return parsed.success ? format(parsed.data, ...args) : null
    } catch {
      return null
    }
  }

// JSON.stringify escapes C0 control characters but not DEL and C1; a person's terminal would interpret those
// oxlint-disable-next-line no-control-regex -- matching control characters is the purpose of this expression
export const escapeC1 = (json: string) => json.replace(/[\u007f-\u009f]/g, c => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`)

/** JSON for a stream that is a terminal gets DEL and C1 escaped, as a person's terminal would act on them; a pipe gets it as it is */
const forTerminal = (json: string, stream: NodeJS.WriteStream) => (stream.isTTY ? escapeC1(json) : json)

/**
 * The hints of a JSON result also in it, as `next`, first: an agent that drops stderr (`2>/dev/null`) still reads them,
 * and a client that cuts a long output keeps them. They stay on stderr too, where older skills look for them.
 */
function withNext(value: unknown, lines: ReadonlyArray<{ json: string }>) {
  const record = listShape.safeParse(value)

  if (!record.success || Array.isArray(value) || !lines.length) return value

  return { next: lines.map(line => line.json.replace(/^Next: /, '')), ...record.data }
}

// What an agent must do on 401. It is in the error itself, so an agent without the skill also knows to sign the user in
const SIGN_IN_STEPS =
  'This needs the user to sign in. If the user did not ask for this exact action, offer the sign-in in one line and wait for their agreement. Then run `login --start` with the same launcher, give the user the link and the code in one message and end your turn, so they see them; when they reply, run `login --wait` (it waits for the confirmation), then repeat this command.'

export const FEEDBACK_PLACEHOLDER = '<what went wrong and what you expected>'

/**
 * A failure of the CLI itself, which the project may want to hear about: an exception of its own, an answer of a shape it
 * cannot read, or a service failure (5xx) without a code. Never an answer the service explains with a code or a 4xx,
 * the network, a wait or a sign-in that ended, nor a state of this machine the message already explains.
 */
export function cliFailure(e: unknown): boolean {
  if (!(e instanceof ApiError)) return true

  if (e instanceof TransportError || e instanceof DeadlineReached) return false

  return e.code === undefined && e.status >= 500
}

/** The output mode the arguments ask for (`--json`, `--text`, `-o`, `--output`), read without commander: the first one given */
function outputInArgs(args: readonly string[]): OutputMode | undefined {
  for (let i = 0; i < args.length; i++) {
    const arg = args[i] ?? ''

    const value =
      arg === '--json'
        ? 'json'
        : arg === '--text'
          ? 'text'
          : arg === '-o' || arg === '--output'
            ? args[i + 1]
            : arg.startsWith('--output=')
              ? arg.slice('--output='.length)
              : arg.startsWith('-o') && arg.length > 2
                ? arg.slice(2)
                : undefined

    if (arg === '--') break
    const mode = OUTPUT_MODES.find(candidate => candidate === value)

    if (mode) return mode
  }

  return undefined
}

/**
 * The run of this process. `signIn` signs a person at the terminal in while a command waits; `updateNotice` tells of an
 * update after a command that is done.
 */
export function createRun(program: Command, { signIn, updateNotice }: { signIn: () => Promise<void>; updateNotice: () => Promise<void> }) {
  const state: RunState = { hints: [], outcome: EXIT.ok, exit: EXIT.ok, failed: false, quiet: false, reported: false }

  /** The output mode the flags ask for; two different ones are refused */
  function outputFlag(): OutputMode | undefined {
    const options = program.opts<{ json?: boolean; text?: boolean; output?: OutputMode }>()
    const fromOption = options.output !== undefined && program.getOptionValueSource('output') === 'cli' ? options.output : undefined
    const asked = new Set([...(options.json ? ['json' as const] : []), ...(options.text ? ['text' as const] : []), ...(fromOption ? [fromOption] : [])])

    if (asked.size > 1) throw new UsageError('Choose one output mode: --json, --text or -o text|json')

    return [...asked][0]
  }

  /** The output mode of the run; before the options are parsed (a parse error) a conflict of flags falls back to the environment */
  function output(): Output {
    if (state.output) return state.output

    let flag: OutputMode | undefined

    try {
      flag = outputFlag()
    } catch {
      flag = undefined
    }

    return resolveOutput(flag, process.env, Boolean(process.stdout.isTTY))
  }

  const jsonMode = () => output().mode === 'json'

  const cmd = () => (jsonMode() ? jsonLauncher : detectedLauncher)

  /** `human` replaces the line for a person; null shows nothing, when the text output already says it */
  const hint = (json: string, human: string | null = json) => state.hints.push({ json: printable(json), human: human === null ? null : printable(human) })

  // JSON mode: one JSON document for agents. Text mode: text for a person, or indented JSON where a command has no text form
  function out<Args extends unknown[]>({ data: value, unchecked }: Result, render: Render<Args> | undefined, { view }: Printing, args: Args) {
    const json = jsonMode()
    const raw = program.opts<{ raw?: boolean }>().raw ? rawBody(value) : undefined

    if (program.opts<{ raw?: boolean }>().raw)
      // The answer as the service sent it; a terminal still gets DEL and C1 escaped. A result the CLI builds itself stays its JSON
      console.log(raw === undefined ? JSON.stringify(value) : process.stdout.isTTY ? escapeC1(raw) : raw)
    else
      console.log(
        json
          ? forTerminal(JSON.stringify(withNext(view ? view(value) : value, state.hints)), process.stdout)
          : ((unchecked ? null : render?.(value, ...args)) ?? escapeC1(JSON.stringify(value, null, 2)))
      )

    for (const line of state.hints.splice(0)) {
      if (json) console.error(line.json)
      else if (line.human !== null) console.error(text.dim(line.human))
    }
  }

  const interactive = () => !jsonMode() && personAtTerminal(process.env, Boolean(process.stdin.isTTY), Boolean(process.stderr.isTTY))

  /** The exit code of the run, softened by `--no-fail`; the last call wins */
  function exit(code: ExitCode) {
    state.exit = code
    process.exitCode = softened(code, program.opts<{ fail?: boolean }>().fail === false)
  }

  /**
   * A ready command an agent runs to tell the project where the CLI let it down, as hog does. The agent fills in what went
   * wrong; the skill says when to send it. Not on errors of `feedback` itself.
   */
  function feedbackCommand(): string | undefined {
    if (state.command === 'feedback') return undefined

    return `${cmd()} feedback${state.command ? ` --command ${shellQuote(state.command)}` : ''} -- '${FEEDBACK_PLACEHOLDER}'`
  }

  /** The error as one document: on stderr in JSON mode, so stdout holds only data; as lines for a person in text mode */
  function printError(error: {
    message: string
    status: number
    code?: string
    nextStep?: string
    findings?: Array<{ kind: string; excerpt: string; line: number }>
    /** A failure of the CLI that the project may want to hear about: exit 1 and not the network */
    reportable?: boolean
  }) {
    const { message, status, code, nextStep, findings } = error
    const feedback = error.reportable ? feedbackCommand() : undefined

    state.failed = true

    if (jsonMode())
      console.error(
        forTerminal(
          JSON.stringify({
            error: {
              message,
              status,
              ...(code ? { code } : {}),
              ...(nextStep ? { nextStep } : {}),
              ...(findings ? { findings } : {}),
              ...(feedback ? { feedback } : {}),
            },
          }),
          process.stderr
        )
      )
    else {
      console.error(printable(message))

      for (const found of findings ?? []) console.error(`  line ${found.line}: ${found.kind} ${found.excerpt}`)

      if (nextStep) console.error(`Next: ${printable(nextStep)}`)
    }
  }

  function run<Args extends unknown[]>(fn: (...args: Args) => Promise<Result>, render?: Render<Args>, printing: Printing = {}) {
    return async (...args: Args) => {
      const attempt = async () => {
        const result = await fn(...args)

        state.results = result.results
        state.outcome = result.exit ?? EXIT.ok

        if (result.error) state.error = result.error
        out(result, render, printing, args)
      }

      try {
        try {
          await attempt()
        } catch (e) {
          // A person in a terminal is taken through the browser confirmation and gets the answer, instead of an error to act on.
          // The whole command runs again: the service refuses with 401 before it changes anything
          if (!(e instanceof ApiError && e.status === 401 && interactive())) throw e
          await signIn()
          await attempt()
        }

        exit(state.outcome)
      } catch (e) {
        state.hints.length = 0
        const message = e instanceof Error ? e.message : 'Unknown error'
        const status = e instanceof ApiError ? e.status : 1
        const code = e instanceof ApiError ? e.code : undefined
        // On 401 the CLI's own steps win: they say how to sign in from an agent, which the service cannot know. A person runs login
        const signInStep = jsonMode() ? SIGN_IN_STEPS : `sign in with ${cmd()} login, then repeat this command`
        const nextStep = status === 401 ? signInStep : e instanceof ApiError ? e.nextStep : undefined

        const exitCode = exitFor(status, code)

        state.error = e instanceof TransportError ? 'network' : (code ?? 'failed')
        printError({
          message,
          status,
          ...(code ? { code } : {}),
          ...(nextStep ? { nextStep } : {}),
          ...(e instanceof ApiError && e.findings ? { findings: e.findings } : {}),
          reportable: exitCode === EXIT.error && cliFailure(e),
        })
        exit(exitCode)
      }
    }
  }

  /**
   * The usage report of this run (README, «Телеметрия»): the command path, the exit code before `--no-fail` and the code of
   * the failure, the time, the names of the options given, the version, the agent and the output mode, the OS and the
   * Node.js major, the number of results of a search. Never a value, a query, a slug, a path or a message. Sent by a
   * detached process, so the command never waits for it; nothing is sent with --no-telemetry, GOP_NO_TELEMETRY or
   * DO_NOT_TRACK, or to a service without HTTPS outside localhost. Once per run, Ctrl-C included.
   */
  function reportRun() {
    const args = process.argv.slice(2)

    if (state.reported || telemetryOffBy(process.env, args)) return
    state.reported = true
    const target = telemetryTarget(base)

    if (!target) return
    const called = invocation(program, args)
    // A call commander refused parsed no options: its output flag is taken from the arguments
    const shown = state.output ?? resolveOutput(outputInArgs(args), process.env, Boolean(process.stdout.isTTY))

    const report: TelemetryReport = {
      event: 'cli_command',
      command: state.command ?? called.command,
      exitCode: state.exit,
      ...(state.exit !== EXIT.ok && state.error ? { error: telemetryError(state.error) } : {}),
      durationMs: Math.round(state.finishedMs ?? performance.now()),
      options: called.options,
      version,
      agent: shown.agent,
      output: shown.mode,
      os: process.platform,
      node: Number(process.versions.node.split('.')[0]),
      ...(state.results === undefined ? {} : { results: state.results }),
    }

    sendDetached({
      url: target.href,
      headers: { 'Content-Type': 'application/json', 'X-Knowledge-Client': 'agent', 'User-Agent': `giftsofprometheus/${version}` },
      body: JSON.stringify(report),
      credentials,
      clientFile,
      base,
      timeoutMs: TELEMETRY_TIMEOUT_MS,
    })
  }

  /** Parses the arguments, runs the command and sees the run to its end */
  function start() {
    program.hook('preAction', (_, action) => {
      state.command = commandPath(action)
      state.output = resolveOutput(outputFlag(), process.env, Boolean(process.stdout.isTTY))
      state.quiet = action.name() === 'doctor' || action.name() === 'skill' || action.parent?.name() === 'skill'
    })

    // Ctrl-C ends the run at once; a wait for a person stays on the service and continues with --wait. The report starts
    // before the exit: it is a detached process, so the exit does not wait for it
    process.on('SIGINT', () => {
      state.exit = EXIT.interrupted

      releaseLocks()
      state.finishedMs ??= performance.now()

      reportRun()
      process.exit(EXIT.interrupted)
    })

    program
      .parseAsync()
      // The daily check runs after the command, so it never delays or breaks its output. Not after an error, a person needed (3)
      // or a wait still pending (4): the run already said what comes next
      .then(() => {
        state.finishedMs ??= performance.now()

        return state.quiet || state.failed || state.outcome !== EXIT.ok ? undefined : updateNotice()
      })
      .catch(e => {
        state.finishedMs ??= performance.now()
        const thrown = z.object({ code: z.string(), exitCode: z.number().optional() }).safeParse(e)
        const thrownCode = thrown.success ? thrown.data.code : ''

        // Help asked for (`--help`, `help`) and the version are answers; a group called without its command is a bad call
        if (
          thrownCode === 'commander.helpDisplayed' ||
          thrownCode === 'commander.version' ||
          (thrownCode === 'commander.help' && thrown.data?.exitCode === 0)
        ) {
          state.reported = true

          return
        }

        if (thrownCode === 'commander.help') {
          state.error = USAGE_CODE
          const group = invocation(program, process.argv.slice(2)).command
          const parent = group ? group.split(' ').reduce<Command | undefined>((at, name) => at?.commands.find(c => c.name() === name), program) : program
          const names = (parent?.commands ?? []).map(c => c.name()).filter(name => name !== 'help')

          // A person already read the usage commander printed
          if (jsonMode())
            printError({
              message: `${group || 'giftsofprometheus'} needs a command: ${names.join(', ')}`,
              status: EXIT.usage,
              code: USAGE_CODE,
              nextStep: `Run ${cmd()}${group ? ` ${group}` : ''} --help for the commands and their options`,
            })
          exit(EXIT.usage)

          return
        }

        const commander = thrownCode.startsWith('commander.')
        const usage = commander || (e instanceof ApiError && e.code === USAGE_CODE)

        state.error = commander ? thrownCode.slice('commander.'.length) : e instanceof ApiError && e.code ? e.code : 'failed'
        const message = printable(String(e.message).replace(/\s*\n\s*/g, ' ')).replace(/^error: /, '')

        // A person already read commander's own message with the usage line
        if (jsonMode() || !commander) printError({ message, status: usage ? EXIT.usage : EXIT.error, ...(usage ? { code: USAGE_CODE } : {}) })
        exit(usage ? EXIT.usage : EXIT.error)
      })
      .then(reportRun)
      .catch(() => {})
  }

  return { state, run, start, hint, cmd, output, jsonMode }
}
