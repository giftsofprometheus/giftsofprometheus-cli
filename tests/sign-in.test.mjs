// The pending code of src/login.ts, without a command around it: what the service answers decides what stays on disk
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, beforeEach, test } from 'node:test'

const config = await mkdtemp(join(tmpdir(), 'gop-sign-in-'))

after(() => rm(config, { recursive: true, force: true }))

// Read when the modules are loaded
process.env.XDG_CONFIG_HOME = config

process.env.GIFTSOFPROMETHEUS_URL = 'http://localhost:1'

process.env.GIFTSOFPROMETHEUS_NO_BROWSER = '1'

const { createLogin } = await import('../dist/login.js')

const { credentials, pendingLogin, saveJson } = await import('../dist/state.js')

const { ApiError, base } = await import('../dist/transport.js')

const read = file =>
  readFile(file, 'utf8').then(
    text => JSON.parse(text),
    () => null
  )

const refusal = oauth => new ApiError(oauth, 400, undefined, undefined, undefined, oauth)

/** The sign-in of one run; `poll` answers each poll of the token or throws, `issued` counts the codes the service gave */
function run(poll) {
  const seen = { issued: 0, polls: 0 }

  const request = async path => {
    if (path.endsWith('/device/code')) {
      seen.issued += 1

      return { user_code: `NEW-000${seen.issued}`, device_code: `new-${seen.issued}`, interval: 1, expires_in: 900 }
    }

    seen.polls += 1

    return poll()
  }

  return { seen, ...createLogin({ request, cmd: () => 'gop', jsonMode: () => true }) }
}

const refuse = oauth => () => Promise.reject(refusal(oauth))

const pending = (name, extra = {}) => ({
  base,
  deviceCode: name,
  userCode: `${name.toUpperCase()}-CODE`,
  interval: 1,
  deadline: Date.now() + 900_000,
  ...extra,
})

beforeEach(async () => {
  await rm(pendingLogin, { force: true })
  await rm(credentials, { force: true })
})

test('--start shows the saved code again without asking for a new one', async () => {
  const saved = pending('mine')
  await saveJson(pendingLogin, saved)
  const { login, seen } = run(refuse('authorization_pending'))
  const { data, exit } = await login({ start: true })

  assert.equal(exit, 3)
  assert.equal(data.code, saved.userCode)
  assert.deepEqual(seen, { issued: 0, polls: 1 })
  assert.deepEqual(await read(pendingLogin), saved)
})

test('--start replaces a code the service calls expired and says so', async () => {
  await saveJson(pendingLogin, pending('mine'))
  const { login, seen } = run(refuse('expired_token'))
  const { data, exit } = await login({ start: true })

  assert.equal(exit, 3)
  assert.equal(data.code, 'NEW-0001')
  assert.equal(data.previous, 'expired')
  assert.equal(seen.issued, 1)
  assert.equal((await read(pendingLogin)).deviceCode, 'new-1')
})

test('slow_down makes the interval longer, and the next wait starts with it', async () => {
  await saveJson(pendingLogin, pending('mine'))
  const { login } = run(refuse('slow_down'))
  const { data, exit } = await login({ wait: true, timeout: '1' })

  assert.equal(exit, 4)
  assert.equal(data.status, 'pending')
  assert.deepEqual([(await read(pendingLogin)).deviceCode, (await read(pendingLogin)).interval], ['mine', 6])
})

for (const [name, answer, expected] of [
  ['confirmed', () => Promise.resolve({ access_token: 'session' }), { exit: undefined, signedIn: true }],
  ['declined', refuse('access_denied'), { exit: 1, signedIn: false }],
  ['expired', refuse('expired_token'), { exit: 1, signedIn: false }],
  ['slowed down', refuse('slow_down'), { exit: 4, signedIn: undefined }],
])
  test(`a wait whose code is ${name} leaves the code of a newer --start alone`, async () => {
    const newer = pending('newer')
    await saveJson(pendingLogin, pending('mine'))

    const { login } = run(async () => {
      await saveJson(pendingLogin, newer)

      return answer()
    })

    const { data, exit } = await login({ wait: true, timeout: '1' })

    assert.deepEqual({ exit, signedIn: data.signedIn }, expected)
    assert.deepEqual(await read(pendingLogin), newer)
    assert.equal((await read(credentials))?.token, expected.signedIn ? 'session' : undefined)
  })

test('a wait whose code another run used is signed in', async () => {
  await saveJson(pendingLogin, pending('mine'))

  const { login } = run(async () => {
    await saveJson(credentials, { base, token: 'other' })
    await rm(pendingLogin)
    throw refusal('invalid_grant')
  })

  assert.deepEqual(await login({ wait: true, timeout: '1' }), { data: { signedIn: true } })
  assert.equal((await read(credentials)).token, 'other')
})
