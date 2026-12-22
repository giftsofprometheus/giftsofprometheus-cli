// feedback: what an agent tells the project about the CLI

import { z } from 'zod'
import { type Command } from 'commander'
import { type CommandContext } from '../context.js'
import { detectAgent } from '../output.js'
import { version } from '../package.js'
import { FEEDBACK_PLACEHOLDER } from '../run.js'
import { textOrStdin } from '../stdin.js'
import { ApiError, UsageError } from '../transport.js'

const FEEDBACK_TEXT_MAX = 2000

const FEEDBACK_COMMAND_MAX = 200

export function register(program: Command, { run, request }: CommandContext) {
  program
    .command('feedback')
    .description(
      "Tell the Gifts of Prometheus project where this CLI let the agent down: an error that made no sense, a missing option, a wrong result. Sent with the user's session when signed in, so the project sees whose it is; keep the user's data out of the text. A JSON error of the CLI carries a ready feedback command"
    )
    .argument('<text...>', 'what went wrong and what was expected, 3-2000 characters; - reads it from stdin')
    .option('--command <command>', 'the command that failed, e.g. "talks search"')
    .action(
      run(
        async (words: string[], o: { command?: string }) => {
          const given = await textOrStdin(words, FEEDBACK_TEXT_MAX)

          const input = z
            .object({ text: z.string().trim().min(3).max(FEEDBACK_TEXT_MAX), command: z.string().trim().min(1).max(FEEDBACK_COMMAND_MAX).optional() })
            .safeParse({ text: given, command: o.command })

          if (!input.success)
            throw new UsageError(`Use: feedback [--command <command>] -- '<3-${FEEDBACK_TEXT_MAX} characters>' (or - to read the text from stdin)`)

          // The ready command of an error, sent as it is
          if (input.data.text.includes(FEEDBACK_PLACEHOLDER)) throw new UsageError(`Replace ${FEEDBACK_PLACEHOLDER} with what went wrong and what you expected`)

          const agent = detectAgent(process.env).name

          // With the session when signed in: the project sees whose it is, and the member's daily limit applies. Never repeated, so it arrives once
          const data = await request(
            '/api/knowledge/feedback',
            'POST',
            { text: input.data.text, ...(input.data.command ? { command: input.data.command } : {}), version, ...(agent ? { agent } : {}) },
            true,
            { retry: false }
          ).catch(e => {
            // A service from before feedback: the path is unknown there, and a repeat cannot help
            if (e instanceof ApiError && e.status === 404)
              throw new ApiError(
                'This version of the service does not take feedback yet',
                404,
                'feedback_unavailable',
                'Do not send it again; go on with the task'
              )
            throw e
          })

          return { data }
        },
        () => 'Thank you: the feedback reached the project.'
      )
    )
}
