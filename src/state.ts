// What the CLI keeps on this machine: the files of its config folder, the session, and the locks runs share them under

import { randomUUID } from 'node:crypto'
import { rmSync } from 'node:fs'
import { chmod, lstat, mkdir, open, readFile, rename, stat, unlink, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { isAbsolute, join } from 'node:path'
import { z } from 'zod'
import { ApiError, base, DeadlineReached } from './transport.js'
import { sleep } from './wait.js'

// The XDG spec says to ignore a relative XDG_CONFIG_HOME; honouring it would put the token under the working directory, often a Git checkout
const configHome = process.env.XDG_CONFIG_HOME && isAbsolute(process.env.XDG_CONFIG_HOME) ? process.env.XDG_CONFIG_HOME : join(homedir(), '.config')

const directory = join(configHome, 'giftsofprometheus')

export const credentials = join(directory, 'credentials.json')

// A device code started by `login --start` and not yet confirmed; it can be exchanged for a session, so it is kept like one
export const pendingLogin = join(directory, 'login.json')

// A Telegram link made by `telegram connect` and not used yet, reused while it lives so a repeat never replaces the link the user has
export const pendingTelegram = join(directory, 'telegram.json')

// The onboarding draft lives outside the project next to the session, so it survives `login` between `deck` and `finish`
export const onboardingDraft = join(directory, 'onboarding.json')

// When the daily update check last ran and what npm reported then
export const updateState = join(directory, 'update.json')

// A random id of this installation, sent as X-Client-Id so the service counts a guest CLI as one client in its analytics
export const clientFile = join(directory, 'client.json')

// recIds of the lists this machine got without a session: the service ties such a list to no account, so after sign-in it
// does not take it for one; a read or a save with one goes on without it
export const guestListsFile = join(directory, 'guest-lists.json')

// Recent searches of this machine (kind and normalised query only, 30 minutes, at most 50), so a repeated search or a run
// of fruitless ones gets a hint to stop: agents re-ran the same queries dozens of times
export const searchesFile = join(directory, 'searches.json')

// The copy `skill personalize` last wrote, for the X-Skill-Tail header: it may sit outside the agent folders (a plugin
// copy). The service counts in its analytics whether a personal tail is installed, never what it says
export const skillState = join(directory, 'skill.json')

// Whether the user agreed to topics inferred from their activity in the tail; no file until they answer. A file of its
// own: an older CLI rewrites skill.json with only the fields it knows and would drop the answer
export const consentFile = join(directory, 'consent.json')

export const skillLock = join(directory, 'skill.lock')

/** The config folder, created when missing; one of another user or not a folder is refused */
export async function secureDirectory() {
  await mkdir(directory, { recursive: true, mode: 0o700 })
  const info = await lstat(directory)

  if (!info.isDirectory() || (process.getuid && info.uid !== process.getuid())) throw new ApiError(`Unsafe config directory: ${directory}`)
  await chmod(directory, 0o700)
}

// A fresh 0600 file renamed into place: a secret never lands in an existing file with loose permissions or behind a symlink
export async function saveJson<T extends { base: string }>(file: string, value: T) {
  await secureDirectory()
  const temporary = join(directory, `.state-${randomUUID()}.json`)

  try {
    await writeFile(temporary, JSON.stringify(value), { mode: 0o600, flag: 'wx' })
    await rename(temporary, file)
  } catch (e) {
    await unlink(temporary).catch(() => {})
    throw e
  }
}

/** A missing, damaged or foreign-service state file reads as absent: these files are only conveniences, never a session */
export async function readState<T>(file: string, schema: z.ZodType<T & { base: string }>): Promise<T | null> {
  try {
    const parsed = schema.safeParse(JSON.parse(await readFile(file, 'utf8')))

    return parsed.success && parsed.data.base === base ? parsed.data : null
  } catch {
    return null
  }
}

type Credentials = { base: string; token: string }

const credentialsSchema = z.object({ base: z.string(), token: z.string() })

/** Only a missing file means "no session"; a file that cannot be read or parsed may still hold a valid session */
export async function storedAny(): Promise<Credentials | null | 'unreadable'> {
  let text: string

  try {
    text = await readFile(credentials, 'utf8')
  } catch (e) {
    return e instanceof Error && 'code' in e && e.code === 'ENOENT' ? null : 'unreadable'
  }

  try {
    const parsed = credentialsSchema.safeParse(JSON.parse(text))

    return parsed.success ? parsed.data : 'unreadable'
  } catch {
    return 'unreadable'
  }
}

export async function stored(): Promise<Credentials | null> {
  const value = await storedAny()

  return value !== 'unreadable' && value?.base === base ? value : null
}

/** Locks this run holds, released on Ctrl-C too, so the next run does not wait for a lock of a run that is gone */
const heldLocks = new Set<string>()

export function releaseLocks() {
  for (const lock of heldLocks) rmSync(lock, { force: true })
}

/** Whether the run that wrote a lock is gone: the lock holds its process id. Unknown (an empty lock being written, another machine) is alive */
async function ownerGone(lock: string): Promise<boolean> {
  const pid = Number(await readFile(lock, 'utf8').catch(() => ''))

  if (!Number.isInteger(pid) || pid <= 0 || pid === process.pid) return false

  try {
    process.kill(pid, 0)

    return false
  } catch (e) {
    return e instanceof Error && 'code' in e && e.code === 'ESRCH'
  }
}

const LOCK_STALE_MS = 90_000

const LOCK_WAIT_MS = 90_000

/**
 * Runs `fn` while holding `lock`, so two runs at once cannot both issue a sign-in code or a Telegram link and leave the
 * person with the one that was replaced. A lock whose run is gone, or older than `staleMs`, is taken over; a lock that
 * disappears meanwhile is simply tried again.
 */
export async function withLock<T>(
  lock: string,
  fn: () => Promise<T>,
  deadline = Infinity,
  { staleMs = LOCK_STALE_MS, waitMs = LOCK_WAIT_MS, busy = `Another run of the CLI holds ${lock}. Try again in a minute` } = {}
): Promise<T> {
  await mkdir(directory, { recursive: true, mode: 0o700 })
  const until = Date.now() + waitMs

  for (;;) {
    try {
      const handle = await open(lock, 'wx', 0o600)

      heldLocks.add(lock)
      await handle.writeFile(String(process.pid)).finally(() => handle.close())
      break
    } catch (e) {
      if (!(e instanceof Error && 'code' in e && e.code === 'EEXIST')) throw e

      const age = await stat(lock).then(
        info => Date.now() - info.mtimeMs,
        () => null
      )

      // Released between the two calls: try again at once
      if (age === null) continue

      if (age > staleMs || (await ownerGone(lock))) {
        await unlink(lock).catch(() => {})
        continue
      }

      // A wait with a --timeout does not outlast it waiting for the lock either
      if (Date.now() >= deadline) throw new DeadlineReached()

      if (Date.now() > until) throw new ApiError(busy)
      await sleep(100)
    }
  }

  try {
    return await fn()
  } finally {
    heldLocks.delete(lock)
    await unlink(lock).catch(() => {})
  }
}

/** How long a wait tries to take the lock of its pending request to change it; a busy lock leaves the file as it is */
export const PENDING_LOCK_MS = 2_000

/**
 * Changes a pending request a wait polls (a longer interval, or removal once it ended) only while the file still holds that
 * request, under a short lock: a newer `--start` or `connect` may have replaced it, and its code or link must survive. The
 * lock is never held while a person is awaited.
 */
export async function changePending<T extends { base: string }>(file: string, schema: z.ZodType<T>, same: (saved: T) => boolean, next: T | null) {
  await withLock(
    `${file}.lock`,
    async () => {
      const saved = await readState(file, schema)

      if (!saved || !same(saved)) return

      if (next === null) await unlink(file).catch(() => {})
      else await saveJson(file, next)
    },
    Date.now() + PENDING_LOCK_MS
  ).catch(e => {
    if (!(e instanceof DeadlineReached)) throw e
  })
}

/** A new account starts unasked and without searches: the answer and the recent searches of the previous one are dropped on login and logout */
export async function forgetReading() {
  await unlink(consentFile).catch(() => {})
  await unlink(searchesFile).catch(() => {})
}
