// How an agent reads the talks of an answer in JSON

import { z } from 'zod'
import { base } from './transport.js'

export const listShape = z.record(z.string(), z.unknown())

/** Seconds as `--from`/`--to` take them: `1:30` or `1:02:03` */
function clock(total: number) {
  const [hours, minutes, rest] = [Math.floor(total / 3600), Math.floor((total % 3600) / 60), String(total % 60).padStart(2, '0')]

  return hours ? `${hours}:${String(minutes).padStart(2, '0')}:${rest}` : `${minutes}:${rest}`
}

// A speaker of a talk: the service sends `organization` null when the data has no company
const speakerShape = z.object({ organization: z.string().nullable() }).loose()

/**
 * A result as an agent reads it in JSON (`--raw` keeps the answer of the service): the page `url` is the one link of a
 * talk, without the video address and the API path of its content (`talks get` names the video `videoUrl`); a speaker of a
 * talk without a company says so (the speakers that a search names as matches are not talks' speakers and have no such
 * field); passages come without the site's summary of the talk next to them, whose numbers are not the speakers' words.
 */
export function agentView(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(agentView)
  const record = listShape.safeParse(value)

  if (!record.success) return value
  const view = new Map(Object.entries(record.data).map(([key, field]) => [key, agentView(field)]))
  const slug = z.string().min(1).safeParse(view.get('slug'))

  // A service from before page links sends none: the link of the talk page is made of its slug, as the text form does
  if (!view.has('url') && slug.success && (view.has('publication') || view.has('contentUrl'))) view.set('url', `${base}/talks/${encodeURIComponent(slug.data)}`)

  if (z.string().safeParse(view.get('url')).success && (view.has('publication') || view.has('contentUrl'))) {
    view.delete('publication')
    view.delete('contentUrl')
  }

  // A chapter, a paragraph or a passage gives its times as `--from`/`--to` take them, next to `startMs`/`endMs` in
  // milliseconds: agents passed the milliseconds as seconds and read past the end of the talk
  if (z.string().safeParse(view.get('title') ?? view.get('text')).success) {
    const start = z.number().safeParse(view.get('startMs'))
    const end = z.number().safeParse(view.get('endMs'))

    if (start.success) view.set('from', clock(Math.floor(start.data / 1000)))

    if (end.success) view.set('to', clock(Math.ceil(end.data / 1000)))
  }

  const talk = listShape.safeParse(view.get('talk'))

  if (Array.isArray(view.get('passages')) && talk.success) view.set('talk', { ...talk.data, description: undefined })
  const speakers = view.get('speakers')

  // Only the speakers of a talk or a transcript, which have a title
  if (Array.isArray(speakers) && z.string().safeParse(view.get('title')).success)
    view.set(
      'speakers',
      speakers.map(speaker => {
        const known = speakerShape.safeParse(speaker)

        return known.success && !known.data.organization ? { ...known.data, organization: null, organizationNote: 'no company in the data' } : speaker
      })
    )

  return Object.fromEntries(view)
}
