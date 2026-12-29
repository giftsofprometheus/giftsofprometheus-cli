// ask: passages of the transcripts

import { z } from 'zod'
import { type Command } from 'commander'
import * as text from '../render.js'
import { agentView } from '../agent-view.js'
import { passagesCount, passagesSchema } from '../contracts.js'
import { type CommandContext, context } from '../context.js'
import { collect, input } from '../options.js'
import { view } from '../run.js'
import { burst, burstHint, rememberSearch, repeatHint, stopSearching, withSearchFacts } from '../search-history.js'
import { UsageError } from '../transport.js'

/**
 * After an empty `ask`: the search already matched the meaning of every formulation, so new wordings of the same question
 * find nothing either
 */
const emptyAskHint = (launcher: string) =>
  `Next: no transcript passage matches. Do not repeat the search with new wordings of the same question. For a name, a title or a conference use ${launcher} talks search, as passages may miss them. Otherwise tell the user the catalog has no talk on it, and offer to send the topic to the editor (${launcher} suggest -- '<the request in the user words>'); send only the text the user agreed to.`

/** The same for a person in a terminal: what to try, without the instructions for an agent */
const emptyAskHuman = (launcher: string) =>
  `No transcript passage matches. For a name, a title or a conference try ${launcher} talks search; to ask the editor for talks on it: ${launcher} suggest -- '<your request>'`

/** The service takes one to three texts of up to 200 characters; a plain message tells an agent what to drop */
function askQueries(values: string[]) {
  const queries = values.map(value => value.trim())

  if (queries.some(value => !value)) throw new UsageError('Empty formulation: the query and every --q need text')

  if (queries.length > 3)
    throw new UsageError(`ask takes at most 3 formulations in total: the query and up to two --q. Got ${queries.length}; drop ${queries.length - 3}.`)
  const long = queries.find(value => value.length > 200)

  if (long !== undefined) throw new UsageError(`A formulation is longer than 200 characters (${long.length}); shorten it`)

  return queries
}

export function register(program: Command, { run, request, hint, cmd }: CommandContext) {
  program
    .command('ask')
    .description(
      'Find relevant passages in talk transcripts, and talks where only a slide shows it; without any, a Next: hint says not to repeat the search with new wordings'
    )
    .argument('<query>', 'question or search formulation')
    .option('--q <query>', 'another formulation; the query and --q together are at most three, so at most two --q', collect, [])
    .option('--limit <n>', 'maximum number of talks (1-20)')
    .option('--per-talk <n>', 'maximum passages per talk (1-3)')
    .action(
      run(
        async (query: string, options: { q: string[]; limit?: string; perTalk?: string }) => {
          const queries = askQueries([query, ...options.q])

          const number = z.string().regex(/^\d+$/)
          const params = new URLSearchParams()

          for (const value of queries) params.append('q', value)
          // Slides come in a field of their own; a service without them ignores the parameter
          params.set('slides', '1')

          if (options.limit !== undefined) params.set('limit', input(number, options.limit, '--limit is a whole number'))

          if (options.perTalk !== undefined) params.set('perTalk', input(number, options.perTalk, '--per-talk is a whole number'))

          const result = await request(`/api/knowledge/passages?${params}`)
          const found = passagesCount.safeParse(result)
          const empty = found.success && !found.data.items.length

          const seen = await rememberSearch('ask', [...queries].sort().join(' | '), !empty)

          // `ask` needs sign-in: the user is signed in here
          if (stopSearching(seen)) hint(repeatHint(cmd(), seen, true), null)
          else {
            if (burst(seen)) hint(burstHint(seen), null)

            if (empty) hint(emptyAskHint(cmd()), emptyAskHuman(cmd()))
          }

          return { data: withSearchFacts(result, seen), results: found.success ? found.data.items.length : undefined }
        },
        view(passagesSchema, value => text.passages(context, value)),
        { view: agentView }
      )
    )
}
