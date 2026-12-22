// favorites: the saved talks

import { type Command } from 'commander'
import * as text from '../render.js'
import { agentView } from '../agent-view.js'
import { pageSchema } from '../contracts.js'
import { type CommandContext, context } from '../context.js'
import { positiveArg, recIdArg } from '../options.js'
import { shellQuote } from '../package.js'
import { withNextPage } from '../paging.js'
import { printable } from '../render.js'
import { view } from '../run.js'
import { event } from '../talk-events.js'

export function register(program: Command, { run, request, hint, cmd }: CommandContext) {
  const favorites = program.command('favorites').description('Manage bookmarks')

  favorites
    .command('list')
    .description('List saved talks')
    .option('--page <page>', 'page number', positiveArg, '1')
    .option('--limit <limit>', 'page size, max 50', positiveArg, '20')
    .action(
      run(
        async (o: { page: string; limit: string }) => ({
          data: withNextPage(await request(`/api/knowledge/favorites?page=${encodeURIComponent(o.page)}&limit=${encodeURIComponent(o.limit)}`)),
        }),
        view(pageSchema, (value, o: { page: string; limit: string }) =>
          text.talkPage(
            context,
            value,
            page => `favorites list --page ${page} --limit ${shellQuote(o.limit)}`,
            `No favorites yet. Save a talk with: ${cmd()} favorites add <slug>`
          )
        ),
        { view: agentView }
      )
    )

  favorites
    .command('add')
    .description('Save a talk to favorites')
    .argument('<slug-or-id>')
    .option('--rec-id <recId>', 'recId of the list the talk came from', recIdArg)
    .action(
      run(
        async (id: string, options: { recId?: string }) => ({ data: await event({ request, hint }, id, 'bookmark', options.recId) }),
        (_, id: string) => `Saved ${printable(id)} to favorites.`
      )
    )

  favorites
    .command('remove')
    .description('Remove a talk from favorites')
    .argument('<slug-or-id>')
    .action(
      run(
        async (id: string) => ({ data: await event({ request, hint }, id, 'unbookmark') }),
        (_, id: string) => `Removed ${printable(id)} from favorites.`
      )
    )
}
