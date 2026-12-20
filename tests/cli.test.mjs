import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdtemp, mkdir, writeFile, readFile, rm } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { test } from 'node:test'

const executable = fileURLToPath(new URL('../dist/index.js', import.meta.url))

test('CLI validates credentials and business responses while preserving raw JSON output', async () => {
  const requests = []

  const server = createServer((request, response) => {
    requests.push({
      path: request.url,
      method: request.method,
      authorization: request.headers.authorization,
      agent: request.headers['user-agent'],
      client: request.headers['x-client-id'],
    })
    response.setHeader('Content-Type', 'application/json')

    if (request.url === '/api/knowledge/talks/good') response.end(JSON.stringify({ id: 1, slug: 'good', title: 'Keep this field' }))
    else if (request.url === '/api/knowledge/talks/bad') response.end(JSON.stringify({ title: 'Missing ID and slug' }))
    else if (request.url === '/api/auth/device/code') response.end(JSON.stringify({ user_code: 123 }))
    else response.end(JSON.stringify({ items: [], page: 2 }))
  })

  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  const address = server.address()

  const base = `http://127.0.0.1:${address.port}`
  const config = await mkdtemp(join(tmpdir(), 'giftsofprometheus-quality-'))

  const cli = args =>
    new Promise((resolve, reject) => {
      const child = spawn(process.execPath, [executable, '--json', ...args], {
        env: {
          ...process.env,
          GIFTSOFPROMETHEUS_URL: base,
          XDG_CONFIG_HOME: config,
          GIFTSOFPROMETHEUS_NO_UPDATE_CHECK: '1',
          GOP_NO_TELEMETRY: '1',
          GIFTSOFPROMETHEUS_NO_BROWSER: '1',
          // Tests read text unless they pass --json: under an agent or in a pipe the CLI would print JSON
          GOP_OUTPUT: 'text',
          // A person runs these, also when the tests run under an agent
          GOP_AGENT: '0',
        },
        timeout: 5000,
      })

      let output = ''
      let failure = ''
      child.stdout.on('data', chunk => (output += chunk))
      // In JSON mode an error goes to stderr as one document, and stdout stays empty
      child.stderr.on('data', chunk => (failure += chunk))
      child.on('error', reject)
      child.on('close', code => resolve({ code, data: JSON.parse(output || failure.trim().split('\n').at(-1)) }))
    })

  try {
    await mkdir(join(config, 'giftsofprometheus'))
    await writeFile(join(config, 'giftsofprometheus', 'credentials.json'), JSON.stringify({ base, token: 7 }))
    const list = await cli(['talks', 'list', '--page', '2'])
    assert.equal(list.code, 0)
    assert.match(requests.at(-1).agent, /^giftsofprometheus\/\d/, 'the service names CLI devices by this prefix')
    assert.equal(list.data.page, 2)
    assert.equal(requests.at(-1).path, '/api/knowledge/talks?page=2')
    const raw = await cli(['request', '/api/account/me'])
    assert.equal(raw.code, 0)
    const { id: client } = JSON.parse(await readFile(join(config, 'giftsofprometheus', 'client.json'), 'utf8'))
    assert.match(client, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/)
    assert.deepEqual(
      requests.slice(-2).map(request => request.client),
      [client, client],
      'every request names the same installation'
    )
    assert.equal(requests.at(-1).authorization, undefined)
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
    assert.equal((await cli(['talks', 'get', 'good'])).data.title, 'Keep this field')
    assert.equal((await cli(['favorites', 'add', 'bad'])).code, 1)
    assert.equal(
      requests.some(request => request.method === 'POST' && request.path === '/api/knowledge/events'),
      false
    )
    assert.equal((await cli(['login'])).code, 1)
    assert.equal(
      requests.some(request => request.path === '/api/auth/device/token'),
      false
    )
  } finally {
    server.close()
    await rm(config, { recursive: true, force: true })
  }
})

test('ask and catalog search send the saved session and validate options before requests', async () => {
  const requests = []
  const { version } = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'))

  const server = createServer((request, response) => {
    requests.push({ path: request.url, method: request.method, authorization: request.headers.authorization, agent: request.headers['user-agent'] })
    response.setHeader('Content-Type', 'application/json')

    if (request.url.startsWith('/api/knowledge/passages') && !request.headers.authorization) {
      response.statusCode = 401
      response.end(JSON.stringify({ error: 'Требуется вход' }))
    } else response.end(JSON.stringify({ recId: 'result', items: [] }))
  })

  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  const base = `http://127.0.0.1:${server.address().port}`
  const config = await mkdtemp(join(tmpdir(), 'giftsofprometheus-ask-'))

  const cli = args =>
    new Promise((resolve, reject) => {
      const child = spawn(process.execPath, [executable, '--json', ...args], {
        env: {
          ...process.env,
          GIFTSOFPROMETHEUS_URL: base,
          XDG_CONFIG_HOME: config,
          GIFTSOFPROMETHEUS_NO_UPDATE_CHECK: '1',
          GOP_NO_TELEMETRY: '1',
          GIFTSOFPROMETHEUS_NO_BROWSER: '1',
          // Tests read text unless they pass --json: under an agent or in a pipe the CLI would print JSON
          GOP_OUTPUT: 'text',
          // A person runs these, also when the tests run under an agent
          GOP_AGENT: '0',
        },
        timeout: 5000,
      })

      let output = ''
      let failure = ''
      child.stdout.on('data', chunk => (output += chunk))
      // In JSON mode an error goes to stderr as one document, and stdout stays empty
      child.stderr.on('data', chunk => (failure += chunk))
      child.on('error', reject)
      child.on('close', code => resolve({ code, data: JSON.parse(output || failure.trim().split('\n').at(-1)) }))
    })

  try {
    const unauthenticated = await cli(['ask', 'a'])
    assert.equal(unauthenticated.data.error.status, 401)
    assert.match(unauthenticated.data.error.nextStep, /login --start/)
    await cli(['talks', 'search', 'a'])
    assert.equal(requests.at(-1).authorization, undefined)
    await mkdir(join(config, 'giftsofprometheus'), { recursive: true })
    await writeFile(join(config, 'giftsofprometheus', 'credentials.json'), JSON.stringify({ base, token: 'secret' }), { mode: 0o600 })
    const result = await cli(['ask', 'a', '--q', 'b', '--q', 'c', '--limit', '5', '--per-talk', '1'])
    assert.equal(result.code, 0)
    // The hint of an empty search is also in the JSON, for an agent that drops stderr
    assert.deepEqual(Object.keys(result.data), ['next', 'recId', 'items'])
    assert.deepEqual(result.data.items, [])
    assert.match(result.data.next[0], /^no transcript passage matches/)
    assert.deepEqual(requests.at(-1), {
      path: '/api/knowledge/passages?q=a&q=b&q=c&limit=5&perTalk=1',
      method: 'GET',
      authorization: 'Bearer secret',
      agent: `giftsofprometheus/${version}`,
    })
    await cli(['talks', 'search', 'a'])
    assert.equal(requests.at(-1).authorization, 'Bearer secret')
    const count = requests.length

    for (const args of [
      ['ask', 'a', '--q', 'b', '--q', 'c', '--q', 'd'],
      ['ask', 'a', '--limit', 'x'],
      ['ask', 'a', '--per-talk', 'x'],
    ])
      assert.equal((await cli(args)).code, 2)
    assert.equal(requests.length, count)
  } finally {
    server.close()
    await rm(config, { recursive: true, force: true })
  }
})
