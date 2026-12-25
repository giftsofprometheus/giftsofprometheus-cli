// A call of the service in a run: the session, the client headers, the inbox hint and the lists a guest got

import { z } from 'zod'
import { recordedList } from './contracts.js'
import { conversationHeader } from './conversation.js'
import { installationId as createdInstallationId } from './installation.js'
import { version } from './package.js'
import { skillTailHeader } from './skill-install.js'
import { clientFile, guestListsFile, PENDING_LOCK_MS, readState, saveJson, secureDirectory, stored, withLock } from './state.js'
import { ApiError, base, type Limits, send } from './transport.js'

/** A call of the service as a command makes it, with the session unless `authenticated` is false; the answer is checked by the caller */
export type ServiceRequest = (path: string, method?: string, body?: unknown, authenticated?: boolean, limits?: Limits) => Promise<unknown>

type Hint = (json: string, human?: string | null) => void

const GUEST_LISTS_MAX = 50

const guestListsSchema = z.object({ base: z.string(), ids: z.array(z.string()).max(GUEST_LISTS_MAX) })

let clientId: Promise<string | null> | undefined

/** Created once, as the sender of reports creates it; a config folder that cannot be written only drops the header, it never fails a command */
function installationId(): Promise<string | null> {
  clientId ??= createdInstallationId(clientFile, secureDirectory)

  return clientId
}

/** How this client names itself. Its parts are read from disk by the first request of a run, never by a run without one */
async function clientHeaders(path: string) {
  const installation = await installationId()
  const tail = await skillTailHeader()

  return {
    'X-Knowledge-Client': 'agent',
    'User-Agent': `giftsofprometheus/${version}`,
    ...(installation ? { 'X-Client-Id': installation } : {}),
    ...(tail ? { 'X-Skill-Tail': tail } : {}),
    ...conversationHeader(path, process.env, process.argv.slice(2)),
  }
}

/** Read and written under a lock, so guest searches run at once keep each other's recId */
function rememberGuestList(recId: string) {
  return withLock(
    `${guestListsFile}.lock`,
    async () => {
      const known = (await readState(guestListsFile, guestListsSchema))?.ids ?? []

      if (known.includes(recId)) return
      await saveJson(guestListsFile, { base, ids: [...known, recId].slice(-GUEST_LISTS_MAX) })
    },
    Date.now() + PENDING_LOCK_MS
  )
}

/** A call of the service in this run: with the session when there is one, and with what its answer means for the run */
export function createRequest({ hint, cmd }: { hint: Hint; cmd: () => string }): ServiceRequest {
  return async (path, method = 'GET', body, authenticated = true, limits = {}) => {
    const credential = authenticated ? await stored() : null

    const { data, unread } = await send(path, {
      method,
      body,
      ...(credential ? { token: credential.token } : {}),
      clientHeaders: () => clientHeaders(path),
      ...limits,
    })

    if (unread) hint(`Inbox: ${unread} unread message${unread === 1 ? '' : 's'} from the Gifts of Prometheus project for the user: ${cmd()} inbox`)
    const list = credential === null ? recordedList.safeParse(data) : null

    // Only kept to tell such a recId later: a config folder that cannot be written never fails the command
    if (list?.success) await rememberGuestList(list.data.recId).catch(() => {})

    return data
  }
}

/**
 * A call with the recId of a list. The service ties a list a guest got to no account and keeps refusing it for one; for a
 * recId this machine got without a session the call goes on once without it, and says so. Any other refusal stays.
 */
export async function withList<T>(hint: Hint, recId: string | undefined, call: (recId: string | undefined) => Promise<T>): Promise<T> {
  try {
    return await call(recId)
  } catch (e) {
    if (recId === undefined || !(e instanceof ApiError) || e.code !== 'unknown_recommendation') throw e

    if (!(await readState(guestListsFile, guestListsSchema))?.ids.includes(recId)) throw e
    hint(
      `The recId ${recId} is of a list found before sign-in, which the service does not tie to this account, so this ran without it. Lists found from now on carry a recId of this account.`
    )

    return call(undefined)
  }
}
