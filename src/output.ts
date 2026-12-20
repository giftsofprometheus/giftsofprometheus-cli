// Who reads the output and in which form: JSON for an agent or a pipe, text for a person in a terminal

/**
 * Variables that coding agents set in the shells they run, and the name each one stands for. `CURSOR_TRACE_ID` is not
 * here: Cursor sets it in the terminal of a person too.
 */
const AGENT_VARIABLES: ReadonlyArray<readonly [string, string]> = [
  ['CLAUDECODE', 'claude-code'],
  ['CLAUDE_CODE', 'claude-code'],
  ['CODEX_SANDBOX', 'codex'],
  ['CODEX_CI', 'codex'],
  ['CODEX_THREAD_ID', 'codex'],
  ['CURSOR_AGENT', 'cursor'],
  ['GEMINI_CLI', 'gemini-cli'],
  ['CLINE_ACTIVE', 'cline'],
  ['OPENCODE', 'opencode'],
  ['OPENCODE_CLIENT', 'opencode'],
  ['AUGMENT_AGENT', 'augment'],
  ['ANTIGRAVITY_AGENT', 'antigravity'],
  ['COPILOT_MODEL', 'copilot'],
  ['COPILOT_ALLOW_ALL', 'copilot'],
  ['GROK_AGENT', 'grok'],
  ['AI_AGENT', 'agent'],
]

type Env = Record<string, string | undefined>

/** A variable that is on: set, and neither empty, 0 nor false */
export const set = (value: string | undefined) => value !== undefined && value !== '' && value !== '0' && value.toLowerCase() !== 'false'

export type DetectedAgent = { agent: boolean; name?: string; source?: string }

/**
 * The agent that runs the CLI. `GOP_AGENT=0` turns the detection off, `GOP_AGENT=1` says an agent runs it without naming
 * one. `name` is a short label, absent when the agent is unknown.
 */
export function detectAgent(env: Env): DetectedAgent {
  if (env.GOP_AGENT === '0') return { agent: false, source: 'GOP_AGENT' }
  const found = AGENT_VARIABLES.find(([variable]) => set(env[variable]))

  if (found) return { agent: true, name: found[1], source: found[0] }

  return env.GOP_AGENT === '1' ? { agent: true, source: 'GOP_AGENT' } : { agent: false }
}

/**
 * A person can answer a prompt in this process: no agent runs it and stdin and stderr are terminals. Apart from the output
 * mode: an agent in a terminal that asked for text is still an agent.
 */
export const personAtTerminal = (env: Env, stdinIsTerminal: boolean, stderrIsTerminal: boolean) =>
  !detectAgent(env).agent && stdinIsTerminal && stderrIsTerminal

export type OutputMode = 'json' | 'text'

/** Why the CLI chose its output mode; `doctor` and `commands` show it */
export type OutputReason = 'flag' | 'env' | 'agent' | 'pipe' | 'terminal'

export type Output = { mode: OutputMode; reason: OutputReason; agent: string | null; detail: string }

export const OUTPUT_MODES = ['text', 'json'] as const

/**
 * The order: an explicit flag (`--json`, `--text`, `-o`), then `GOP_OUTPUT`, then an agent or a stdout that is not a
 * terminal gives JSON, else text. `flag` is the mode the flags asked for; `envMode` the valid value of `GOP_OUTPUT`.
 */
export function resolveOutput(flag: OutputMode | undefined, env: Env, stdoutIsTerminal: boolean): Output {
  const detected = detectAgent(env)
  const agent = detected.agent ? (detected.name ?? 'unknown') : null

  if (flag) return { mode: flag, reason: 'flag', agent, detail: `--${flag === 'json' ? 'json' : 'text'} or -o ${flag}` }

  const fromEnv = env.GOP_OUTPUT

  if (fromEnv === 'json' || fromEnv === 'text') return { mode: fromEnv, reason: 'env', agent, detail: `GOP_OUTPUT=${fromEnv}` }

  if (detected.agent) return { mode: 'json', reason: 'agent', agent, detail: `${detected.source} is set` }

  if (!stdoutIsTerminal) return { mode: 'json', reason: 'pipe', agent, detail: 'stdout is not a terminal' }

  return { mode: 'text', reason: 'terminal', agent, detail: 'a person in a terminal' }
}
