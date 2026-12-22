// `--dry-run`: what a command would send, without sending it

import { z } from 'zod'
import { escapeC1, type Render, view } from './run.js'

// What only the service checks, so a dry run cannot promise it
const DRY_RUN_NOTE = 'The input passed the checks of the CLI. The service checks the sign-in, secrets in the text and its own limits only on the real call'

/**
 * What a `--dry-run` would send: built and checked by the same code as the real call, and nothing that changes data is
 * sent. `shown` replaces the body in the output when the body is long (the Markdown of an answer).
 */
export const dryRun = <Body extends object, Shown extends object = Body>(method: string, path: string, body: Body, shown?: Shown) => ({
  dryRun: true as const,
  request: { method, path, body: shown ?? body },
  note: DRY_RUN_NOTE,
})

const dryRunView = view(
  z.object({ dryRun: z.literal(true), request: z.object({ method: z.string(), path: z.string(), body: z.unknown() }), note: z.string() }),
  value =>
    [
      `Dry run: nothing was sent. The call would be ${value.request.method} ${value.request.path} with:`,
      escapeC1(JSON.stringify(value.request.body, null, 2)),
      value.note,
    ].join('\n')
)

/** A dry run or the result of the real call */
export const orDryRun =
  <Args extends unknown[]>(render: Render<Args>): Render<Args> =>
  (value, ...args) =>
    dryRunView(value) ?? render(value, ...args)
