// Exit codes say who acts next: the agent itself, the agent after fixing the call, a person, or the agent again later

export const EXIT = {
  /** Done */
  ok: 0,
  /** Failed: the message says why; repeating the same call will not help unless it says so */
  error: 1,
  /** A bad call: an unknown command, option or value. The agent fixes the call itself */
  usage: 2,
  /** A person is needed: sign in, confirm in the browser or in Telegram, agree to publish. End the turn and give them the link or the question */
  person: 3,
  /** Still waiting for a person: the output names the command that continues the wait */
  pending: 4,
  /** Interrupted with Ctrl-C */
  interrupted: 130,
} as const

export type ExitCode = (typeof EXIT)[keyof typeof EXIT]

/** The code of a CLI error about the call itself */
export const USAGE_CODE = 'invalid_usage'

/**
 * Error codes, of the service and of the CLI, and the exit code each one gives. A code not listed gives 1, and so does an
 * error without a code, except HTTP 401, which gives 3.
 */
export const EXIT_BY_CODE = new Map<string, ExitCode>([
  // The CLI's own
  [USAGE_CODE, EXIT.usage],
  ['confirmation_required', EXIT.person],
  ['still_pending', EXIT.pending],
  // The service's
  ['login_required', EXIT.person],
  ['terms_required', EXIT.person],
  ['public_consent_required', EXIT.person],
  ['password_required', EXIT.person],
  ['invalid_request', EXIT.usage],
  ['invalid_rec_id', EXIT.usage],
  // A --from past the end of the talk: the service names the length and the units
  ['range_past_end', EXIT.usage],
  ['recid_required', EXIT.usage],
  ['invalid_recommendation_context', EXIT.usage],
  ['unknown_recommendation', EXIT.usage],
  ['password_needs_mode', EXIT.usage],
  ['unknown_topic', EXIT.usage],
  ['unknown_topic_or_talk', EXIT.usage],
  ['shared_answer_too_large', EXIT.usage],
])

export function exitFor(status: number, code: string | undefined): ExitCode {
  const known = code === undefined ? undefined : EXIT_BY_CODE.get(code)

  return known ?? (status === 401 ? EXIT.person : EXIT.error)
}

/** What each exit code means, for `commands`, the README and the skill */
export const EXIT_TABLE: ReadonlyArray<{ code: ExitCode; meaning: string }> = [
  { code: EXIT.ok, meaning: 'done' },
  {
    code: EXIT.error,
    meaning:
      'failed; read error.message and error.code on stderr. A sign-in that ended (declined or expired) prints its outcome on stdout instead: signedIn false, status, message',
  },
  { code: EXIT.usage, meaning: 'bad call: an unknown command, option or value, or a request the service refused as invalid; fix the call' },
  { code: EXIT.person, meaning: 'a person is needed (sign in, confirm, agree); give them the link or the question and end the turn' },
  { code: EXIT.pending, meaning: 'still waiting for a person; run the command in nextStep to keep waiting' },
  { code: EXIT.interrupted, meaning: 'interrupted with Ctrl-C' },
]

/** `--no-fail` turns 1, 3 and 4 into 0, for CI; a bad call (2) and Ctrl-C (130) stay */
export const softened = (code: ExitCode, noFail: boolean): number =>
  noFail && (code === EXIT.error || code === EXIT.person || code === EXIT.pending) ? EXIT.ok : code
