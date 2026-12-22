// inbox, mailings: the project's mailings, for the agent and by channel

import { z } from 'zod'
import { Argument, type Command, Option } from 'commander'
import * as text from '../render.js'
import { inboxSchema, mailingSetSchema, mailingsSchema, subscriptionSchema } from '../contracts.js'
import { type CommandContext } from '../context.js'
import { type ServiceRequest } from '../request.js'
import { view } from '../run.js'
import { ApiError, checked, TransportError, UsageError } from '../transport.js'

/**
 * Reading marks the messages read on the service, so it is never repeated: a repeat after a lost answer would find them
 * read already. An unclear failure says where they are.
 */
async function readInbox({ request, cmd }: Pick<CommandContext, 'request' | 'cmd'>, o: { includeRead?: boolean }) {
  try {
    const data = await request(`/api/knowledge/inbox${o.includeRead ? '?include_read=1' : ''}`, 'GET', undefined, true, { retry: false })

    if (!inboxSchema.safeParse(data).success) throw new ApiError('The answer of the service was unreadable', 502)

    return { data }
  } catch (e) {
    if (!(e instanceof ApiError) || (e.status !== 1 && e.status < 500)) throw e

    // A network failure stays one: it is not a fault of the CLI to report
    const Failure = e instanceof TransportError ? TransportError : ApiError

    throw new Failure(e.message, e.status, e.code, `The messages may have been marked read: ${cmd()} inbox --include-read shows the last 10 read ones`)
  }
}

const inboxMailing = z.enum(['updates', 'digest', 'all'])

const switchInbox = (request: ServiceRequest, on: boolean) => async (o: { mailing: string }) => {
  const mailing = inboxMailing.safeParse(o.mailing)

  if (!mailing.success) throw new UsageError('--mailing is updates, digest or all')

  return { data: await request('/api/knowledge/inbox/subscription', 'POST', { on, mailing: mailing.data }) }
}

export function register(program: Command, { run, request, cmd }: CommandContext) {
  const inbox = program
    .command('inbox')
    .description('Read unread messages of the agent inbox: project news and the weekly letter the user subscribed to; returned messages count as read')
    .option('--include-read', 'also show the last 10 messages read before')
    .action(run((options: { includeRead?: boolean }) => readInbox({ request, cmd }, options), view(inboxSchema, text.inbox)))

  inbox
    .command('subscribe')
    .description(
      'Turn the agent inbox on: project news and the weekly letter arrive as messages for the agent (only this channel; email: mailings set, Telegram: telegram connect)'
    )
    .addOption(new Option('--mailing <name>', 'updates (project news), digest (weekly letter) or all').choices(['updates', 'digest', 'all']).default('all'))
    .action(run(switchInbox(request, true), view(subscriptionSchema, text.subscription)))

  inbox
    .command('unsubscribe')
    .description('Turn the agent inbox off')
    .addOption(new Option('--mailing <name>', 'updates (project news), digest (weekly letter) or all').choices(['updates', 'digest', 'all']).default('all'))
    .action(run(switchInbox(request, false), view(subscriptionSchema, text.subscription)))

  const mailingsCommand = program
    .command('mailings')
    .description('Show the mailings of the project (weekly letter, project news) by channel: email, agent inbox, Telegram')
    .action(run(async () => ({ data: checked(mailingsSchema, await request('/api/knowledge/mailings', 'GET')) }), view(mailingsSchema, text.mailings)))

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
        view(mailingSetSchema, text.mailingSet)
      )
    )
}
