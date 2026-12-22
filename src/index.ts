#!/usr/bin/env node
import { z } from 'zod'
import { Argument, Command, Option } from 'commander'
import { readdir, readFile, stat, unlink } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import * as text from './render.js'
import { register as registerAsk } from './commands/ask.js'
import { register as registerTalks } from './commands/talks.js'
import { register as registerFavorites } from './commands/favorites.js'
import { register as registerProfile } from './commands/profile.js'
import { register as registerOnboarding } from './commands/onboarding.js'
import { register as registerFeed } from './commands/feed.js'
import { context } from './context.js'
import { dryRun, orDryRun } from './dry-run.js'
import { EXIT } from './exit.js'
import { createLogin, signInOutcomeSchema, waitLimitMs } from './login.js'
import { buildManifest, COMMAND_META, commandPath, HELP_ACCOUNT, manifestText, runnable } from './manifest.js'
import { collect } from './options.js'
import { detectAgent, OUTPUT_MODES } from './output.js'
import { detectedLauncher, installed, packageRoot, updateCommand, version } from './package.js'
import { withNextPage } from './paging.js'
import { printable } from './render.js'
import { createRequest } from './request.js'
import { createRun, FEEDBACK_PLACEHOLDER, type Result, view } from './run.js'
import { newerVersion } from './skill-files.js'
import { bundledSkill, installedSkills, latestVersion, personalizeSkill, updateCheckDisabled, updateNotice, updateSkills } from './skill-install.js'
import { changePending, credentials, forgetReading, pendingTelegram, readState, saveJson, stored, storedAny, withLock } from './state.js'
import { NO_TELEMETRY_FLAG, telemetryOffBy, telemetryTarget } from './telemetry.js'
import { parseLines, parseTopic, queryWords as topicQueryWords, renderTopic, searchTopics, sliceLines, type Topic } from './topics.js'
import { ApiError, base, checked, DeadlineReached, keepRaw, TransportError, UsageError } from './transport.js'
import { living, pendingDocument, reusable, sleep, WAIT_LIMIT_S, waitFor } from './wait.js'

const program = new Command()

const { state, run, start, hint, cmd, output, jsonMode } = createRun(program, { signIn: () => signIn(), updateNotice })

const request = createRequest({ hint, cmd })

const { login, signIn } = createLogin({ request, cmd, jsonMode })

const ctx = { run, hint, cmd, output, jsonMode, request }

program.exitOverride()

program.configureOutput({
  outputError: (str, write) => {
    if (!jsonMode()) write(str)
  },
  // The help commander prints for a group called without its command: JSON mode gets one error document instead
  writeErr: str => {
    if (!jsonMode()) process.stderr.write(str)
  },
})

program
  .name('giftsofprometheus')
  .description('Gifts of Prometheus catalog and personal account')
  .version(version)
  .option('--json', 'JSON output: one document on stdout; the default for agents and pipes')
  .option('--text', 'text for a person, also in a pipe or under an agent')
  .addOption(new Option('-o, --output <mode>', 'output mode').choices(OUTPUT_MODES).env('GOP_OUTPUT'))
  .option('--no-fail', 'exit 0 instead of 1, 3 or 4, for CI; the error is printed as usual')
  .option('--raw', "print the service's answer as it came, without the CLI's processing; a result the CLI builds itself prints as JSON")
  .option(NO_TELEMETRY_FLAG, 'send no usage report of this run; GOP_NO_TELEMETRY=1 or DO_NOT_TRACK=1 turn it off for every run')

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
        if (saved && saved.base !== base) throw new ApiError(`The stored session belongs to ${saved.base}; run logout with GIFTSOFPROMETHEUS_URL=${saved.base}`)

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
  .action(run(async () => ({ data: await request('/api/account/me') }), view(text.accountSchema, text.account)))

program
  .command('doctor')
  .description('Check configuration, server and authorization')
  .action(
    run(
      async () => {
        const credential = await stored()

        let reachable = false,
          authenticated = false

        try {
          await request('/api/knowledge/talks', 'GET', undefined, false)
          reachable = true

          if (credential) {
            await request('/api/account/me')
            authenticated = true
          }
        } catch {}

        const latest = installed && !updateCheckDisabled() ? (await latestVersion(true)).latest : null
        const skills = await installedSkills().catch(() => [])

        return {
          data: {
            base,
            reachable,
            authenticated,
            authSource: credential ? 'config' : 'missing',
            configPath: credentials,
            // `installed: false` for npx and source runs: they already use the version they asked for
            update: { installed, current: version, latest, available: Boolean(installed && latest && newerVersion(latest, version)), command: updateCommand },
            skills: skills.map(skill => ({ path: skill.path, status: skill.status, version: skill.version })),
            // The output mode and why: an agent that gets text, or a person who gets JSON, sees what to change
            output: output(),
            // Whether this run's usage report is sent, and what turned it off
            telemetry: telemetryState(),
            nextStep: !reachable
              ? 'Check GIFTSOFPROMETHEUS_URL and server availability'
              : !authenticated
                ? 'Sign in when the user agrees: run giftsofprometheus login --start and follow its nextStep'
                : null,
          },
        }
      },
      view(text.doctorSchema, value => text.doctor(context, value))
    )
  )

const manifest = () => buildManifest(program, version, output(), option => Object.is(option.parseArg, collect))

program
  .command('commands')
  .description('Every command of this CLI version: arguments, options, whether sign-in is needed, examples, exit codes and the output mode')
  .action(
    run(
      async () => ({ data: manifest() }),
      () => manifestText(manifest(), detectedLauncher)
    )
  )

registerAsk(program, ctx)

registerTalks(program, ctx)

registerFavorites(program, ctx)

registerProfile(program, ctx)

registerOnboarding(program, ctx)

// ── inbox: the project's mailings for the agent, by the user's subscription ──

const inbox = program
  .command('inbox')
  .description('Read unread messages of the agent inbox: project news and the weekly letter the user subscribed to; returned messages count as read')
  .option('--include-read', 'also show the last 10 messages read before')
  .action(run(readInbox, view(text.inboxSchema, text.inbox)))

/**
 * Reading marks the messages read on the service, so it is never repeated: a repeat after a lost answer would find them
 * read already. An unclear failure says where they are.
 */
async function readInbox(o: { includeRead?: boolean }) {
  try {
    const data = await request(`/api/knowledge/inbox${o.includeRead ? '?include_read=1' : ''}`, 'GET', undefined, true, { retry: false })

    if (!text.inboxSchema.safeParse(data).success) throw new ApiError('The answer of the service was unreadable', 502)

    return { data }
  } catch (e) {
    if (!(e instanceof ApiError) || (e.status !== 1 && e.status < 500)) throw e

    // A network failure stays one: it is not a fault of the CLI to report
    const Failure = e instanceof TransportError ? TransportError : ApiError

    throw new Failure(e.message, e.status, e.code, `The messages may have been marked read: ${cmd()} inbox --include-read shows the last 10 read ones`)
  }
}

const inboxMailing = z.enum(['updates', 'digest', 'all'])

const switchInbox = (on: boolean) => async (o: { mailing: string }) => {
  const mailing = inboxMailing.safeParse(o.mailing)

  if (!mailing.success) throw new UsageError('--mailing is updates, digest or all')

  return { data: await request('/api/knowledge/inbox/subscription', 'POST', { on, mailing: mailing.data }) }
}

inbox
  .command('subscribe')
  .description(
    'Turn the agent inbox on: project news and the weekly letter arrive as messages for the agent (only this channel; email: mailings set, Telegram: telegram connect)'
  )
  .addOption(new Option('--mailing <name>', 'updates (project news), digest (weekly letter) or all').choices(['updates', 'digest', 'all']).default('all'))
  .action(run(switchInbox(true), view(text.subscriptionSchema, text.subscription)))

inbox
  .command('unsubscribe')
  .description('Turn the agent inbox off')
  .addOption(new Option('--mailing <name>', 'updates (project news), digest (weekly letter) or all').choices(['updates', 'digest', 'all']).default('all'))
  .action(run(switchInbox(false), view(text.subscriptionSchema, text.subscription)))

// ── mailings: the project's mailings by channel ──

const mailingsCommand = program
  .command('mailings')
  .description('Show the mailings of the project (weekly letter, project news) by channel: email, agent inbox, Telegram')
  .action(run(async () => ({ data: checked(text.mailingsSchema, await request('/api/knowledge/mailings', 'GET')) }), view(text.mailingsSchema, text.mailings)))

mailingsCommand
  .command('set')
  .description('Turn a mailing on or off by email or in the agent inbox (Telegram: telegram connect)')
  .addArgument(new Argument('<mailing>', 'digest (weekly letter), updates (project news) or all').choices(['digest', 'updates', 'all']))
  .addArgument(new Argument('<state>', 'on or off').choices(['on', 'off']))
  .addOption(new Option('--channel <channel>', 'email or agent').choices(['email', 'agent']).default('email'))
  .action(
    run(
      async (mailing: string, state: string, o: { channel: string }) => {
        const input = z
          .object({ mailing: inboxMailing, on: z.enum(['on', 'off']).transform(value => value === 'on'), channel: z.enum(['email', 'agent']) })
          .safeParse({ mailing, on: state, channel: o.channel })

        if (!input.success) throw new UsageError('Use: mailings set <digest|updates|all> <on|off> [--channel email|agent]')

        return { data: await request('/api/knowledge/mailings', 'POST', input.data) }
      },
      view(text.mailingSetSchema, text.mailingSet)
    )
  )

// ── telegram: the Telegram bot of the project's mailings, linked by the user in Telegram ──

type TelegramState = z.infer<typeof text.telegramSchema>

type TelegramLink = { base: string; url: string; expiresAt: number }

const telegramLinkSchema = z.object({ base: z.string(), url: z.url().max(500), expiresAt: z.number() })

async function telegramState(path: string, method: string, deadline = Infinity): Promise<TelegramState> {
  const answer = await request(path, method, undefined, true, { deadline })

  return keepRaw(answer, text.telegramSchema.parse(answer))
}

// The service has no polling interval for Telegram: a status read every few seconds
const TELEGRAM_POLL_S = 3

const telegramWait = () => `${cmd()} telegram status --wait`

/** The link the user still has to open, in the one shape of a wait, with the fields of 0.15 (`linked`, `link`) */
const telegramPending = (link: TelegramLink, nextStep: string) => ({
  ...pendingDocument(link.url, null, link.expiresAt, nextStep),
  linked: null,
  link: { url: link.url, expiresAt: new Date(link.expiresAt).toISOString() },
})

const openLinkStep = () =>
  `Give the user the link in one message: open it in Telegram and press Start; linking turns on project news and the weekly letter there. End your turn; when they reply, run \`${telegramWait()}\`.`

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
async function waitTelegram(link: TelegramLink, deadline: number): Promise<Result> {
  const result = await waitFor<TelegramState>({
    poll: async until => {
      try {
        const state = await telegramState('/api/knowledge/telegram', 'GET', until)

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
    throw telegramLinkExpired()
  }

  return { data: telegramPending(link, `Telegram is not linked yet. Run \`${telegramWait()}\` again to keep waiting.`), exit: EXIT.pending }
}

const telegramLinkExpired = () =>
  new ApiError('The link expired before Telegram was linked', 1, 'telegram_link_expired', `Get a new link: ${cmd()} telegram connect`)

/** No saved link to wait on: the agent gets one first, so a wait never loops on nothing */
const noTelegramLink = () =>
  new ApiError(
    'No Telegram link is waiting to be opened on this machine',
    1,
    'telegram_link_missing',
    `Get a link with ${cmd()} telegram connect and give it to the user`
  )

/** The text of a telegram command: a wait that ran out is rendered as one, with its next step */
const telegramView = (value: unknown) =>
  state.outcome === EXIT.pending ? view(text.pendingSchema, text.pending)(value) : view(text.telegramSchema, text.telegram)(value)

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
              const state = await telegramState('/api/knowledge/telegram', 'GET', deadline).catch(e => {
                if (e instanceof DeadlineReached) return null
                throw e
              })

              if (!state?.linked) return { state, link: saved }
              await unlink(pendingTelegram).catch(() => {})

              return { state }
            }

            const state = await telegramState('/api/knowledge/telegram/link', 'POST', deadline)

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
        return { data: keepRaw(issued.state, telegramPending(issued.link, openLinkStep())), exit: EXIT.person }
      }

      // A person in a terminal needs the link while this run waits; JSON keeps it in the answer only
      if (!jsonMode()) console.error(`Open in Telegram and press Start: ${printable(issued.link.url)}`)

      return waitTelegram(issued.link, deadline)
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
      if (link) return waitTelegram(link, deadline)
      let current: TelegramState

      try {
        current = await telegramState('/api/knowledge/telegram', 'GET', o.wait ? deadline : Infinity)
      } catch (e) {
        if (!(e instanceof DeadlineReached)) throw e
        // The status did not come within the wait: a wait that ran out, as with a link (exit 4)

        return {
          data: pendingDocument(null, null, null, `The status of Telegram did not come within --timeout. Run \`${telegramWait()}\` again.`),
          exit: EXIT.pending,
        }
      }

      if (current.linked) await unlink(pendingTelegram).catch(() => {})

      // A link that expired unopened is named as such, like the end of a wait with it
      if (o.wait && !current.linked) throw saved ? telegramLinkExpired() : noTelegramLink()

      return { data: current }
    }, telegramView)
  )

// ── suggest: what the catalog lacks, sent to the editor on behalf of the user ──

const SUGGEST_LINKS_MAX = 5

const SUGGEST_LINK_MAX = 500

const SUGGEST_QUERY_MAX = 200

const LABEL = /^(?!-)[a-z0-9-]{1,63}(?<!-)$/

const TLD = /^(?:[a-z]{2,63}|xn--[a-z0-9-]{1,59})$/

/**
 * The rule of the service for a link of a request (`src/reader-requests/links.ts` there): an http(s) address of a public
 * domain, at most 500 characters. A Cyrillic domain passes, as `URL` turns it into punycode; localhost and IPs do not.
 */
function suggestLinkProblem(link: string): string | null {
  if (link.length > SUGGEST_LINK_MAX) return `A link is longer than ${SUGGEST_LINK_MAX} characters`
  let url: URL

  try {
    url = new URL(link)
  } catch {
    return `Not an address: ${printable(link).slice(0, 80)}`
  }

  const labels = url.hostname.split('.')

  if (url.protocol !== 'http:' && url.protocol !== 'https:') return `Not an http(s) address: ${printable(link).slice(0, 80)}`

  if (labels.length < 2 || !TLD.test(labels.at(-1) ?? '') || !labels.every(label => LABEL.test(label)))
    return `Not the address of a website: ${printable(url.hostname).slice(0, 80)}`

  return null
}

/** A request that may have reached the service is never sent again: the editor would get it twice */
async function sendSuggestion(body: { text: string; links: string[]; query?: string }) {
  try {
    return await request('/api/knowledge/requests', 'POST', body, true, { retry: false })
  } catch (e) {
    if (!(e instanceof ApiError) || e.code !== undefined || (e.status !== 1 && e.status < 500)) throw e

    // A network failure stays one: it is not a fault of the CLI to report
    const Failure = e instanceof TransportError ? TransportError : ApiError

    throw new Failure(
      `${e.message.replace(/ Try again in a minute\.$/, '')} The request may have been stored already.`,
      e.status,
      undefined,
      'Do not send it again: tell the user the editor may already have it, and to send it once more only if no answer comes'
    )
  }
}

program
  .command('suggest')
  .description(
    'Send the catalog editor what the user misses: a task, topic or question without talks, and links to talks worth adding. The editor reads every request; at most 5 a day'
  )
  .argument('<text...>', "the user's request in their words, 3-2000 characters; - reads it from stdin")
  .option('--link <url>', 'an http(s) link to a talk or video worth adding; repeatable, at most 5', collect, [])
  .option('--query <query>', 'the talks search query that found too little')
  .action(
    run(
      async (words: string[], o: { link: string[]; query?: string }) => {
        const links = [...new Set(o.link.map(link => link.trim()).filter(Boolean))]
        const problem = links.map(suggestLinkProblem).find(Boolean)

        if (problem) throw new UsageError(problem)

        const input = z
          .object({
            text: z.string().trim().min(3).max(2000),
            links: z.array(z.string()).max(SUGGEST_LINKS_MAX),
            query: z.string().trim().max(SUGGEST_QUERY_MAX).optional(),
          })
          .safeParse({ text: await textOrStdin(words, 2000), links, query: o.query })

        if (!input.success)
          throw new UsageError(`Use: suggest [--link <https://…>]… [--query <query>] -- '<3-2000 characters>' (at most ${SUGGEST_LINKS_MAX} links)`)

        return { data: await sendSuggestion(input.data) }
      },
      view(text.suggestedSchema, text.suggested)
    )
  )

// ── feedback: what an agent tells the project about the CLI ──

const FEEDBACK_TEXT_MAX = 2000

const FEEDBACK_COMMAND_MAX = 200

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

        const agent = detectedAgent()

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

registerFeed(program, ctx)

// ── share: an answer of the agent as a page /shared/<id> on the site ──

const SHARES = '/api/account/shared-answers'

const shareId = (id: string) => {
  if (!/^[1-9A-HJ-NP-Za-km-z]{12}$/.test(id)) throw new UsageError('A page id is 12 characters from its address /shared/<id>; see share list')

  return id
}

const ANSWER_MAX_BYTES = 5 * 1024 * 1024

// The limits of the service for a page, checked before anything is sent
const SHARE_TITLE_MAX = 200

const SHARE_QUESTION_MAX = 4000

/** The answer file: a path that is wrong or too large is a bad call (exit 2), checked by its size before it is read */
async function answerFile(file: string) {
  const path = resolve(file)
  const fault = (e: unknown) => z.object({ code: z.string() }).safeParse(e).data?.code ?? 'unreadable'

  const info = await stat(path).catch(e => {
    throw new UsageError(`Cannot read --file ${printable(file)}: ${fault(e)}`, 'Pass the path of an existing Markdown file, or - for stdin')
  })

  if (!info.isFile()) throw new UsageError(`--file ${printable(file)} is not a file`, 'Pass the path of a Markdown file, or - for stdin')

  if (info.size > ANSWER_MAX_BYTES) throw new UsageError('The answer is larger than 5 MB')

  return readFile(path, 'utf8').catch(e => {
    throw new UsageError(`Cannot read --file ${printable(file)}: ${fault(e)}`)
  })
}

/** The Markdown of an answer: a file, or `-` for stdin. Read as text, at most 5 MB like the service limit */
async function answerMarkdown(file: string) {
  const markdown = file === '-' ? await readStdin(ANSWER_MAX_BYTES) : await answerFile(file)

  if (Buffer.byteLength(markdown, 'utf8') > ANSWER_MAX_BYTES) throw new UsageError('The answer is larger than 5 MB')

  if (!markdown.trim()) throw new UsageError(file === '-' ? 'Nothing came on stdin: pipe the answer in' : 'The answer file is empty')

  return markdown
}

const shareText = (name: string, max: number) => z.string().trim().min(1, `--${name} is empty`).max(max, `--${name} is longer than ${max} characters`)

/**
 * The content of a page for `share create` (every field) or `share update` (the given ones), with the limits of the
 * service. The dry run and the real call build it here, so a dry run that passed does not fail on these
 */
async function shareContent(options: { title?: string; question?: string; file?: string }) {
  const checked = z
    .object({ title: shareText('title', SHARE_TITLE_MAX).optional(), question: shareText('question', SHARE_QUESTION_MAX).optional() })
    .safeParse({ title: options.title, question: options.question })

  if (!checked.success) throw new UsageError(checked.error.issues.map(issue => issue.message).join('; '))

  return {
    ...(checked.data.title !== undefined ? { title: checked.data.title } : {}),
    ...(checked.data.question !== undefined ? { question: checked.data.question } : {}),
    ...(options.file !== undefined ? { markdown: await answerMarkdown(options.file) } : {}),
  }
}

/** A dry run shows the size and the start of the Markdown, not all of it */
const shownContent = (body: { markdown?: string }) => {
  const { markdown, ...rest } = body

  return markdown === undefined ? rest : { ...rest, markdown: { bytes: Buffer.byteLength(markdown, 'utf8'), start: markdown.slice(0, 200) } }
}

/** The words of a text argument, or stdin when the only word is `-`; nothing on stdin is a bad call */
async function textOrStdin(words: string[], maxChars: number) {
  if (!(words.length === 1 && words[0] === '-')) return words.join(' ')
  // A character takes at most 4 bytes in UTF-8; the command checks the exact length
  const given = await readStdin(maxChars * 4 + 64)

  if (!given.trim()) throw new UsageError('Nothing came on stdin: pipe the text in, or pass it after --')

  return given
}

/** Stdin up to `maxBytes`: a terminal is refused at once, and reading stops past the limit instead of buffering it all */
async function readStdin(maxBytes: number) {
  if (process.stdin.isTTY) throw new UsageError('- reads stdin, but stdin is a terminal: pipe the text in')
  const chunks: Buffer[] = []
  let size = 0

  for await (const chunk of process.stdin) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk))
    size += buffer.length

    if (size > maxBytes) {
      process.stdin.destroy()
      throw new UsageError(`stdin is longer than this command takes (${maxBytes} bytes at most)`)
    }

    chunks.push(buffer)
  }

  return Buffer.concat(chunks).toString('utf8')
}

/** The agent that runs the CLI, from the variables these agents set; only a label on the page record */
const detectedAgent = () => detectAgent(process.env).name

type AccessOptions = { visibility?: string; password?: string; confirm?: boolean; confirmPublic?: boolean }

function accessBody(options: AccessOptions, retry: string) {
  if (options.visibility && !['unlisted', 'password', 'public'].includes(options.visibility))
    throw new UsageError('Access is one of: unlisted, password, public')

  // The consent is the user's: refused here, before anything is sent, with what to ask them
  if (options.visibility === 'public' && !options.confirm && !options.confirmPublic)
    throw new ApiError(
      'A public page is indexed by search engines, so it needs --confirm',
      EXIT.person,
      'public_consent_required',
      `Tell the user that anyone can find a public page in search and ask whether to make it public; only after they agree, run ${retry} --confirm`
    )
  // A password alone means the password mode; with another mode the service refuses it
  // An empty --password (an unset variable) is sent as is, so the service refuses it instead of publishing without one
  const visibility = options.visibility ?? (options.password !== undefined ? 'password' : undefined)

  return {
    ...(visibility ? { visibility } : {}),
    ...(options.password !== undefined ? { password: options.password } : {}),
    // --confirm-public is the older name of --confirm
    ...(options.confirm || options.confirmPublic ? { confirmPublic: true } : {}),
  }
}

const shareView = view(text.shareSchema, text.share)

const share = program.command('share').description('Publish an answer as a page on the site: create a private draft, let the user check it, then publish')

share
  .command('create')
  .description('Upload an answer as a private draft; prints the preview link that only the signed-in user can open')
  .requiredOption('--title <title>', 'page title, up to 200 characters')
  .requiredOption('--question <question>', "the user's question, up to 4000 characters")
  .requiredOption('--file <path>', 'the answer in Markdown, or - for stdin')
  .option('--dry-run', 'check the input and print what would be uploaded, without uploading')
  .action(
    run(async (options: { title: string; question: string; file: string; dryRun?: boolean }) => {
      const body = { ...(await shareContent(options)), sourceAgent: detectedAgent(), cliVersion: version }

      if (options.dryRun) return { data: dryRun('POST', SHARES, body, shownContent(body)) }

      // Never repeated: a repeat after a lost answer would leave a second draft
      const result = await request(SHARES, 'POST', body, true, { timeoutMs: 60_000, retry: false })

      hint(
        'Give the user previewUrl to check the draft. Publish only after the user agrees: share publish <id>',
        'Check the draft at the link above, then publish it with: share publish <id>'
      )

      return { data: result }
    }, orDryRun(shareView))
  )

share
  .command('publish')
  .description('Publish a draft: by default anyone with the link can open it, not search engines')
  .argument('<id>')
  .addOption(new Option('--visibility <mode>', 'unlisted (default), password or public').choices(['unlisted', 'password', 'public']))
  .option('--password <password>', 'at least 8 characters, chosen by the user; implies --visibility password')
  .option('--confirm', 'for --visibility public: the user agreed that search engines index the page; without it public is refused (exit 3)')
  .addOption(new Option('--confirm-public', 'the older name of --confirm').hideHelp())
  .action(
    run(
      async (id: string, options: AccessOptions) => ({
        data: await request(`${SHARES}/${shareId(id)}/publish`, 'POST', accessBody(options, `${cmd()} share publish ${shareId(id)} --visibility public`)),
      }),
      shareView
    )
  )

share
  .command('list')
  .description("The user's drafts and published pages")
  .action(
    run(
      // The service returns every page of the user at once: there is never a next one
      async () => ({ data: withNextPage(await request(SHARES)) }),
      view(text.shareListSchema, value => text.shareList(value, `No pages yet. Upload an answer with: ${cmd()} share create`))
    )
  )

share
  .command('get')
  .description('One page with its Markdown, for an update')
  .argument('<id>')
  .action(run(async (id: string) => ({ data: await request(`${SHARES}/${shareId(id)}`) }), view(text.sharePageSchema, text.sharePage)))

share
  .command('update')
  .description('Replace the content of a page; the address stays, no history is kept')
  .argument('<id>')
  .option('--title <title>', 'new title')
  .option('--question <question>', 'new question')
  .option('--file <path>', 'new answer in Markdown, or - for stdin')
  .option('--dry-run', 'check the input and print what would be sent, without changing the page')
  .action(
    run(async (id: string, options: { title?: string; question?: string; file?: string; dryRun?: boolean }) => {
      const path = `${SHARES}/${shareId(id)}`

      if (options.title === undefined && options.question === undefined && options.file === undefined)
        throw new UsageError('Pass --title, --question or --file')

      // An empty value is refused, not dropped silently
      const body = await shareContent(options)

      return { data: options.dryRun ? dryRun('PATCH', path, body, shownContent(body)) : await request(path, 'PATCH', body, true, { timeoutMs: 60_000 }) }
    }, orDryRun(shareView))
  )

share
  .command('visibility')
  .description('Change who can open a page: unlisted, password or public')
  .argument('<id>')
  .addArgument(new Argument('<mode>', 'unlisted, password or public').choices(['unlisted', 'password', 'public']))
  .option('--password <password>', 'a new password: at least 8 characters, chosen by the user')
  .option('--confirm', 'for public: the user agreed that search engines index the page; without it public is refused (exit 3)')
  .addOption(new Option('--confirm-public', 'the older name of --confirm').hideHelp())
  .action(
    run(
      async (id: string, mode: string, options: AccessOptions) => ({
        data: await request(
          `${SHARES}/${shareId(id)}/visibility`,
          'PATCH',
          accessBody({ ...options, visibility: mode }, `${cmd()} share visibility ${shareId(id)} public`)
        ),
      }),
      shareView
    )
  )

share
  .command('delete')
  .description('Delete a page: its address then answers that the author removed it. Needs --confirm: without it nothing is deleted (exit 3)')
  .argument('<id>')
  .option('--confirm', 'the user agreed to delete the page; a deleted page cannot be restored')
  .action(
    run(
      async (id: string, options: { confirm?: boolean }) => {
        const path = `${SHARES}/${shareId(id)}`

        if (!options.confirm)
          throw new ApiError(
            'Deleting a page cannot be undone, so it needs --confirm',
            EXIT.person,
            'confirmation_required',
            `Ask the user whether to delete the page ${id}; only after they agree, run ${cmd()} share delete ${id} --confirm`
          )

        return { data: await request(path, 'DELETE') }
      },
      (_, id: string) => `Deleted ${printable(id)}.`
    )
  )

program
  .command('request')
  .description('Make an authenticated GET request to a Knowledge API path, e.g. /api/knowledge/profile')
  .argument('<path>')
  .action(run(async (path: string) => ({ data: await request(path) })))

const skill = program
  .command('skill')
  .description('Print the agent skill that matches this CLI version')
  .option('--path', 'print the skill directory instead, for linking into an agent')
  .action(async (options: { path?: boolean }) => {
    process.stdout.write(options.path ? `${bundledSkill}/\n` : await readFile(join(bundledSkill, 'SKILL.md'), 'utf8'))
  })

skill
  .command('update')
  .description('Replace installed copies of the skill that are older than this CLI; a custom description is kept')
  .option('--force', 'also replace copies that were edited by hand')
  .action(
    run(
      async (options: { force?: boolean }) => ({ data: await updateSkills(Boolean(options.force)) }),
      view(text.skillUpdateSchema, value => text.skillUpdate(context, value))
    )
  )

const topicsFolder = join(packageRoot, 'skills', 'topics')

/** The topics of the skill this CLI ships, by name */
async function skillTopics(): Promise<Topic[]> {
  const files = (await readdir(topicsFolder)).filter(file => file.endsWith('.md')).sort()

  return Promise.all(files.map(async file => parseTopic(file, await readFile(join(topicsFolder, file), 'utf8'))))
}

const cliTopics = async () => (await skillTopics()).filter(topic => topic.surfaces.includes('cli'))

async function readTopic(name: string, lines?: string) {
  const topics = await cliTopics()
  const topic = topics.find(item => item.name === name.trim().toLowerCase())

  if (!topic) throw new UsageError(`Unknown topic "${name}". Topics: ${topics.map(item => item.name).join(', ')}`, `${cmd()} skill topics`)
  const range = lines === undefined ? null : parseLines(lines)

  if (lines !== undefined && !range) throw new UsageError('--lines takes <from>:<to>, for example 10:40, 10: or :40')
  const text = renderTopic(topic, 'cli')
  const part = sliceLines(text, range)

  if (!part) throw new UsageError(`The topic ${topic.name} has ${text.split('\n').length} lines`)

  return { name: topic.name, summary: topic.summary, lines: { from: part.from, to: part.to, total: part.total }, text: part.text }
}

skill
  .command('topics')
  .alias('list')
  .description('List the topics of the skill: the details of each kind of task, read one with skill read')
  .action(
    run(
      async () => ({ data: { topics: (await cliTopics()).map(topic => ({ name: topic.name, summary: topic.summary })) } }),
      view(text.skillTopicsSchema, value => text.skillTopics(context, value))
    )
  )

skill
  .command('read')
  .description('Read one topic of the skill, or the lines of it given by --lines')
  .argument('<topic>', 'name of the topic, from skill topics')
  .option('--lines <from:to>', 'only these lines, for example 10:40 (from skill search)')
  .action(
    run(async (name: string, options: { lines?: string }) => ({ data: await readTopic(name, options.lines) }), view(text.skillTopicSchema, text.skillTopic))
  )

skill
  .command('search')
  .description('Find the topics of the skill and their lines in which every word of the query starts a word; else the lines with the most of them')
  .argument('<words...>')
  .action(
    run(
      async (query: string[]) => {
        const topics = (await cliTopics()).map(topic => ({ name: topic.name, summary: topic.summary, text: renderTopic(topic, 'cli') }))
        const joined = query.join(' ').trim()

        if (!topicQueryWords(joined).length) throw new UsageError('skill search needs a word of two or more letters', `${cmd()} skill topics`)

        const found = searchTopics(topics, joined)

        return { data: { query: joined, ...found }, results: found.topics.length }
      },
      view(text.skillSearchSchema, value => text.skillSearch(context, value))
    )
  )

skill
  .command('personalize')
  .description(
    "Add the user's topics (ten words at most) to the description of the skill copy at --file: their interests, then topics from their reading once they agreed"
  )
  .requiredOption('--file <path>', 'SKILL.md of the loaded skill, or its folder')
  .addOption(
    new Option('--reading <answer>', 'agree or decline: whether topics from their reading go into the tail; remembered on this machine').choices([
      'agree',
      'decline',
    ])
  )
  .action(
    run(
      async (options: { file: string; reading?: string }) => ({ data: await personalizeSkill({ request, cmd }, options) }),
      view(text.personalizeSchema, text.personalize)
    )
  )

// Examples under --help of every command, from the same table as the manifest
for (const command of runnable(program)) {
  const meta = COMMAND_META.get(commandPath(command))
  const examples = meta?.examples ?? []
  const account = meta ? HELP_ACCOUNT.get(meta.signIn) : undefined

  if (account) command.addHelpText('after', `\n${account}`)

  if (examples.length) command.addHelpText('after', `\nExamples:\n${examples.map(example => `  $ giftsofprometheus ${example}`).join('\n')}`)
}

/** Whether the usage report is sent, and what turned it off */
function telemetryState() {
  const off = telemetryOffBy(process.env, process.argv.slice(2)) ?? (telemetryTarget(base) ? null : 'GIFTSOFPROMETHEUS_URL')

  return { on: off === null, ...(off ? { offBy: off } : {}) }
}

start()
