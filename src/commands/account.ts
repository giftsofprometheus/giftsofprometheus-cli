// login, logout, whoami: the session of this machine

import { type Command } from 'commander'
import { unlink } from 'node:fs/promises'
import * as text from '../render.js'
import { accountSchema } from '../contracts.js'
import { type CommandContext, context } from '../context.js'
import { type createLogin, signInOutcomeSchema } from '../login.js'
import { printable } from '../render.js'
import { view } from '../run.js'
import { credentials, forgetReading, pendingTelegram, storedAny } from '../state.js'
import { ApiError, base } from '../transport.js'
import { WAIT_LIMIT_S } from '../wait.js'

export function register(program: Command, { run, request, login }: CommandContext & Pick<ReturnType<typeof createLogin>, 'login'>) {
  program
    .command('login')
    .description('Authorize this CLI in a browser')
    .option(
      '--start',
      'print the confirmation link, the code and the next step, then exit: show the link and the code to the user, end the turn, then run login --wait'
    )
    .option('--wait', 'wait for the confirmation of a login started with --start; exits 4 with the same link and code when --timeout passes first')
    .option('--timeout <seconds>', `with --wait: how long this wait lasts, ${WAIT_LIMIT_S} by default`)
    .action(
      run(login, value => {
        const prompt = text.loginPromptSchema.safeParse(value)

        if (prompt.success) return text.loginPrompt(context, prompt.data)
        const outcome = signInOutcomeSchema.safeParse(value)

        if (outcome.success) return printable(outcome.data.message)

        return view(text.pendingSchema, text.pending)(value) ?? view(text.signedInSchema, text.signedIn)(value)
      })
    )

  program
    .command('logout')
    .description('Revoke this CLI session')
    .action(
      run(
        async () => {
          const saved = await storedAny()

          // The session in an unreadable file cannot be revoked from here, and deleting the file would hide that it may still be valid
          if (saved === 'unreadable')
            throw new ApiError(
              `Cannot read ${credentials}, so this session was not revoked. Disconnect the device on ${new URL('/account', base)}, then delete the file`
            )

          // A session issued by another service is neither revoked nor deleted: removing the file would leave that session valid
          if (saved && saved.base !== base)
            throw new ApiError(`The stored session belongs to ${saved.base}; run logout with GIFTSOFPROMETHEUS_URL=${saved.base}`)

          if (!saved) return { data: { signedOut: true } }

          try {
            await request('/api/account/logout', 'POST')
          } catch (e) {
            if (!(e instanceof ApiError) || e.status !== 401) throw e
          }

          await unlink(credentials).catch(() => {})
          await unlink(pendingTelegram).catch(() => {})
          await forgetReading()

          return { data: { signedOut: true } }
        },
        () => 'Signed out.'
      )
    )

  program
    .command('whoami')
    .description('Show the current account')
    .action(run(async () => ({ data: await request('/api/account/me') }), view(accountSchema, text.account)))
}
