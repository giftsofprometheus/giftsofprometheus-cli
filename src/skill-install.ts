// The skill on this machine: its copies in the agent folders, their update, the topics of the user in a description, and
// the daily check for a newer version

import { randomUUID } from 'node:crypto'
import { open, readFile, realpath, rename, stat, unlink, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { basename, isAbsolute, join, resolve } from 'node:path'
import { z } from 'zod'
import { installed, packageRoot, shellQuote, updateCommand, version } from './package.js'
import { mergeSkill, newerVersion, personalDescription, skillDescription, skillHash, tailCount, tailTitle, tailTitles, tailTopics } from './skill-files.js'
import { consentFile, readState, saveJson, skillLock, skillState, updateState, withLock } from './state.js'
import { ApiError, base, UsageError } from './transport.js'
import { type ServiceRequest } from './request.js'

export const bundledSkill = join(packageRoot, 'skills', 'giftsofprometheus')

const DAY_MS = 24 * 60 * 60 * 1000

const updateStateSchema = z.object({ base: z.string(), checkedAt: z.number(), latest: z.string().nullable() })

const historySchema = z.array(z.object({ version: z.string(), hash: z.string(), description: z.string().nullable() }))

const shortPath = (path: string) => (path.startsWith(homedir()) ? '~' + path.slice(homedir().length) : path)

async function fetchLatest(): Promise<string | null> {
  try {
    const response = await fetch('https://registry.npmjs.org/@giftsofprometheus/cli/latest', {
      headers: { Accept: 'application/json', 'User-Agent': `giftsofprometheus/${version}` },
      redirect: 'error',
      signal: AbortSignal.timeout(1500),
    })

    if (!response.ok) return null
    const parsed = z.object({ version: z.string().regex(/^\d+\.\d+\.\d+/) }).safeParse(await response.json())

    return parsed.success ? parsed.data.version : null
  } catch {
    return null
  }
}

/** The latest npm version, asked at most once a day; `fresh` is true when this call asked npm */
export async function latestVersion(force = false): Promise<{ latest: string | null; fresh: boolean }> {
  const state = await readState(updateState, updateStateSchema)

  if (!force && state && Date.now() - state.checkedAt < DAY_MS) return { latest: state.latest, fresh: false }
  // npx and source runs never ask npm: they already run the version that was asked for
  const latest = installed ? ((await fetchLatest()) ?? state?.latest ?? null) : null

  // A failed check also counts, so an offline machine does not wait for npm on every run
  await saveJson(updateState, { base, checkedAt: Date.now(), latest }).catch(() => {})

  return { latest, fresh: true }
}

export const updateCheckDisabled = () => Boolean(process.env.GIFTSOFPROMETHEUS_NO_UPDATE_CHECK || process.env.CI)

/** Once a day, after a command: a line on stderr when the CLI or an installed skill is behind. Never fails the command */
export async function updateNotice() {
  if (updateCheckDisabled()) return

  try {
    const { latest, fresh } = await latestVersion()

    if (!fresh) return
    const lines = []

    if (installed && latest && newerVersion(latest, version))
      lines.push(`Update: giftsofprometheus ${latest} is available (installed ${version}). Run: ${updateCommand}`)

    for (const skill of await installedSkills())
      if (skill.status === 'outdated') lines.push(`Update: the agent skill in ${skill.path} is older than this CLI. Run: giftsofprometheus skill update`)

    if (lines.length) console.error(lines.join('\n'))
  } catch {}
}

type SkillStatus = 'current' | 'outdated' | 'modified' | 'linked'

// Where agents and `npx skills add` keep personal and project skills
function skillDirectories() {
  const roots = [homedir(), process.cwd()]
  const homes = [process.env.CLAUDE_CONFIG_DIR, process.env.CODEX_HOME].filter((value): value is string => Boolean(value && isAbsolute(value)))

  return [
    ...roots.flatMap(root => ['.agents', '.claude', '.codex', '.cursor'].map(agent => join(root, agent, 'skills', 'giftsofprometheus'))),
    ...homes.map(home => join(home, 'skills', 'giftsofprometheus')),
  ]
}

async function skillHistory() {
  return historySchema.parse(JSON.parse(await readFile(join(packageRoot, 'skills', 'history.json'), 'utf8')))
}

/**
 * Installed copies of the skill, each once even when several agent folders link to it.
 * The description line is not compared: a custom one, or a personal tail, does not make a copy outdated.
 */
export async function installedSkills(): Promise<Array<{ path: string; file: string; status: SkillStatus; version: string | null }>> {
  const bundled = await realpath(bundledSkill)
  const current = skillHash(await readFile(join(bundled, 'SKILL.md'), 'utf8'))
  const history = await skillHistory()
  const seen = new Set<string>()
  const found = []

  for (const folder of skillDirectories()) {
    let real: string

    try {
      real = await realpath(folder)
    } catch {
      continue
    }

    if (seen.has(real)) continue
    seen.add(real)

    if (real === bundled) {
      found.push({ path: shortPath(folder), file: join(real, 'SKILL.md'), status: 'linked' as const, version })
      continue
    }

    let text: string

    try {
      text = await readFile(join(real, 'SKILL.md'), 'utf8')
    } catch {
      continue
    }

    const hash = skillHash(text)
    const known = history.findLast(entry => entry.hash === hash)
    const status: SkillStatus = hash === current ? 'current' : known ? 'outdated' : 'modified'

    found.push({ path: shortPath(folder), file: join(real, 'SKILL.md'), status, version: known?.version ?? null })
  }

  return found
}

export async function updateSkills(force: boolean) {
  const bundled = await readFile(join(bundledSkill, 'SKILL.md'), 'utf8')
  const stock = (await skillHistory()).flatMap(entry => (entry.description ? [entry.description] : []))
  const updated = []
  const unchanged = []

  for (const skill of await installedSkills()) {
    if (skill.status !== 'outdated' && !(force && skill.status === 'modified')) {
      unchanged.push({ path: skill.path, status: skill.status })
      continue
    }

    const text = mergeSkill(bundled, await readFile(skill.file, 'utf8'), stock)
    const temporary = `${skill.file}.${randomUUID()}.tmp`

    try {
      await writeFile(temporary, text, { mode: (await stat(skill.file)).mode & 0o777, flag: 'wx' })
      await rename(temporary, skill.file)
    } catch (e) {
      await unlink(temporary).catch(() => {})
      throw e
    }

    updated.push({ path: skill.path, from: skill.version })
  }

  return { version, updated, unchanged }
}

const skillStateSchema = z.object({ base: z.string(), file: z.string().optional() })

// Only the frontmatter is needed, so a large or odd file never costs more than this
const SKILL_HEAD_BYTES = 8192

// A slow disk only drops the header, it never holds a command back
const SKILL_TAIL_BUDGET_MS = 500

let skillTailValue: Promise<string | null> | undefined

/** Topics in the tail of one copy of this skill, or null when the path is not a readable copy */
async function copyTail(path: string): Promise<number | null> {
  try {
    const file = await open(path, 'r')

    try {
      if (!(await file.stat()).isFile()) return null
      const buffer = Buffer.alloc(SKILL_HEAD_BYTES)
      const { bytesRead } = await file.read(buffer, 0, SKILL_HEAD_BYTES, 0)
      const head = buffer.subarray(0, bytesRead).toString('utf8')

      if (!/^---\r?\nname: giftsofprometheus\r?\n/.test(head)) return null
      const line = skillDescription(head)

      return line ? Math.min(10, tailCount(line)) : null
    } finally {
      await file.close()
    }
  } catch {
    return null
  }
}

/** Topics in the tail of the copies in the agent folders and the one personalize wrote (the most of any), or `none` */
async function installedTail(): Promise<number | 'none'> {
  const state = await readState(skillState, skillStateSchema)
  const paths = [...skillDirectories().map(folder => join(folder, 'SKILL.md')), ...(state?.file ? [state.file] : [])]
  const real = new Set(await Promise.all(paths.map(path => realpath(path).catch(() => null))))
  const tails = (await Promise.all([...real].map(path => (path ? copyTail(path) : null)))).filter(tail => tail !== null)

  return tails.length ? Math.max(...tails) : 'none'
}

/** The X-Skill-Tail value, read once per run; a failure or a slow disk only drops the header */
export function skillTailHeader(): Promise<string | null> {
  skillTailValue ??= new Promise<string | null>(done => {
    const timer = setTimeout(() => done(null), SKILL_TAIL_BUDGET_MS)

    installedTail().then(
      tail => {
        clearTimeout(timer)
        done(String(tail))
      },
      () => {
        clearTimeout(timer)
        done(null)
      }
    )
  })

  return skillTailValue
}

const consentSchema = z.object({ base: z.string(), reading: z.enum(['agreed', 'declined']) })

type Reading = 'agreed' | 'declined'

/** Saves the user's answer about topics from their reading; a failure is an error, so a lost answer is never reported as kept */
async function saveReading(answer: Reading) {
  try {
    await saveJson(consentFile, { base, reading: answer })
  } catch (e) {
    throw new ApiError(`Could not save the answer in ${consentFile}: ${e instanceof Error ? e.message : 'write failed'}`)
  }
}

async function savedReading(): Promise<Reading | undefined> {
  return (await readState(consentFile, consentSchema))?.reading
}

// A lock older than this belongs to a run that died; personalize itself takes a few seconds at most
const SKILL_LOCK_STALE_MS = 30_000

const SKILL_LOCK_WAIT_MS = 10_000

/** One personalize at a time on this machine: the answer and the tail are read and written inside, so a late run never undoes a newer answer */
const withSkillLock = <T>(work: () => Promise<T>): Promise<T> =>
  withLock(skillLock, work, Infinity, {
    staleMs: SKILL_LOCK_STALE_MS,
    waitMs: SKILL_LOCK_WAIT_MS,
    busy: 'Another skill personalize is running; try again in a few seconds',
  })

const profileTopics = z.object({
  interests: z.array(z.object({ topic: z.string().optional(), level: z.enum(['high', 'interested', 'not_interested']) })),
  // A service before inferred interests sends none
  inferredInterests: z.array(z.object({ topic: z.string(), score: z.number() })).default([]),
  // The service could not compute them this time: the list is empty, but it does not mean «no topics»
  inferredUnavailable: z.literal(true).optional(),
  topics: z.array(z.object({ slug: z.string(), title: z.string(), section: z.string().nullable() })),
})

/** Titles of the user's questionnaire topics, strong interests first, subtopics before whole sections, and of their inferred topics, strongest first */
async function personalTopics(request: ServiceRequest): Promise<{ explicit: string[]; inferred: string[]; unavailable: boolean }> {
  const profile = profileTopics.parse(await request('/api/knowledge/profile'))
  const bySlug = new Map(profile.topics.map(t => [t.slug, t]))

  const explicit = profile.interests
    .flatMap(i => {
      const topic = i.topic === undefined ? undefined : bySlug.get(i.topic)

      return topic && i.level !== 'not_interested' ? [{ title: topic.title, order: (i.level === 'high' ? 0 : 2) + (topic.section ? 0 : 1) }] : []
    })
    .sort((a, b) => a.order - b.order)
    .map(t => t.title)

  const named = new Set(explicit.map(tailTitle))

  const inferred = [...profile.inferredInterests]
    .sort((a, b) => b.score - a.score)
    .flatMap(i => bySlug.get(i.topic)?.title ?? [])
    .filter(title => !named.has(tailTitle(title)))

  return { explicit, inferred, unavailable: profile.inferredUnavailable === true }
}

/**
 * The tail: questionnaire topics, then the strongest inferred topics that fit. Among the inferred topics that fit, those
 * already in the tail keep their order, so a small change of weights does not rewrite the file; a topic that no longer
 * ranks among the ones that fit gives its place up.
 */
function tailWithReading(explicit: string[], inferred: string[], current: string[]): string[] {
  const fit = new Set(tailTopics([...explicit, ...inferred]))
  const chosen = inferred.filter(title => fit.has(tailTitle(title)))
  const kept = (title: string) => current.indexOf(tailTitle(title))
  const ordered = [...chosen.filter(t => kept(t) >= 0).sort((a, b) => kept(a) - kept(b)), ...chosen.filter(t => kept(t) < 0)]

  return tailTopics([...explicit, ...ordered])
}

type TailSource = 'explicit' | 'inferred' | 'mixed'

function tailSource(topics: string[], explicit: string[]): TailSource | null {
  if (!topics.length) return null
  const named = new Set(explicit.map(tailTitle))
  const fromReading = topics.filter(t => !named.has(t)).length

  return fromReading === 0 ? 'explicit' : fromReading === topics.length ? 'inferred' : 'mixed'
}

/** What a run tells the service besides its result: counts and the consent state, never the topics themselves */
type PersonalizeReport = {
  topics: number
  source: TailSource | null
  reading: Reading | 'unasked'
  answer?: 'agree' | 'decline'
  suggested: number
  added: number
  removed: number
  unavailable: boolean
}

/** After `skill personalize`: remember a copy it could write and tell the service what happened. Never fails or waits long */
async function reportPersonalize(request: ServiceRequest, file: string, result: 'written' | 'unchanged' | 'write_failed', report: PersonalizeReport) {
  if (result !== 'write_failed') await saveJson(skillState, { base, file }).catch(() => {})
  skillTailValue = undefined

  const body = {
    result,
    topics: report.topics,
    ...(report.source ? { tail_source: report.source } : {}),
    reading: report.reading,
    ...(report.answer ? { answer: report.answer } : {}),
    suggested: report.suggested,
    // A tail that could not be written did not change
    ...(result === 'write_failed' ? {} : { added: report.added, removed: report.removed }),
    ...(report.unavailable ? { inferred_unavailable: true } : {}),
  }

  await request('/api/knowledge/skill/personalize', 'POST', body, true, { timeoutMs: 2000, retry: false }).catch(() => {})
}

/** The run that personalizes: how it calls the service, and the launcher its texts name */
type Caller = { request: ServiceRequest; cmd: () => string }

/**
 * Adds the user's topics to the description of the skill copy the agent loaded, so the agent reaches for it on them too.
 * Only a SKILL.md of this skill is changed; a copy that cannot be written is reported with a command for the user.
 */
export async function personalizeSkill({ request, cmd }: Caller, o: { file: string; reading?: string }) {
  if (o.reading !== undefined && o.reading !== 'agree' && o.reading !== 'decline') throw new UsageError('--reading takes agree or decline')
  const answer: Reading | undefined = o.reading === 'agree' ? 'agreed' : o.reading === 'decline' ? 'declined' : undefined

  return withSkillLock(() => personalizeLocked({ request, cmd }, o.file, answer))
}

async function personalizeLocked({ request, cmd }: Caller, path: string, answer: Reading | undefined) {
  // The answer is kept first, before the network and the file: a run that fails later still remembers it
  if (answer) await saveReading(answer)
  const given = resolve(path)
  const file = basename(given) === 'SKILL.md' ? given : join(given, 'SKILL.md')
  let text: string

  try {
    text = await readFile(file, 'utf8')
  } catch {
    throw new UsageError(`No skill file at ${file}`)
  }

  if (!/^---\r?\nname: giftsofprometheus\r?\n/.test(text)) throw new UsageError(`${file} is not the giftsofprometheus skill`)
  const line = skillDescription(text)

  if (!line) throw new ApiError(`${file} has no description line`)

  const reading = answer ?? (await savedReading())
  const { explicit, inferred, unavailable } = await personalTopics(request)
  const current = tailTitles(line)
  const named = new Set(explicit.map(tailTitle))
  // When the service could not compute the topics, the ones from reading already in the tail stay as they are
  const fromReading = unavailable ? current.filter(title => !named.has(title)) : inferred
  const withReading = tailWithReading(explicit, fromReading, current)
  // Topics from reading go in only after the user agreed; until they answer, the output names what would be added
  const topics = reading === 'agreed' ? withReading : tailTopics(explicit)
  const suggested = reading ? [] : withReading.filter(t => !topics.includes(t))
  const source = tailSource(topics, explicit)
  const next = personalDescription(line, topics)
  const extra = { ...(source ? { source } : {}), reading: reading ?? 'unasked', ...(suggested.length ? { suggested } : {}) }

  const report: PersonalizeReport = {
    topics: topics.length,
    source,
    reading: reading ?? 'unasked',
    ...(answer ? { answer: answer === 'agreed' ? ('agree' as const) : ('decline' as const) } : {}),
    suggested: suggested.length,
    added: topics.filter(t => !current.includes(t)).length,
    removed: current.filter(t => !topics.includes(t)).length,
    unavailable,
  }

  if (next === line) {
    await reportPersonalize(request, file, 'unchanged', report)

    return { personalized: true, changed: false, path: file, topics, ...extra }
  }

  const temporary = `${file}.${randomUUID()}.tmp`

  try {
    await writeFile(
      temporary,
      text.replace(/\r\n/g, '\n').replace(line, () => next),
      { mode: (await stat(file)).mode & 0o777, flag: 'wx' }
    )
    await rename(temporary, file)
  } catch (e) {
    await unlink(temporary).catch(() => {})
    await reportPersonalize(request, file, 'write_failed', report)

    return {
      personalized: false,
      path: file,
      topics,
      ...extra,
      reason: e instanceof Error ? e.message : 'Write failed',
      // The answer is already saved, but the flag keeps the command the same as the one the user agreed to
      command: `${cmd()} skill personalize --file ${shellQuote(file)}${answer ? ` --reading ${answer === 'agreed' ? 'agree' : 'decline'}` : ''}`,
    }
  }

  await reportPersonalize(request, file, 'written', report)

  return { personalized: true, changed: true, path: file, topics, ...extra }
}
