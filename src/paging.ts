// Lists come one page per call; the JSON names the next page

import { z } from 'zod'
import { listShape } from './agent-view.js'
import { keepRaw } from './transport.js'

const pageShape = z.object({ page: z.number().int().min(1), totalPages: z.number().int().min(0) })

/**
 * One page per call: the JSON names the next page, null on the last, from the page and the number of pages the
 * service gave. A list the service does not page (or an answer without them) has no next page.
 */
export function withNextPage(result: unknown) {
  const list = listShape.safeParse(result)

  if (!list.success) return result
  const paged = pageShape.safeParse(result)

  return keepRaw(result, { ...list.data, nextPage: paged.success && paged.data.page < paged.data.totalPages ? paged.data.page + 1 : null })
}
