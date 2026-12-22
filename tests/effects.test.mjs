// What a run leaves behind and sends besides its output: state files, locks, repeats of a request, hints of the inbox
import assert from 'node:assert/strict'
import { access, mkdir, utimes, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { test } from 'node:test'
import { machine, until } from './support/machine.mjs'

const REC_ID = '00000000-0000-4000-8000-000000000001'

const talk = { id: 1, slug: 'one', title: 'One' }

const list = { items: [talk], page: 1, totalPages: 1, total: 1 }

const ok = body => ({ body })

test('only a request creates the config folder and the installation id', async () => {
  const pc = await machine(() => ok(list))

  try {
    // Calls that end without a request, also ones refused after the command started
    for (const args of [
      ['--help'],
      ['--version'],
      ['commands'],
      ['skill'],
      ['skill', 'topics'],
      ['skill', 'search', 'page'],
      ['talks', 'search', ' '],
      ['talks', 'content', 'one', '--from', '9', '--to', '3'],
      ['request', '/admin'],
      ['request', '/api/knowledge/../../admin'],
      ['share', 'delete', 'abcdefghijkm'],
      ['login', '--wait'],
    ]) {
      await pc.cli(['--json', ...args])
      assert.equal(await pc.files(), null, args.join(' '))
    }

    assert.deepEqual(pc.requests, [])

    assert.equal((await pc.cli(['--json', 'talks', 'list'])).code, 0)
    assert.deepEqual(await pc.files(), ['client.json'])
    assert.deepEqual([await pc.mode(), await pc.mode('client.json')], [0o700, 0o600])
    const { id } = await pc.saved('client.json')

    await pc.cli(['--json', 'talks', 'list'])
    assert.deepEqual(
      pc.requests.map(request => [request.headers['x-client-id'], request.headers['x-skill-tail']]),
      [
        [id, 'none'],
        [id, 'none'],
      ]
    )
  } finally {
    await pc.close()
  }
})

test('a config folder that cannot be written drops the installation id and fails no read', async () => {
  const pc = await machine(() => ok({ ...list, recId: REC_ID }))

  try {
    await mkdir(join(pc.home, '.config'))
    await writeFile(pc.folder, 'a file')
    const result = await pc.cli(['--json', 'talks', 'search', 'one'])

    assert.equal(result.code, 0, result.stderr)
    assert.equal(pc.requests[0].headers['x-client-id'], undefined)
    assert.equal(pc.requests[0].headers['x-skill-tail'], 'none')
  } finally {
    await pc.close()
  }
})

test('state files: what each command writes, readable by the user only, and what a sign-in removes', async () => {
  const pc = await machine(({ route }) => {
    if (route.startsWith('GET /api/knowledge/talks?')) return ok({ ...list, recId: REC_ID })

    if (route.endsWith('/onboarding/deck')) return ok({ deck: [talk] })

    if (route.endsWith('/device/code')) return ok({ user_code: 'CODE-0001', device_code: 'device-1', interval: 1, expires_in: 900 })

    if (route.endsWith('/device/token')) return ok({ access_token: 'token-1' })

    return ok({ linked: null, link: { url: 'https://t.me/bot?start=x', expiresAt: '2999-01-01T00:00:00.000Z' } })
  })

  const { base } = pc

  try {
    for (const args of [
      ['talks', 'search', 'One  Talk'],
      ['onboarding', 'deck', '--interest', 'agents=interested', '--query-text', ' voice '],
      ['telegram', 'connect'],
      ['login', '--start'],
    ])
      await pc.cli(['--json', ...args])

    await pc.save('consent.json', { base, reading: 'agreed' })
    const names = ['client.json', 'consent.json', 'guest-lists.json', 'login.json', 'onboarding.json', 'searches.json', 'telegram.json']

    assert.deepEqual(await pc.files(), names, 'no lock or temporary file is left')

    for (const name of names) assert.equal(await pc.mode(name), 0o600, name)
    const { at, ...entry } = (await pc.saved('searches.json')).entries[0]
    const { draftId, ...draft } = await pc.saved('onboarding.json')
    const { deadline, ...device } = await pc.saved('login.json')

    assert.deepEqual(entry, { kind: 'talks', key: 'one talk | 1 |', useful: true })
    assert.ok(Date.now() - at < 60_000 && draftId.length === 36 && Math.abs(deadline - Date.now() - 900_000) < 60_000)
    assert.deepEqual(await pc.saved('guest-lists.json'), { base, ids: [REC_ID] })
    assert.deepEqual(draft, { base, interests: [{ topic: 'agents', level: 'interested' }], deck: [1], reactions: [], queryText: 'voice' })
    assert.deepEqual(device, { base, deviceCode: 'device-1', userCode: 'CODE-0001', interval: 1 })
    assert.deepEqual(await pc.saved('telegram.json'), { base, url: 'https://t.me/bot?start=x', expiresAt: Date.parse('2999-01-01T00:00:00.000Z') })

    assert.equal((await pc.cli(['--json', 'login', '--wait'])).code, 0)
    assert.deepEqual(await pc.files(), ['client.json', 'credentials.json', 'guest-lists.json', 'onboarding.json'])
    assert.deepEqual(await pc.saved('credentials.json'), { base, token: 'token-1' })
    assert.equal(await pc.mode('credentials.json'), 0o600)
  } finally {
    await pc.close()
  }
})

test('Ctrl-C releases the lock of the run, and an old lock is taken over', async () => {
  let answered = false

  const pc = await machine(({ route }) =>
    route.endsWith('/device/code') && !answered ? null : ok({ user_code: 'CODE-0001', device_code: 'device-1', interval: 1, expires_in: 900 })
  )

  const lock = join(pc.folder, 'login.json.lock')

  try {
    const child = pc.start(['--json', 'login', '--start'])
    const end = pc.ended(child)

    await until(() => pc.requests.length, 'its first request', child)
    await access(lock)
    child.kill('SIGINT')
    assert.deepEqual(await end, { code: 130, stdout: '', stderr: '' })
    assert.deepEqual(await pc.files(), ['client.json'], 'no lock is left')

    // A lock of a run that still exists, written two minutes ago
    answered = true
    await pc.save('login.json.lock', String(process.pid))
    const old = new Date(Date.now() - 120_000)
    await utimes(lock, old, old)
    const started = Date.now()
    const next = await pc.cli(['--json', 'login', '--start'])

    assert.equal(next.code, 3, next.stderr)
    assert.ok(Date.now() - started < 5000)
    assert.deepEqual(await pc.files(), ['client.json', 'login.json'])
  } finally {
    await pc.close()
  }
})

test('what is repeated: a read after 502-504, a change only after 503, a write of the user never', async () => {
  const read = ['request', '/api/knowledge/profile']
  const change = ['mailings', 'set', 'all', 'off']

  const runs = [
    { args: read, status: 502, sent: 3 },
    { args: read, status: 504, sent: 3 },
    { args: read, status: 500, sent: 1 },
    { args: read, status: 503, body: { error: 'Closed', code: 'internal' }, sent: 1 },
    { args: change, status: 503, sent: 3 },
    { args: change, status: 502, sent: 1 },
    { args: ['suggest', 'more talks'], status: 503, sent: 1 },
    { args: ['inbox'], status: 503, sent: 1 },
  ]

  await Promise.all(
    runs.map(async ({ args, status, body = '', sent }) => {
      const pc = await machine(() => ({ status, body }), { signedIn: true })
      const name = `${args.join(' ')} ${status}`

      try {
        assert.equal((await pc.cli(['--json', ...args])).code, 1, name)
        assert.equal(pc.requests.length, sent, name)

        if (sent === 3) {
          const [first, second, third] = pc.requests.map(request => request.at)

          assert.ok(second - first >= 490 && third - second >= 1490, `${name}: the pauses before the repeats`)
        }
      } finally {
        await pc.close()
      }
    })
  )
})

test('unread messages of the inbox are told once per answer, before the hints of the command, never next to an error', async () => {
  let unread = '3'

  const pc = await machine(
    ({ route }) => {
      const headers = { 'X-Inbox-Unread': unread }

      if (route.startsWith('POST /api/knowledge/talks/one/content')) return { status: 404, body: { error: 'No transcript', code: 'talk_not_found' }, headers }

      return { body: route.startsWith('GET /api/knowledge/talks/') ? talk : { accepted: 1 }, headers }
    },
    { signedIn: true }
  )

  const line = 'Inbox: 3 unread messages from the Gifts of Prometheus project for the user: giftsofprometheus inbox'
  const change = ['--json', 'mailings', 'set', 'all', 'off']

  try {
    // Two requests, two answers that tell it
    const saved = await pc.cli(['--json', 'favorites', 'add', 'one'])
    assert.deepEqual(JSON.parse(saved.stdout), { next: [line, line], accepted: 1 })
    assert.equal(saved.stderr, `${line}\n${line}\n`)

    const get = await pc.cli(['--json', 'talks', 'get', 'one'])
    assert.equal(get.stderr, `${line}\nNext: the full transcript — giftsofprometheus talks content one\n`)
    assert.deepEqual(JSON.parse(get.stdout).next, [line, 'the full transcript — giftsofprometheus talks content one'])

    const failed = await pc.cli(['--json', 'talks', 'content', 'one'])
    assert.equal(failed.stdout, '')
    assert.deepEqual(Object.keys(JSON.parse(failed.stderr)), ['error'])

    // --raw keeps the answer as it came; the hint stays on stderr
    const raw = await pc.cli(['--json', '--raw', 'talks', 'get', 'one'])
    assert.equal(raw.stdout, `${JSON.stringify(talk)}\n`)
    assert.match(raw.stderr, /^Inbox: 3 /)

    unread = '1'
    assert.match((await pc.cli(change)).stderr, /^Inbox: 1 unread message from/)

    for (unread of ['0', '-1', '1.5', '10001', 'many']) assert.equal((await pc.cli(change)).stderr, '', unread)
  } finally {
    await pc.close()
  }
})
