import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'
import * as answers from './support/answers.mjs'
import { machine } from './support/machine.mjs'

/** A run in JSON: its exit code and its one document, the data or the error */
const json = pc => async args => {
  const { code, stdout, stderr } = await pc.cli(['--json', ...args])

  // An error goes to stderr as one document, and stdout stays empty
  return { code, data: JSON.parse(stdout || stderr.trim().split('\n').at(-1)) }
}

test('CLI validates credentials and business responses while preserving raw JSON output', async () => {
  const pc = await machine({
    'GET /api/knowledge/talks?page=2': answers.page({ items: [], page: 2 }),
    'GET /api/account/me': answers.account(),
    'GET /api/knowledge/talks/good': answers.talk({ slug: 'good', title: 'Keep this field' }),
    // Answers the CLI refuses: a talk without its id and slug, a code that is no text
    'GET /api/knowledge/talks/bad': answers.broken('GET /api/knowledge/talks/:key', ['talkRef'], { title: 'Missing ID and slug' }),
    'POST /api/auth/device/code': answers.broken('POST /api/auth/device/code', ['deviceCodeSchema'], { user_code: 123 }),
  })

  const { requests } = pc
  const cli = json(pc)

  try {
    await pc.save('credentials.json', { base: pc.base, token: 7 })
    const list = await cli(['talks', 'list', '--page', '2'])
    assert.equal(list.code, 0)
    assert.match(requests.at(-1).headers['user-agent'], /^giftsofprometheus\/\d/, 'the service names CLI devices by this prefix')
    assert.equal(list.data.page, 2)
    assert.equal(requests.at(-1).route, 'GET /api/knowledge/talks?page=2')
    const raw = await cli(['request', '/api/account/me'])
    assert.equal(raw.code, 0)
    const { id: client } = await pc.saved('client.json')
    assert.match(client, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/)
    assert.deepEqual(
      requests.slice(-2).map(request => request.headers['x-client-id']),
      [client, client],
      'every request names the same installation'
    )
    assert.equal(requests.at(-1).headers.authorization, undefined)
    const sent = requests.length

    for (const path of ['/api/users', '/api/knowledge/../users', '/api/knowledge/%2e%2e/graphql', 'http://example.com/api/knowledge/talks']) {
      const outside = await cli(['request', path])
      assert.equal(outside.code, 2, path)
      assert.ok(outside.data.error.message, path)
    }

    assert.match(
      (await cli(['request', 'talks/good/state'])).data.error.message,
      /full path starting with \/api\/knowledge\//,
      'a relative path says what to pass'
    )
    assert.equal(requests.length, sent, 'paths outside the public API are rejected before any request')
    assert.deepEqual(pc.reports, [], 'nor in a usage report')
    assert.equal((await cli(['talks', 'get', 'good'])).data.title, 'Keep this field')
    assert.equal((await cli(['favorites', 'add', 'bad'])).code, 1)
    assert.equal(pc.routes().includes('POST /api/knowledge/events'), false)
    assert.equal((await cli(['login'])).code, 1)
    assert.equal(
      pc.routes().some(route => route.endsWith(' /api/auth/device/token')),
      false
    )
  } finally {
    await pc.close()
  }
})

test('ask, catalog search and the catalog list send the saved session and validate options before requests', async () => {
  const { version } = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'))

  const pc = await machine(({ route, headers }) => {
    if (route.startsWith('GET /api/knowledge/talks?')) return { body: answers.page({ recId: answers.REC_ID, items: [] }) }

    // Only the search of passages asks for a sign-in: any other address is not found
    if (!route.startsWith('GET /api/knowledge/passages?')) return answers.serviceError(404, 'not_found')

    return headers.authorization ? { body: answers.passages({ items: [] }) } : answers.serviceError(401, 'login_required')
  })

  const { requests } = pc
  const cli = json(pc)

  try {
    const unauthenticated = await cli(['ask', 'a'])
    assert.equal(unauthenticated.data.error.status, 401)
    assert.match(unauthenticated.data.error.nextStep, /login --start/)
    assert.deepEqual(pc.routes(), ['GET /api/knowledge/passages?q=a&slides=1'])
    assert.equal(requests.at(-1).headers.authorization, undefined)
    await cli(['talks', 'search', 'a'])
    assert.equal(requests.at(-1).headers.authorization, undefined)
    assert.equal((await cli(['talks', 'list'])).code, 0, 'a guest lists the catalog too')
    assert.equal(requests.at(-1).headers.authorization, undefined)
    await pc.save('credentials.json', { base: pc.base, token: 'secret' })
    const result = await cli(['ask', 'a', '--q', 'b', '--q', 'c', '--limit', '5', '--per-talk', '1'])
    assert.equal(result.code, 0)
    // The hint of an empty search is also in the JSON, for an agent that drops stderr
    assert.deepEqual(Object.keys(result.data), ['next', 'recId', 'items'])
    assert.deepEqual(result.data.items, [])
    assert.match(result.data.next[0], /^no transcript passage matches/)
    const { route, headers, body } = requests.at(-1)
    assert.deepEqual(
      { route, body, authorization: headers.authorization, agent: headers['user-agent'] },
      {
        route: 'GET /api/knowledge/passages?q=a&q=b&q=c&slides=1&limit=5&perTalk=1',
        body: undefined,
        authorization: 'Bearer secret',
        agent: `giftsofprometheus/${version}`,
      }
    )
    await cli(['talks', 'search', 'a'])
    assert.equal(requests.at(-1).headers.authorization, 'Bearer secret')
    await cli(['talks', 'list', '--page', '60'])
    assert.equal(requests.at(-1).route, 'GET /api/knowledge/talks?page=60')
    assert.equal(requests.at(-1).headers.authorization, 'Bearer secret', 'the service counts the pages of an account by its session')
    const count = requests.length

    for (const args of [
      ['ask', 'a', '--q', 'b', '--q', 'c', '--q', 'd'],
      ['ask', 'a', '--limit', 'x'],
      ['ask', 'a', '--per-talk', 'x'],
    ])
      assert.equal((await cli(args)).code, 2)
    assert.equal(requests.length, count)
    assert.deepEqual(pc.reports, [])
  } finally {
    await pc.close()
  }
})

test('doctor tells a used-up limit from a service that is not there', async () => {
  const pc = await machine(
    ({ route }) =>
      route === 'GET /api/knowledge/talks'
        ? answers.serviceError(429, 'rate_limited')
        : route === 'GET /api/account/me'
          ? { body: answers.account() }
          : answers.serviceError(404, 'not_found'),
    { signedIn: true }
  )

  try {
    const { code, data } = await json(pc)(['doctor'])
    assert.equal(code, 0)
    assert.deepEqual([data.reachable, data.authenticated, data.nextStep], [true, true, null])
    assert.match(pc.requests.find(request => request.route === 'GET /api/knowledge/talks').headers.authorization, /^Bearer /)
  } finally {
    await pc.close()
  }
})
