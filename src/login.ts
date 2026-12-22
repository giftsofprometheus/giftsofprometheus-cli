// The sign-in through the browser (the device flow, RFC 8628): one code at a time for a person to confirm, kept while it
// lives, and the wait for the confirmation

import { spawn } from 'node:child_process'
import { unlink } from 'node:fs/promises'
import { z } from 'zod'
import * as text from './render.js'
import { EXIT } from './exit.js'
import { detectAgent } from './output.js'
import { type Result } from './run.js'
import { changePending, credentials, forgetReading, pendingLogin, pendingTelegram, readState, saveJson, stored, withLock } from './state.js'
import { ApiError, base, DeadlineReached, UsageError } from './transport.js'
import { type ServiceRequest } from './request.js'
import { living, pendingDocument, type Poll, reusable, sleep, WAIT_LIMIT_MAX_S, WAIT_LIMIT_S, waitFor } from './wait.js'

// Windows is skipped: a short program name is looked up in the current directory before PATH, so a checkout could plant cmd.exe,
// and cmd.exe also interprets & | ^ in the URL. The printed link is enough there
function openBrowser(url: URL) {
  const opener = process.platform === 'darwin' ? '/usr/bin/open' : process.platform === 'win32' ? null : 'xdg-open'

  // Set by the tests, and useful on a remote machine where the local browser is the wrong one
  if (!opener || process.env.GIFTSOFPROMETHEUS_NO_BROWSER) return
  const child = spawn(opener, [url.href], { detached: true, stdio: 'ignore', shell: false })
  child.on('error', () => {})
  child.unref()
}

type DeviceLogin = { base: string; deviceCode: string; userCode: string; interval: number; deadline: number }

const deviceLoginSchema = z.object({
  base: z.string(),
  deviceCode: z.string().min(1).max(512),
  userCode: z.string().regex(/^[A-Z0-9-]{4,32}$/i),
  interval: z.number().int().min(1).max(60),
  deadline: z.number(),
})

const verificationUrl = (userCode: string) => {
  const url = new URL('/device', base)
  url.searchParams.set('user_code', userCode)

  return url
}

/** `--timeout` of a wait in seconds, or the default limit */
export function waitLimitMs(timeout: string | undefined) {
  if (timeout === undefined) return WAIT_LIMIT_S * 1000
  const seconds = Number(timeout)

  if (!/^\d+$/.test(timeout) || seconds < 1 || seconds > WAIT_LIMIT_MAX_S)
    throw new UsageError(`--timeout is a number of seconds from 1 to ${WAIT_LIMIT_MAX_S}`)

  return seconds * 1000
}

/** The pending login while it lives long enough to be confirmed; an older one is left to a running wait */
async function livingLogin(): Promise<DeviceLogin | null> {
  const device = await readState(pendingLogin, deviceLoginSchema)

  if (device && reusable(device.deadline)) return device

  if (device && !living(device.deadline)) await unlink(pendingLogin).catch(() => {})

  return null
}

/** The code shown before expired unconfirmed: the new one says so */
const EXPIRED_BEFORE = { previous: 'expired', message: 'The previous sign-in code expired before it was confirmed; this is a new one.' } as const

const tokenSchema = z.object({ access_token: z.string().min(1), expires_in: z.number().optional() })

/**
 * Saves the session of a confirmed code and removes the pending code only while it is still this one: a newer `--start`
 * may have issued another code meanwhile, and the user may be looking at it. `locked`: the caller holds the lock already.
 */
async function finishLogin(token: z.infer<typeof tokenSchema>, device: DeviceLogin, locked = false) {
  await saveJson(credentials, { base, token: token.access_token })

  if (locked) await unlink(pendingLogin).catch(() => {})
  else await changePending(pendingLogin, deviceLoginSchema, saved => saved.deviceCode === device.deviceCode, null)
  await unlink(pendingTelegram).catch(() => {})
  await forgetReading()

  return { data: { signedIn: true, expiresIn: token.expires_in } }
}

/** Another run signed in with this code: it saved the session and removed the code, which a newer `--start` may have replaced */
async function finishedElsewhere(device: DeviceLogin) {
  const pending = await readState(pendingLogin, deviceLoginSchema).catch(() => null)

  return pending?.deviceCode !== device.deviceCode && (await stored()) !== null
}

/** The user declined the sign-in, or its code expired unconfirmed: the sign-in has ended, the CLI did not fail */
const signInEnded = (e: unknown): e is ApiError & { code: 'login_denied' | 'login_expired' } =>
  e instanceof ApiError && (e.code === 'login_denied' || e.code === 'login_expired')

export const signInOutcomeSchema = z.object({ signedIn: z.literal(false), message: z.string() })

/** The device code expired on the service: the wait ends without a session */
class LoginExpired extends Error {}

/** `request` calls the service; `cmd` and `jsonMode` give the texts the launcher and the reader of this run */
export function createLogin({ request, cmd, jsonMode }: { request: ServiceRequest; cmd: () => string; jsonMode: () => boolean }) {
  async function startLogin(): Promise<DeviceLogin> {
    // Bounded: a zero interval would poll without pause and a huge expiry would poll forever
    const data = z
      .object({
        user_code: z.string().regex(/^[A-Z0-9-]{4,32}$/i),
        device_code: z.string().min(1).max(512),
        interval: z.number().int().min(1).max(60).optional(),
        expires_in: z.number().int().min(1).max(1800).optional(),
      })
      .parse(await request('/api/auth/device/code', 'POST', { client_id: 'giftsofprometheus' }, false))

    openBrowser(verificationUrl(data.user_code))

    return {
      base,
      deviceCode: data.device_code,
      userCode: data.user_code,
      interval: data.interval ?? 5,
      deadline: Date.now() + (data.expires_in ?? 900) * 1000,
    }
  }

  const loginWait = () => `${cmd()} login --wait`

  /**
   * The link and the code, and what an agent does next: an agent that goes straight to `login --wait` leaves the user without
   * the code, since many chats show the agent's text only when its turn ends. `verificationUrl`, `userCode` and `expiresIn`
   * are the fields of earlier versions under their old names.
   */
  const loginPrompt = (device: DeviceLogin) => ({
    ...pendingDocument(
      verificationUrl(device.userCode).href,
      device.userCode,
      device.deadline,
      `Give the user ${jsonMode() ? 'url and code' : 'the link and the code'} in one message and end your turn, so they see them. When they reply, run \`${loginWait()}\` (it waits for the confirmation), then repeat the command that needed the account. If they say they declined or the code expired, the sign-in has ended: tell them which of the two, continue without the account and start another login only if they ask.`
    ),
    verificationUrl: verificationUrl(device.userCode).href,
    userCode: device.userCode,
    expiresIn: Math.max(0, Math.round((device.deadline - Date.now()) / 1000)),
  })

  /**
   * `login --start`: the pending code while it lives, else a new one. A stored code is polled once first, also when it is
   * about to expire or has expired by this machine's clock: the person may have confirmed it (the run signs in, exit 0) or
   * declined it (the outcome, as `login --wait` gives it), and a code the service calls expired is followed by a new one
   * that says so. The lock keeps two runs from issuing two codes.
   */
  function startLoginForPerson() {
    return withLock(`${pendingLogin}.lock`, async (): Promise<Result> => {
      const saved = await readState(pendingLogin, deviceLoginSchema)

      if (saved) {
        const once = await pollLogin(saved, Math.min(Date.now() + 10_000, Math.max(saved.deadline, Date.now() + 5_000)))
          .then(poll => ('done' in poll ? poll : ('pending' as const)))
          .catch(e => {
            if (e instanceof LoginExpired) return 'expired' as const

            // The user declined the code this run would show again: the same outcome as `login --wait` gives, on stdout
            if (signInEnded(e) && e.code === 'login_denied') return 'denied' as const
            throw e
          })

        if (once === 'denied') {
          await unlink(pendingLogin).catch(() => {})

          return signInOutcome('login_denied')
        }

        if (once !== 'pending' && once !== 'expired') return finishLogin(once.done, saved, true)

        if (once === 'pending' && reusable(saved.deadline)) {
          return { data: loginPrompt(saved), exit: EXIT.person }
        }

        await unlink(pendingLogin).catch(() => {})
        const device = await startLogin()

        await saveJson(pendingLogin, device)

        // A code still pending but about to expire is replaced without a word; one that expired is named
        return { data: { ...loginPrompt(device), ...(once === 'expired' || !living(saved.deadline) ? EXPIRED_BEFORE : {}) }, exit: EXIT.person }
      }

      const device = await startLogin()
      await saveJson(pendingLogin, device)

      // The user confirms the code in the browser: the agent ends its turn here (exit 3)
      return { data: loginPrompt(device), exit: EXIT.person }
    })
  }

  /**
   * The login a person confirms while this run waits: the living one, else a new one, saved either way, so a wait cut by
   * Ctrl-C or by the expiry of the run continues with `login --wait`. The lock keeps two runs from issuing two codes.
   */
  function personLogin() {
    return withLock(`${pendingLogin}.lock`, async () => {
      const saved = await livingLogin()

      if (saved) return saved
      const device = await startLogin()
      await saveJson(pendingLogin, device)

      return device
    })
  }

  /** Signs a person at the terminal in through the browser while the command waits */
  async function signIn() {
    const device = await personLogin()
    console.error(`Sign-in needed. Open ${verificationUrl(device.userCode)} and confirm the code ${device.userCode}`)
    const signed = await waitLogin(device, Infinity)

    // A wait without a limit ends signed in or expired (an error): never pending, so this only narrows the type
    if (!('signedIn' in signed.data)) throw new ApiError('The sign-in did not finish')
    console.error(text.signedIn({ signedIn: true }))
  }

  /**
   * Without a flag: start and wait in one run, for a person. `--start` returns the link at once so an agent can show it, and
   * a repeat returns the same link and code while they live; `--wait` waits for that login at most `--timeout` seconds.
   */
  async function login(options: { start?: boolean; wait?: boolean; timeout?: string }): Promise<Result> {
    if (options.start && options.wait) throw new UsageError('Use either --start or --wait')

    if (options.timeout !== undefined && !options.wait) throw new UsageError('--timeout goes with --wait')

    if (options.wait) {
      const deadline = Date.now() + waitLimitMs(options.timeout)
      const device = await readState(pendingLogin, deviceLoginSchema)

      // The login finished in another run: nothing to wait for
      if (!device && (await stored())) return { data: { signedIn: true } }

      if (!device) throw new UsageError(`No pending login: run ${cmd()} login --start first`)

      // Declined or expired is an outcome of the wait, not a failure of the CLI: it comes on stdout like the others, with exit 1
      return waitLogin(device, deadline).catch(e => {
        if (!signInEnded(e)) throw e

        return signInOutcome(e.code)
      })
    }

    // An agent, or a reader of JSON, cannot show the code while this run waits: a plain login returns it like --start
    if (options.start || jsonMode() || detectAgent(process.env).agent) return startLoginForPerson()

    const device = await personLogin()

    console.error(`Open ${verificationUrl(device.userCode)} and confirm the code ${device.userCode}`)

    if (!jsonMode()) console.error(text.dim('Waiting for the confirmation…'))

    return waitLogin(device, Infinity)
  }

  /** One poll of the device flow (RFC 8628); a poll cut by the deadline of the wait is still pending */
  async function pollLogin(device: DeviceLogin, deadline: number): Promise<Poll<z.infer<typeof tokenSchema>>> {
    try {
      return {
        done: tokenSchema.parse(
          await request(
            '/api/auth/device/token',
            'POST',
            { grant_type: 'urn:ietf:params:oauth:grant-type:device_code', device_code: device.deviceCode, client_id: 'giftsofprometheus' },
            false,
            { deadline }
          )
        ),
      }
    } catch (e) {
      if (e instanceof DeadlineReached) return { pending: true }

      if (!(e instanceof ApiError)) throw e
      const said = `${e.oauth ?? ''} ${e.message}`

      // 429: a server limit on polling; back off like slow_down instead of failing a login the user may already have confirmed
      if (/slow.down|too frequently/i.test(said) || e.status === 429) return { pending: true, slowDown: true }

      if (/authorization.pending|pending/i.test(said)) return { pending: true }

      // The caller removes the pending code: only while it is still this one
      if (/access.denied/i.test(said)) {
        throw new ApiError(
          'The user declined the sign-in in the browser',
          e.status,
          'login_denied',
          'Tell the user they declined the sign-in, then continue without the account; start another login only if they ask'
        )
      }

      if (/expired/i.test(said)) throw new LoginExpired()
      throw e
    }
  }

  async function waitLogin(device: DeviceLogin, deadline: number) {
    const same = (saved: DeviceLogin) => saved.deviceCode === device.deviceCode

    const result = await waitFor({
      poll: until => pollLogin(device, until),
      interval: device.interval,
      expiresAt: device.deadline,
      deadline,
      sleep,
      // The longer interval is kept with the pending login, so the next wait starts with it
      onSlowDown: async interval => changePending(pendingLogin, deviceLoginSchema, same, { ...device, interval }).catch(() => {}),
    }).catch(async e => {
      if (e instanceof LoginExpired) return { expired: true as const }

      if (e instanceof ApiError && e.code === 'login_denied') await changePending(pendingLogin, deviceLoginSchema, same, null)
      // Another wait on this code won the race: the service refuses the used code, while the sign-in itself succeeded
      else if (await finishedElsewhere(device)) return { signedIn: true as const }
      throw e
    })

    if ('signedIn' in result) return { data: { signedIn: true } }

    if ('done' in result) return finishLogin(result.done, device)

    if ('expired' in result && (await finishedElsewhere(device))) return { data: { signedIn: true } }

    if ('expired' in result) {
      await changePending(pendingLogin, deviceLoginSchema, same, null)
      throw new ApiError(
        'The sign-in code expired before the user confirmed it',
        1,
        'login_expired',
        `Tell the user the sign-in code expired, then continue without the account. Start a new one with ${cmd()} login --start only if they ask`
      )
    }

    // Still waiting: the same code stays valid, the next wait continues (exit 4)
    return {
      data: pendingDocument(
        verificationUrl(device.userCode).href,
        device.userCode,
        device.deadline,
        `The user has not confirmed the code yet. Run \`${loginWait()}\` again to keep waiting, or give the user the link and the code once more if they lost them.`
      ),
      exit: EXIT.pending,
    }
  }

  /**
   * What `login --wait` (and `login --start` after a declined code) prints when the sign-in has ended: `message` is the fact
   * for the user, in the words of neither the agent nor the user
   */
  function signInOutcome(code: 'login_denied' | 'login_expired') {
    const denied = code === 'login_denied'

    return {
      data: {
        signedIn: false,
        status: denied ? 'denied' : 'expired',
        code,
        message: denied ? 'The sign-in was declined in the browser.' : 'The sign-in code expired before it was confirmed.',
        nextStep: `Say message to the user in their language and continue without the account. Start a new sign-in with ${cmd()} login --start only if they ask.`,
      },
      exit: EXIT.error,
      error: code,
    }
  }

  return { login, signIn }
}
