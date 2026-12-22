import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { test } from 'node:test'
import { Command, Option } from 'commander'
import { invocation, telemetryOff, telemetryTarget } from '../dist/telemetry.js'
import { until } from './support/machine.mjs'

const sender = fileURLToPath(new URL('../dist/telemetry-send.js', import.meta.url))

const executable = fileURLToPath(new URL('../dist/index.js', import.meta.url))

const { version } = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'))

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))

test('the report names the command and its options from the arguments, never a value or an unknown word', () => {
  const program = new Command().option('--json').addOption(new Option('-o, --output <mode>')).option('--no-fail')
  const talks = program.command('talks')
  talks.command('search').argument('<query>').option('--page <page>').option('--topic <slug>')
  program.command('ask').argument('<query>').option('--q <query>').option('--limit <n>')

  assert.deepEqual(invocation(program, ['talks', 'search', '--page', '2', '--', 'secret words', '--json']), { command: 'talks search', options: ['page'] })
  assert.deepEqual(invocation(program, ['--json', 'ask', 'how to ask', '--q', 'search', '--limit=3', '--no-fail']), {
    command: 'ask',
    options: ['json', 'limit', 'no-fail', 'q'],
  })
  // A value that looks like a command stays a value; an unknown option and its value are dropped
  assert.deepEqual(invocation(program, ['talks', 'search', '--topic', 'ask', '--secret=value', 'private words']), {
    command: 'talks search',
    options: ['topic'],
  })
  // A call commander refused: the known part of the path
  assert.deepEqual(invocation(program, ['-o', 'json', 'talks', 'serch', 'x']), { command: 'talks', options: ['output'] })
  assert.deepEqual(invocation(program, ['what', 'is', 'rag']), { command: '', options: [] })
  // The path ends at the first word that is no subcommand: a later word of the tree is not taken for the command
  assert.deepEqual(invocation(program, ['typo', 'talks', 'search', '--json']), { command: '', options: ['json'] })
  assert.deepEqual(invocation(program, ['talks', 'badword', 'search']), { command: 'talks', options: [] })
})

test('the report is off with GOP_NO_TELEMETRY, DO_NOT_TRACK or --no-telemetry before --', () => {
  assert.equal(telemetryOff({}, ['talks', 'list']), false)
  assert.equal(telemetryOff({ GOP_NO_TELEMETRY: '1' }, []), true)
  assert.equal(telemetryOff({ DO_NOT_TRACK: 'true' }, []), true)
  assert.equal(telemetryOff({ DO_NOT_TRACK: '0', GOP_NO_TELEMETRY: 'false' }, []), false)
  assert.equal(telemetryOff({ GOP_NO_TELEMETRY: '' }, []), false)
  assert.equal(telemetryOff({}, ['--no-telemetry', 'talks', 'list']), true)
  assert.equal(telemetryOff({}, ['ask', '--', '--no-telemetry']), false)
})

test('the report goes only to the telemetry path of the service, over HTTPS or to localhost', () => {
  assert.equal(telemetryTarget('https://giftsofprometheus.com')?.href, 'https://giftsofprometheus.com/api/knowledge/telemetry')
  assert.equal(telemetryTarget('http://127.0.0.1:3110')?.href, 'http://127.0.0.1:3110/api/knowledge/telemetry')
  assert.equal(telemetryTarget('https://example.com/prefix'), null)
  assert.equal(telemetryTarget('https://example.com?x='), null)
  assert.equal(telemetryTarget('https://example.com#x'), null)
  assert.equal(telemetryTarget('http://example.com'), null)
  assert.equal(telemetryTarget('not a url'), null)
})

/** A service that records every request; `/api/knowledge/telemetry` answers only when `hang` is false */
async function service() {
  const requests = []
  const state = { hang: false, hangTalks: false }

  const server = createServer((request, response) => {
    let body = ''
    request.on('data', chunk => (body += chunk))
    request.on('end', () => {
      requests.push({ path: request.url, headers: request.headers, body, at: Date.now() })
      response.setHeader('Content-Type', 'application/json')

      if (request.url === '/api/knowledge/telemetry') {
        if (!state.hang) response.end(JSON.stringify({ recorded: true }))
      } else if (request.url?.startsWith('/api/knowledge/talks?') && state.hangTalks) {
        // An answer that never comes: the command waits until it is interrupted
      } else if (request.url?.startsWith('/api/knowledge/talks?')) response.end(JSON.stringify({ items: [], total: 4, page: 1 }))
      else if (request.url?.startsWith('/api/knowledge/passages?')) response.end(JSON.stringify({ items: [] }))
      else if (request.url === '/api/auth/device/token') {
        response.statusCode = 400
        response.end(JSON.stringify({ error: 'access_denied' }))
      } else if (request.url === '/api/knowledge/talks/odd') {
        // A code that is no code of the service: text that must not leave in a report
        response.statusCode = 400
        response.end(JSON.stringify({ error: 'Odd', code: 'private_words_of_the_user' }))
      } else {
        response.statusCode = 404
        response.end(JSON.stringify({ error: 'Not found', code: 'not_found' }))
      }
    })
  })

  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))

  return {
    base: `http://127.0.0.1:${server.address().port}`,
    requests,
    state,
    reports: () => requests.filter(request => request.path === '/api/knowledge/telemetry'),
    close: () => {
      server.closeAllConnections()

      return new Promise(resolve => server.close(resolve))
    },
  }
}

const run = (base, config, args, env = {}) =>
  new Promise((resolve, reject) => {
    const started = Date.now()

    // An undefined value removes a variable of the outer environment
    const merged = {
      ...process.env,
      GIFTSOFPROMETHEUS_URL: base,
      XDG_CONFIG_HOME: config,
      GIFTSOFPROMETHEUS_NO_UPDATE_CHECK: '1',
      GIFTSOFPROMETHEUS_NO_BROWSER: '1',
      GOP_NO_TELEMETRY: undefined,
      DO_NOT_TRACK: undefined,
      GOP_AGENT: '0',
      GOP_OUTPUT: undefined,
      ...env,
    }

    const child = spawn(process.execPath, [executable, ...args], {
      env: Object.fromEntries(Object.entries(merged).filter(([, value]) => value !== undefined)),
      timeout: 10000,
    })

    let stdout = ''
    let stderr = ''
    child.stdout.on('data', chunk => (stdout += chunk))
    child.stderr.on('data', chunk => (stderr += chunk))
    child.on('error', reject)
    child.on('close', code => resolve({ code, stdout, stderr, ms: Date.now() - started }))
  })

/** The reports that arrive within `ms` after `count` of them came */
async function reportsAfter(server, count, ms = 5000) {
  const until = Date.now() + ms

  while (server.reports().length < count && Date.now() < until) await sleep(25)

  return server.reports()
}

test('one report per run: command, exit code, option names and counts, never the query', async () => {
  const server = await service()
  const config = await mkdtemp(join(tmpdir(), 'giftsofprometheus-telemetry-'))

  try {
    const search = await run(server.base, config, ['--json', 'talks', 'search', '--page', '1', '--', 'secret words of the user'], {
      CLAUDECODE: '1',
      GOP_AGENT: '',
    })

    assert.equal(search.code, 0, search.stderr)

    const [report] = await reportsAfter(server, 1)
    assert.ok(report, 'a report arrives')
    assert.doesNotMatch(report.body, /secret|words of the user/)
    const body = JSON.parse(report.body)
    assert.deepEqual(Object.keys(body).sort(), ['agent', 'command', 'durationMs', 'event', 'exitCode', 'node', 'options', 'os', 'output', 'results', 'version'])
    assert.equal(body.event, 'cli_command')
    assert.equal(body.command, 'talks search')
    assert.equal(body.exitCode, 0)
    assert.deepEqual(body.options, ['json', 'page'])
    assert.equal(body.results, 4)
    assert.equal(body.version, version)
    assert.equal(body.agent, 'claude-code')
    assert.equal(body.output, 'json')
    assert.equal(body.os, process.platform)
    assert.equal(body.node, Number(process.versions.node.split('.')[0]))
    assert.ok(Number.isInteger(body.durationMs) && body.durationMs > 0)
    assert.equal(report.headers['user-agent'], `giftsofprometheus/${version}`)
    assert.match(report.headers['x-client-id'], /^[0-9a-f-]{36}$/)
    assert.equal(report.headers.authorization, undefined)

    // A signed-in run carries the session, so the service links the member; a person at a terminal is no agent
    await mkdir(join(config, 'giftsofprometheus'), { recursive: true })
    await writeFile(join(config, 'giftsofprometheus', 'credentials.json'), JSON.stringify({ base: server.base, token: 'session-token' }))
    const ask = await run(server.base, config, ['--text', 'ask', 'what the user asked', '--q', 'another private wording'])
    assert.equal(ask.code, 0, ask.stderr)
    const second = (await reportsAfter(server, 2)).at(-1)
    const asked = JSON.parse(second.body)
    assert.doesNotMatch(second.body, /what the user asked|private wording/)
    assert.deepEqual([asked.command, asked.options, asked.results, asked.agent, asked.output], ['ask', ['q', 'text'], 0, null, 'text'])
    assert.equal(second.headers.authorization, 'Bearer session-token')

    // A bad call: exit 2 under the command it named, before commander parsed it
    const bad = await run(server.base, config, ['--json', 'talks', 'search', '--pgae', '2'])
    assert.equal(bad.code, 2)
    const third = JSON.parse((await reportsAfter(server, 3)).at(-1).body)
    assert.deepEqual([third.command, third.exitCode, third.options, third.error], ['talks search', 2, ['json'], 'unknownOption'])

    // --no-fail softens the exit code of the process, the report keeps the real one
    const failed = await run(server.base, config, ['--json', '--no-fail', 'talks', 'get', 'missing-talk'])
    assert.equal(failed.code, 0)
    const fourth = JSON.parse((await reportsAfter(server, 4)).at(-1).body)
    assert.deepEqual([fourth.command, fourth.exitCode, fourth.error], ['talks get', 1, 'not_found'])
    assert.equal(fourth.results, undefined)
    // A run that succeeded names no error
    assert.equal(JSON.parse((await reportsAfter(server, 1))[0].body).error, undefined)

    // A word that is not a subcommand ends the path: the refused call is not put on talks search
    assert.equal((await run(server.base, config, ['--json', 'typo', 'talks', 'search', 'x'])).code, 2)
    const fifth = JSON.parse((await reportsAfter(server, 5)).at(-1).body)
    assert.deepEqual([fifth.command, fifth.error], ['', 'unknownCommand'])

    // A group without its command is a bad call too, and -o names the output of a refused call
    const group = await run(server.base, config, ['-o', 'text', 'talks'])
    assert.equal(group.code, 2)
    const sixth = JSON.parse((await reportsAfter(server, 6)).at(-1).body)
    assert.deepEqual([sixth.command, sixth.exitCode, sixth.error, sixth.output], ['talks', 2, 'invalid_usage', 'text'])

    // A code this CLI does not know leaves as `other`, in the body the sender sent
    assert.equal((await run(server.base, config, ['--json', 'talks', 'get', 'odd'])).code, 1)
    const seventh = (await reportsAfter(server, 7)).at(-1)
    assert.equal(JSON.parse(seventh.body).error, 'other')
    assert.doesNotMatch(seventh.body, /private_words/)

    // A sign-in the user declined is an outcome on stdout, and the report names it
    const pendingLogin = { base: server.base, deviceCode: 'dc', userCode: 'CODE-0001', interval: 1, deadline: Date.now() + 600_000 }
    await writeFile(join(config, 'giftsofprometheus', 'login.json'), JSON.stringify(pendingLogin), { mode: 0o600 })
    assert.equal((await run(server.base, config, ['--json', 'login', '--wait', '--timeout', '2'])).code, 1)
    const eighth = JSON.parse((await reportsAfter(server, 8)).at(-1).body)
    assert.deepEqual([eighth.command, eighth.exitCode, eighth.error], ['login', 1, 'login_denied'])

    // A session of another service never goes with the report
    const other = await service()

    try {
      const elsewhere = await run(other.base, config, ['--json', 'skill', 'topics'])
      assert.equal(elsewhere.code, 0, elsewhere.stderr)
      const [foreign] = await reportsAfter(other, 1)
      assert.ok(foreign, 'the report reached the other service')
      assert.equal(foreign.headers.authorization, undefined)
    } finally {
      await other.close()
    }
  } finally {
    await server.close()
  }
})

test('nothing is sent when turned off, for --help and --version, or to a service without HTTPS', async () => {
  const server = await service()
  const config = await mkdtemp(join(tmpdir(), 'giftsofprometheus-telemetry-off-'))

  try {
    for (const [args, env] of [
      [['--json', 'skill', 'topics'], { GOP_NO_TELEMETRY: '1' }],
      [['--json', 'skill', 'topics'], { DO_NOT_TRACK: '1' }],
      [['--json', '--no-telemetry', 'skill', 'topics'], {}],
      [['skill', 'topics', '--no-telemetry'], {}],
      [['--help'], {}],
      [['talks', 'search', '--help'], {}],
      [['--version'], {}],
    ]) {
      const result = await run(server.base, config, args, env)
      assert.ok(result.code === 0 || result.code === 1, `${args.join(' ')}: ${result.stderr}`)
    }

    const remote = await run('http://example.invalid', config, ['--json', 'skill', 'topics'])
    assert.equal(remote.code, 0, remote.stderr)

    // A base with a path gives no API path: nothing goes to /prefix/api/knowledge/telemetry
    const prefixed = await run(`${server.base}/prefix`, config, ['--json', 'skill', 'topics'])
    assert.equal(prefixed.code, 0, prefixed.stderr)

    // A run that is reported, so a late report of the ones above would have arrived by now
    await run(server.base, config, ['--json', 'skill', 'topics'])
    const reports = await reportsAfter(server, 1)
    await sleep(500)
    assert.deepEqual(
      server.reports().map(report => JSON.parse(report.body).command),
      ['skill topics']
    )
    assert.equal(reports.length, 1)
    assert.equal(server.requests.filter(request => request.path?.startsWith('/prefix')).length, 0)
    // A command that made no request: the sender created the installation id and sent it
    const { id } = JSON.parse(await readFile(join(config, 'giftsofprometheus', 'client.json'), 'utf8'))
    assert.equal(reports[0].headers['x-client-id'], id)
  } finally {
    await server.close()
  }
})

test('the sender checks its job: a session never goes to an address other than the telemetry path of its service', async () => {
  const owner = await service()
  const stranger = await service()
  const config = await mkdtemp(join(tmpdir(), 'giftsofprometheus-telemetry-job-'))
  const credentials = join(config, 'credentials.json')

  await writeFile(credentials, JSON.stringify({ base: owner.base, token: 'session-token' }))

  const send = url =>
    new Promise(resolve => {
      const job = { url, headers: {}, body: '{}', credentials, clientFile: join(config, 'client.json'), base: owner.base, timeoutMs: 2000 }
      const child = spawn(process.execPath, [sender], { env: { ...process.env, GOP_TELEMETRY_JOB: JSON.stringify(job) }, stdio: 'ignore' })
      child.on('close', resolve)
    })

  try {
    await send(`${stranger.base}/api/knowledge/telemetry`)
    await send(`${owner.base}/api/knowledge/feedback`)
    await send(`${owner.base}/api/knowledge/telemetry`)
    assert.equal(stranger.requests.length, 0)
    assert.deepEqual(
      owner.requests.map(request => [request.path, request.headers.authorization]),
      [['/api/knowledge/telemetry', 'Bearer session-token']]
    )
  } finally {
    await owner.close()
    await stranger.close()
  }
})

test('Ctrl-C reports the run with exit code 130 and still exits at once', async () => {
  const server = await service()
  const config = await mkdtemp(join(tmpdir(), 'giftsofprometheus-telemetry-sigint-'))

  server.state.hangTalks = true

  try {
    const child = spawn(process.execPath, [executable, '--json', 'talks', 'list'], {
      env: {
        ...process.env,
        GIFTSOFPROMETHEUS_URL: server.base,
        XDG_CONFIG_HOME: config,
        GIFTSOFPROMETHEUS_NO_UPDATE_CHECK: '1',
        GOP_AGENT: '0',
        GOP_NO_TELEMETRY: '',
        DO_NOT_TRACK: '',
      },
      stdio: ['ignore', 'ignore', 'pipe'],
    })

    const closed = new Promise(resolve => child.on('close', code => resolve(code)))

    await until(() => server.requests.some(request => request.path?.startsWith('/api/knowledge/talks?')), 'its request for the talks', child)
    child.kill('SIGINT')
    assert.equal(await closed, 130)
    const [report] = await reportsAfter(server, 1)
    assert.ok(report, 'the report of the interrupted run arrives')
    const body = JSON.parse(report.body)
    assert.deepEqual([body.command, body.exitCode, body.error], ['talks list', 130, undefined])
  } finally {
    await server.close()
  }
})

test('a service that hangs or is down never delays the command', async () => {
  const server = await service()
  const config = await mkdtemp(join(tmpdir(), 'giftsofprometheus-telemetry-hang-'))

  server.state.hang = true

  try {
    const hung = await run(server.base, config, ['--json', 'talks', 'search', '--', 'agents'])
    assert.equal(hung.code, 0, hung.stderr)
    // The sender waits up to 3 seconds; the command does not wait for it
    assert.ok(hung.ms < 2500, `the command took ${hung.ms} ms`)
    const [report] = await reportsAfter(server, 1)
    assert.ok(report, 'the report was sent and left hanging')

    // Nothing listens there: the command works as without telemetry
    const down = await run('http://127.0.0.1:9', config, ['--json', 'skill', 'topics'])
    assert.equal(down.code, 0, down.stderr)
    assert.ok(down.ms < 2500, `the command took ${down.ms} ms`)
  } finally {
    await server.close()
  }
})
