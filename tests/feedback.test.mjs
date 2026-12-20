import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { test } from 'node:test'

const executable = fileURLToPath(new URL('../dist/index.js', import.meta.url))

test('feedback reaches the project, with the session when signed in, and a JSON error of the CLI names it', async () => {
  const requests = []
  let gateway = false
  // A service from before feedback
  let missing = false

  const server = createServer((request, response) => {
    let body = ''
    request.on('data', chunk => (body += chunk))
    request.on('end', () => {
      requests.push({
        path: request.url,
        method: request.method,
        authorization: request.headers.authorization,
        client: request.headers['x-client-id'],
        tail: request.headers['x-skill-tail'],
        body: body ? JSON.parse(body) : undefined,
      })
      response.setHeader('Content-Type', 'application/json')

      if (gateway) {
        response.statusCode = 502
        response.end('')
      } else if (request.url.includes('broken')) {
        // A failure the service does not explain: no code
        response.statusCode = 500
        response.end('{}')
      } else if (request.url === '/api/knowledge/feedback' && !missing) response.end(JSON.stringify({ id: requests.length }))
      else if (request.url === '/api/knowledge/feedback') {
        response.statusCode = 404
        response.end(JSON.stringify({ error: 'Not found', code: 'not_found' }))
      } else {
        response.statusCode = 404
        response.end(JSON.stringify({ error: 'Talk not found', code: 'talk_not_found' }))
      }
    })
  })

  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  const base = `http://127.0.0.1:${server.address().port}`
  const config = await mkdtemp(join(tmpdir(), 'giftsofprometheus-feedback-'))

  const cli = (args, { input, env = {} } = {}) =>
    new Promise((resolve, reject) => {
      const child = spawn(process.execPath, [executable, '--json', ...args], {
        env: {
          ...process.env,
          GIFTSOFPROMETHEUS_URL: base,
          XDG_CONFIG_HOME: config,
          GIFTSOFPROMETHEUS_NO_UPDATE_CHECK: '1',
          GOP_NO_TELEMETRY: '1',
          GIFTSOFPROMETHEUS_NO_BROWSER: '1',
          CLAUDECODE: '1',
          ...env,
        },
        timeout: 10000,
      })

      let stdout = ''
      let stderr = ''
      child.stdout.on('data', chunk => (stdout += chunk))
      child.stderr.on('data', chunk => (stderr += chunk))
      child.on('error', reject)
      child.on('close', code => resolve({ code, stdout, stderr }))
      child.stdin.end(input ?? '')
    })

  try {
    const { version } = JSON.parse((await cli(['commands'])).stdout)

    // A guest: no session is needed, and none is sent; the installation id goes as with every request
    const guest = await cli(['feedback', '--command', 'talks search', '--', 'An empty result said nothing'])
    assert.equal(guest.code, 0, guest.stderr)
    assert.deepEqual(JSON.parse(guest.stdout), { id: 1 })
    assert.equal(requests.at(-1).authorization, undefined)
    assert.match(requests.at(-1).client, /^[0-9a-f-]{36}$/)
    assert.deepEqual(
      [requests.at(-1).path, requests.at(-1).method, requests.at(-1).body],
      ['/api/knowledge/feedback', 'POST', { text: 'An empty result said nothing', command: 'talks search', version, agent: 'claude-code' }]
    )

    // stdin through -; signed in, the feedback goes with the session, so the editor sees whose it is
    await mkdir(join(config, 'giftsofprometheus'), { recursive: true, mode: 0o700 })
    await writeFile(join(config, 'giftsofprometheus', 'credentials.json'), JSON.stringify({ base, token: 'secret' }), { mode: 0o600 })
    const piped = await cli(['feedback', '-'], { input: 'The --page option of share list is missing\n', env: { CLAUDECODE: '', GOP_AGENT: '0' } })
    assert.equal(piped.code, 0, piped.stderr)
    assert.deepEqual(requests.at(-1).body, { text: 'The --page option of share list is missing', version })
    assert.equal(requests.at(-1).authorization, 'Bearer secret')

    const before = requests.length

    for (const args of [
      ['feedback', 'ab'],
      ['feedback', '-'],
      ['feedback', '--command', 'talks get', '--', '<what went wrong and what you expected>'],
    ]) {
      const refused = await cli(args)
      assert.equal(refused.code, 2, args.join(' '))
      assert.match(JSON.parse(refused.stderr).error.message, /Use: feedback|Replace <what went wrong|Nothing came on stdin/)
      assert.equal(JSON.parse(refused.stderr).error.feedback, undefined, 'feedback does not point to itself')
    }

    assert.equal(requests.length, before, 'nothing is sent before the text is checked')

    // Never repeated after a gateway error: the project would get it twice
    gateway = true
    assert.equal((await cli(['feedback', '--', 'Lost answer'])).code, 1)
    assert.equal(requests.length, before + 1)

    // A network failure is not the CLI's fault: no feedback command
    const network = JSON.parse((await cli(['talks', 'get', 'missing'])).stderr).error
    assert.match(network.message, /temporarily unavailable/)
    assert.equal(network.feedback, undefined)
    gateway = false

    // A service from before feedback answers 404: the agent is told not to repeat it
    missing = true
    const old = await cli(['feedback', '--', 'Something odd'])
    assert.equal(old.code, 1)
    const unavailable = JSON.parse(old.stderr).error
    assert.equal(unavailable.code, 'feedback_unavailable')
    assert.match(unavailable.nextStep, /Do not send it again/)
    assert.equal(unavailable.feedback, undefined)
    missing = false

    // A failure without an explanation of the service (5xx without a code) carries the ready command with the command that failed
    const failed = JSON.parse((await cli(['talks', 'get', 'broken'])).stderr).error
    assert.equal(failed.feedback, "giftsofprometheus feedback --command 'talks get' -- '<what went wrong and what you expected>'")

    // An answer the service explains with a code is not a failure of the CLI
    const explained = JSON.parse((await cli(['talks', 'get', 'missing'])).stderr).error
    assert.deepEqual([explained.code, explained.feedback], ['talk_not_found', undefined])

    // A wrong --file is a bad call (exit 2), never a failure of the CLI
    const noFile = await cli(['share', 'create', '--title', 't', '--question', 'q', '--file', join(config, 'nope.md'), '--dry-run'])
    assert.equal(noFile.code, 2)
    assert.deepEqual([JSON.parse(noFile.stderr).error.code, JSON.parse(noFile.stderr).error.feedback], ['invalid_usage', undefined])

    // A bad call (exit 2) is fixed by the agent itself, and a person is not a failure (exit 3): no feedback there
    const unknown = JSON.parse((await cli(['tlks'])).stderr).error
    assert.equal(unknown.message, "unknown command 'tlks' (Did you mean talks?)")
    assert.equal(unknown.feedback, undefined)
  } finally {
    server.close()
  }
})
