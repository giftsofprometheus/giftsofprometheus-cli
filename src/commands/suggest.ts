// suggest: what the catalog lacks, sent to the editor on behalf of the user

import { z } from 'zod'
import { type Command } from 'commander'
import * as text from '../render.js'
import { suggestedSchema } from '../contracts.js'
import { type CommandContext } from '../context.js'
import { collect } from '../options.js'
import { printable } from '../render.js'
import { type ServiceRequest } from '../request.js'
import { view } from '../run.js'
import { textOrStdin } from '../stdin.js'
import { ApiError, TransportError, UsageError } from '../transport.js'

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
async function sendSuggestion(request: ServiceRequest, body: { text: string; links: string[]; query?: string }) {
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

export function register(program: Command, { run, request }: CommandContext) {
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

          return { data: await sendSuggestion(request, input.data) }
        },
        view(suggestedSchema, text.suggested)
      )
    )
}
