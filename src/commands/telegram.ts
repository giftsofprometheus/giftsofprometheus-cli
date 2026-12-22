// telegram: the bot of the project's mailings, linked by the user in Telegram

import { z } from 'zod'
import { type Command } from 'commander'
import { unlink } from 'node:fs/promises'
import * as text from '../render.js'
import { telegramSchema } from '../contracts.js'
import { type CommandContext } from '../context.js'
import { EXIT } from '../exit.js'
import { waitLimitMs } from '../login.js'
import { printable } from '../render.js'
import { type ServiceRequest } from '../request.js'
import { type Render, type Result, view } from '../run.js'
import { changePending, pendingTelegram, readState, saveJson, withLock } from '../state.js'
import { ApiError, base, DeadlineReached, keepRaw, UsageError } from '../transport.js'
import { living, pendingDocument, reusable, sleep, WAIT_LIMIT_S, waitFor } from '../wait.js'

type TelegramState = z.infer<typeof telegramSchema>

type TelegramLink = { base: string; url: string; expiresAt: number }

const telegramLinkSchema = z.object({ base: z.string(), url: z.url().max(500), expiresAt: z.number() })

async function telegramState(request: ServiceRequest, path: string, method: string, deadline = Infinity): Promise<TelegramState> {
  const answer = await request(path, method, undefined, true, { deadline })

  return keepRaw(answer, telegramSchema.parse(answer))
}

// The service has no polling interval for Telegram: a status read every few seconds
const TELEGRAM_POLL_S = 3

const telegramWait = (launcher: string) => `${launcher} telegram status --wait`

/** The link the user still has to open, in the one shape of a wait, with the fields of 0.15 (`linked`, `link`) */
const telegramPending = (link: TelegramLink, nextStep: string) => ({
  ...pendingDocument(link.url, null, link.expiresAt, nextStep),
  linked: null,
  link: { url: link.url, expiresAt: new Date(link.expiresAt).toISOString() },
})

const openLinkStep = (launcher: string) =>
  `Give the user the link in one message: open it in Telegram and press Start; linking turns on project news and the weekly letter there. End your turn; when they reply, run \`${telegramWait(launcher)}\`.`

/**
 * The saved link. To give it to the user again (`connect`) it must live long enough to be opened; a wait goes on with it
 * until it expires. An expired one is removed.
 */
async function savedTelegramLink(use: 'give' | 'wait'): Promise<TelegramLink | null> {
  const link = await readState(pendingTelegram, telegramLinkSchema)

  if (link && (use === 'give' ? reusable(link.expiresAt) : living(link.expiresAt))) return link

  if (link && !living(link.expiresAt)) await unlink(pendingTelegram).catch(() => {})

  return null
}

/**
 * Waits until the user pressed Start in the bot, at most until `deadline`, with the saved link. A linked Telegram is the
 * state (exit 0); a wait that ran out is the pending link (exit 4).
 */
async function waitTelegram({ request, cmd }: Pick<CommandContext, 'request' | 'cmd'>, link: TelegramLink, deadline: number): Promise<Result> {
  const result = await waitFor<TelegramState>({
    poll: async until => {
      try {
        const state = await telegramState(request, '/api/knowledge/telegram', 'GET', until)

        return state.linked ? { done: state } : { pending: true }
      } catch (e) {
        if (e instanceof DeadlineReached) return { pending: true }
        throw e
      }
    },
    interval: TELEGRAM_POLL_S,
    expiresAt: link.expiresAt,
    deadline,
    sleep,
  })

  if ('done' in result) {
    await changePending(pendingTelegram, telegramLinkSchema, saved => saved.url === link.url, null)

    return { data: result.done }
  }

  if ('expired' in result) {
    await changePending(pendingTelegram, telegramLinkSchema, saved => saved.url === link.url, null)
    throw telegramLinkExpired(cmd())
  }

  return { data: telegramPending(link, `Telegram is not linked yet. Run \`${telegramWait(cmd())}\` again to keep waiting.`), exit: EXIT.pending }
}

const telegramLinkExpired = (launcher: string) =>
  new ApiError('The link expired before Telegram was linked', 1, 'telegram_link_expired', `Get a new link: ${launcher} telegram connect`)

/** No saved link to wait on: the agent gets one first, so a wait never loops on nothing */
const noTelegramLink = (launcher: string) =>
  new ApiError(
    'No Telegram link is waiting to be opened on this machine',
    1,
    'telegram_link_missing',
    `Get a link with ${launcher} telegram connect and give it to the user`
  )

/** The text of a telegram command: a wait that ran out is rendered as one, with its next step */
const telegramView: Render<[{ wait?: boolean }]> = (value, { wait }) =>
  (wait ? view(text.pendingSchema, text.pending)(value) : null) ?? view(telegramSchema, text.telegram)(value)

export function register(program: Command, { run, request, cmd, jsonMode }: CommandContext) {
  const telegramCommand = program.command('telegram').description('The Telegram bot that sends project news and the weekly letter')

  telegramCommand
    .command('connect')
    .description(
      "Get a one-time link that links the user's Telegram to the bot (turns both mailings on in Telegram); a repeat returns the same link while it lives, so the user never gets one that no longer works"
    )
    .option(
      '--wait',
      'wait until the user presses Start in the bot (in text mode the link is printed on stderr first; JSON gives it only in the answer); exits 4 with the same link when --timeout passes first'
    )
    .option('--timeout <seconds>', `with --wait: how long this wait lasts, ${WAIT_LIMIT_S} by default`)
    .action(
      run(async (o: { wait?: boolean; timeout?: string }) => {
        if (o.timeout !== undefined && !o.wait) throw new UsageError('--timeout goes with --wait')
        // With --wait, one deadline for the whole run: the lock, the read of the saved link, the new link and the wait
        const deadline = o.wait ? Date.now() + waitLimitMs(o.timeout) : Infinity

        // Read, issue and save under one lock: two runs at once give the user one link, not two where one no longer works
        // `state` is the last answer of the service, for --raw
        const issue = () =>
          withLock(
            `${pendingTelegram}.lock`,
            async (): Promise<{ state: TelegramState | null; link?: TelegramLink }> => {
              const saved = await savedTelegramLink('give')

              if (saved) {
                // The saved link may have been used meanwhile; a read cut by --timeout still leaves the link to give
                const state = await telegramState(request, '/api/knowledge/telegram', 'GET', deadline).catch(e => {
                  if (e instanceof DeadlineReached) return null
                  throw e
                })

                if (!state?.linked) return { state, link: saved }
                await unlink(pendingTelegram).catch(() => {})

                return { state }
              }

              const state = await telegramState(request, '/api/knowledge/telegram/link', 'POST', deadline)

              if (state.linked || !state.link) return { state }
              const link = { base, url: state.link.url, expiresAt: Date.parse(state.link.expiresAt) }
              await saveJson(pendingTelegram, link)

              return { state, link }
            },
            deadline
          )

        const issued = await issue().catch(e => {
          if (!(e instanceof DeadlineReached)) throw e

          return null
        })

        // The --timeout passed before there was a link to give: still waiting, with nothing for the user yet (exit 4)
        if (issued === null) {
          return {
            data: pendingDocument(null, null, null, `No link yet: the service did not give one within --timeout. Run \`${cmd()} telegram connect\` again.`),
            exit: EXIT.pending,
          }
        }

        if (!issued.link) return { data: issued.state }

        if (!o.wait) {
          // The user opens the link in Telegram and presses Start: a person acts next (exit 3)
          return { data: keepRaw(issued.state, telegramPending(issued.link, openLinkStep(cmd()))), exit: EXIT.person }
        }

        // A person in a terminal needs the link while this run waits; JSON keeps it in the answer only
        if (!jsonMode()) console.error(`Open in Telegram and press Start: ${printable(issued.link.url)}`)

        return waitTelegram({ request, cmd }, issued.link, deadline)
      }, telegramView)
    )

  telegramCommand
    .command('status')
    .description('Whether Telegram is linked, and its mailings')
    .option('--wait', 'wait until Telegram is linked, after the user got a link from telegram connect; exits 4 when --timeout passes first')
    .option('--timeout <seconds>', `with --wait: how long this wait lasts, ${WAIT_LIMIT_S} by default`)
    .action(
      run(async (o: { wait?: boolean; timeout?: string }) => {
        if (o.timeout !== undefined && !o.wait) throw new UsageError('--timeout goes with --wait')
        const deadline = Date.now() + waitLimitMs(o.timeout)
        const saved = o.wait ? await readState(pendingTelegram, telegramLinkSchema) : null
        const link = o.wait ? await savedTelegramLink('wait') : null

        // The wait polls the status at once, within the deadline
        if (link) return waitTelegram({ request, cmd }, link, deadline)
        let current: TelegramState

        try {
          current = await telegramState(request, '/api/knowledge/telegram', 'GET', o.wait ? deadline : Infinity)
        } catch (e) {
          if (!(e instanceof DeadlineReached)) throw e
          // The status did not come within the wait: a wait that ran out, as with a link (exit 4)

          return {
            data: pendingDocument(null, null, null, `The status of Telegram did not come within --timeout. Run \`${telegramWait(cmd())}\` again.`),
            exit: EXIT.pending,
          }
        }

        if (current.linked) await unlink(pendingTelegram).catch(() => {})

        // A link that expired unopened is named as such, like the end of a wait with it
        if (o.wait && !current.linked) throw saved ? telegramLinkExpired(cmd()) : noTelegramLink(cmd())

        return { data: current }
      }, telegramView)
    )
}
