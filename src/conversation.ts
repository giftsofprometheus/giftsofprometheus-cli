// The number of the agent's chat a request comes from: a hash of the session id the agent gives its shells, never the id itself

import { createHash } from 'node:crypto'
import { set } from './output.js'
import { telemetryOff } from './telemetry.js'

type Env = Record<string, string | undefined>

export const CONVERSATION_HEADER = 'X-Conversation-Id'

/** The service reads the number only here, so no other request carries it */
const CONVERSATION_PATH = '/api/knowledge/'

/**
 * Agents that name their session in the shells they run, and the variables that hold it, the first one set wins. A
 * session keeps its id when it is resumed or compacted. `CODEX_SESSION_ID` is the id of the main session also in a
 * subagent, whose own id is `CODEX_THREAD_ID`; older versions of Codex set only the second.
 */
const SESSION_VARIABLES: ReadonlyArray<readonly [agent: string, variables: readonly string[]]> = [
  ['claude-code', ['CLAUDE_CODE_SESSION_ID']],
  ['codex', ['CODEX_SESSION_ID', 'CODEX_THREAD_ID']],
  ['opencode', ['OPENCODE_SESSION_ID']],
]

/**
 * 32 hex characters of a SHA-256, or null when no agent names a session. An agent started by another one inherits the
 * variables of the outer one, and nothing tells which is the inner, so the number is of all of them: two chats of the
 * inner agent never share one.
 */
export function conversationNumber(env: Env): string | null {
  const sessions = SESSION_VARIABLES.flatMap(([agent, variables]) => {
    const id = variables.map(variable => env[variable]).find(set)

    return id === undefined ? [] : [[agent, id]]
  })

  if (!sessions.length) return null

  return createHash('sha256')
    .update(`giftsofprometheus conversation\n${JSON.stringify(sessions)}`)
    .digest('hex')
    .slice(0, 32)
}

/** The header of a request to `path`; none where the usage report is turned off, as the same switches cover both */
export function conversationHeader(path: string, env: Env, args: readonly string[]): Record<string, string> {
  if (!path.startsWith(CONVERSATION_PATH) || telemetryOff(env, args)) return {}
  const number = conversationNumber(env)

  return number === null ? {} : { [CONVERSATION_HEADER]: number }
}
