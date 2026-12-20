// Topics of the skill: one Markdown file per kind of task in skills/topics/, read with `skill read` and searched with `skill search`.
// A file serves the CLI and the MCP server of the service: lines between <!-- cli --> and <!-- /cli --> are for the CLI only,
// lines between <!-- mcp --> and <!-- /mcp --> for MCP only, the rest for both. The service keeps a copy of the MCP topics.

export type Surface = 'cli' | 'mcp'

export type Topic = { name: string; summary: string; surfaces: Surface[]; body: string }

const SURFACES: readonly Surface[] = ['cli', 'mcp']

const isSurface = (value: string): value is Surface => SURFACES.some(surface => surface === value)

const FRONTMATTER = /^---\n([\s\S]*?)\n---\n/

const NAME = /^[a-z][a-z0-9-]*$/

/** One topic file; a file that breaks the format is an error, so a broken topic never ships */
export function parseTopic(file: string, text: string): Topic {
  const source = text.replace(/\r\n/g, '\n')
  const head = source.match(FRONTMATTER)

  if (!head?.[1]) throw new Error(`${file}: no frontmatter`)

  const fields = new Map(
    head[1].split('\n').map(line => {
      const at = line.indexOf(':')

      return [line.slice(0, at).trim(), line.slice(at + 1).trim()] as const
    })
  )

  const name = fields.get('name') ?? ''
  const summary = fields.get('summary') ?? ''
  const surfaces = (fields.get('surfaces') ?? '').split(',').map(value => value.trim())

  if (!NAME.test(name)) throw new Error(`${file}: name must be lowercase words joined by -`)

  if (!summary) throw new Error(`${file}: no summary`)
  const known = surfaces.filter(isSurface)

  if (!known.length || known.length !== surfaces.length) throw new Error(`${file}: surfaces must be cli, mcp or both`)
  const body = source.slice(head[0].length)

  checkBlocks(file, body)

  return { name, summary, surfaces: known, body }
}

const OPEN = /^<!-- (cli|mcp) -->$/

const CLOSE = /^<!-- \/(cli|mcp) -->$/

const COMMENT = /^<!--.*-->$/

function checkBlocks(file: string, body: string) {
  let open: string | null = null

  for (const [index, line] of body.split('\n').entries()) {
    const opened = line.match(OPEN)?.[1]
    const closed = line.match(CLOSE)?.[1]

    if (opened) {
      if (open) throw new Error(`${file}:${index + 1}: <!-- ${opened} --> inside an open <!-- ${open} --> block`)
      open = opened
    } else if (closed) {
      if (closed !== open) throw new Error(`${file}:${index + 1}: <!-- /${closed} --> closes no open block`)
      open = null
    }
  }

  if (open) throw new Error(`${file}: <!-- ${open} --> is not closed`)
}

/** The text of a topic for one surface: blocks of the other surface and every marker comment are dropped */
export function renderTopic(topic: Topic, surface: Surface): string {
  const kept: string[] = []
  let block: string | null = null

  for (const line of topic.body.split('\n')) {
    const opened = line.match(OPEN)?.[1]

    if (opened) {
      block = opened
      continue
    }

    if (CLOSE.test(line)) {
      block = null
      continue
    }

    if (COMMENT.test(line) || (block !== null && block !== surface)) continue
    kept.push(line)
  }

  return kept
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

export type LineRange = { from: number; to: number }

/** `a:b`, `a:` or `:b`, 1-based and inclusive; null when it is not a range */
export function parseLines(value: string): LineRange | null {
  const match = value.trim().match(/^(\d*):(\d*)$/)

  if (!match || (!match[1] && !match[2])) return null
  const from = match[1] ? Number(match[1]) : 1
  const to = match[2] ? Number(match[2]) : Number.MAX_SAFE_INTEGER

  return from >= 1 && to >= from ? { from, to } : null
}

/** The lines of a text in a range, clamped to its end; null when the range starts after the last line */
export function sliceLines(text: string, range: LineRange | null): { from: number; to: number; total: number; text: string } | null {
  const lines = text.split('\n')
  const total = lines.length
  const from = range?.from ?? 1
  const to = Math.min(range?.to ?? total, total)

  if (from > total) return null

  return { from, to, total, text: lines.slice(from - 1, to).join('\n') }
}

export type Found = { name: string; summary: string; lines: Array<{ line: number; text: string }> }

const LINES_PER_TOPIC = 8

const LINE_CHARS = 240

const words = (query: string) => [
  ...new Set(
    query
      .toLowerCase()
      .split(/[^\p{L}\p{N}_-]+/u)
      .filter(word => word.length > 1)
  ),
]

/**
 * Topics with the lines that hold every word of the query, ignoring case; a topic whose name or summary holds them comes
 * first. When no line holds every word, the lines with the most of them. Line numbers are those of the rendered topic.
 */
export function searchTopics(topics: Array<{ name: string; summary: string; text: string }>, query: string): Found[] {
  const wanted = words(query)

  if (!wanted.length) return []

  const scored = topics.map(topic => ({
    topic,
    head: wanted.every(word => `${topic.name} ${topic.summary}`.toLowerCase().includes(word)),
    lines: topic.text.split('\n').flatMap((text, index) => {
      const lower = text.toLowerCase()
      const hits = wanted.filter(word => lower.includes(word)).length

      return hits ? [{ line: index + 1, text, hits }] : []
    }),
  }))

  const best = Math.max(0, ...scored.flatMap(entry => entry.lines.map(line => line.hits)))
  // Every word in one line when some line has them all, else as many words as any line has
  const needed = best === wanted.length ? wanted.length : best

  return scored
    .map(entry => ({ ...entry, lines: entry.lines.filter(line => line.hits === needed) }))
    .filter(entry => entry.head || entry.lines.length)
    .sort((a, b) => Number(b.head) - Number(a.head) || b.lines.length - a.lines.length || a.topic.name.localeCompare(b.topic.name))
    .map(entry => ({
      name: entry.topic.name,
      summary: entry.topic.summary,
      lines: entry.lines.slice(0, LINES_PER_TOPIC).map(line => ({ line: line.line, text: clip(line.text.trim()) })),
    }))
}

const clip = (text: string) => (text.length > LINE_CHARS ? `${text.slice(0, LINE_CHARS - 1)}…` : text)
