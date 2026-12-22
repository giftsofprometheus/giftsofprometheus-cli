// A talk by its slug or id, and what the user did with it

import { z } from 'zod'
import { randomUUID } from 'node:crypto'
import { type CommandContext } from './context.js'
import { input, recIdOption } from './options.js'
import { type ServiceRequest, withList } from './request.js'
import { checked } from './transport.js'

export async function resolveTalk(request: ServiceRequest, value: string) {
  return checked(
    z.object({ id: z.number(), slug: z.string() }).loose(),
    await request(`/api/knowledge/talks/${encodeURIComponent(value)}`, 'GET', undefined, false)
  )
}

export async function event(
  { request, hint }: Pick<CommandContext, 'request' | 'hint'>,
  talk: string,
  type: 'bookmark' | 'unbookmark' | 'like' | 'dislike' | 'not_interested' | 'clear_reaction',
  recId?: string
) {
  const item = await resolveTalk(request, talk)

  // With a recId the service takes the context from that list; `similar` only passes its check
  const source = (list: string | undefined) =>
    list === undefined ? { context: 'talk_page' } : { context: 'similar', recId: input(recIdOption, list, '--rec-id is the recId UUID of a list') }

  return withList(hint, recId, list => request('/api/knowledge/events', 'POST', [{ id: randomUUID(), type, talkId: item.id, ...source(list) }]))
}
