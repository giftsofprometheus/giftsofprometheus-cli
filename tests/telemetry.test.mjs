import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { test } from 'node:test'
import { Command, Option } from 'commander'
import { invocation, telemetryOff } from '../dist/telemetry.js'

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

/** A service that records every request; `/api/knowledge/telemetry` answers only when `hang` is false */
async function service() {
  const requests = []
  const state = { hang: false }

  const server = createServer((request, response) => {
    let body = ''
    request.on('data', chunk => (body += chunk))
    request.on('end', () => {
      requests.push({ path: request.url, headers: request.headers, body, at: Date.now() })
      response.setHeader('Content-Type', 'application/json')

      if (request.url === '/api/knowledge/telemetry') {
        if (!state.hang) response.end(JSON.stringify({ recorded: true }))
      } else if (request.url?.startsWith('/api/knowledge/talks?')) response.end(JSON.stringify({ items: [], total: 4, page: 1 }))
      else if (request.url?.startsWith('/api/knowledge/passages?')) response.end(JSON.stringify({ items: [] }))
      else {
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
    assert.deepEqual([third.command, third.exitCode, third.options], ['talks search', 2, ['json']])

    // --no-fail softens the exit code of the process, the report keeps the real one
    const failed = await run(server.base, config, ['--json', '--no-fail', 'talks', 'get', 'missing-talk'])
    assert.equal(failed.code, 0)
    const fourth = JSON.parse((await reportsAfter(server, 4)).at(-1).body)
    assert.deepEqual([fourth.command, fourth.exitCode], ['talks get', 1])
    assert.equal(fourth.results, undefined)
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
      [['talks'], {}],
    ]) {
      const result = await run(server.base, config, args, env)
      assert.ok(result.code === 0 || result.code === 1, `${args.join(' ')}: ${result.stderr}`)
    }

    const remote = await run('http://example.invalid', config, ['--json', 'skill', 'topics'])
    assert.equal(remote.code, 0, remote.stderr)

    // A run that is reported, so a late report of the ones above would have arrived by now
    await run(server.base, config, ['--json', 'skill', 'topics'])
    const reports = await reportsAfter(server, 1)
    await sleep(500)
    assert.deepEqual(
      server.reports().map(report => JSON.parse(report.body).command),
      ['skill topics']
    )
    assert.equal(reports.length, 1)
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
