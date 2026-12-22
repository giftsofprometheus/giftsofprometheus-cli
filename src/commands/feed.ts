// feed: the recommendations of the account

import { type Command } from 'commander'
import * as text from '../render.js'
import { agentView } from '../agent-view.js'
import { listSchema } from '../contracts.js'
import { type CommandContext, context } from '../context.js'
import { view } from '../run.js'

export function register(program: Command, { run, request, cmd }: CommandContext) {
  program
    .command('feed')
    .description('Get personalized recommendations')
    .action(
      run(
        async () => ({ data: await request('/api/knowledge/feed') }),
        view(listSchema, value => text.talkList(context, value, `No recommendations yet. Build a profile with: ${cmd()} onboarding topics`)),
        { view: agentView }
      )
    )
}
