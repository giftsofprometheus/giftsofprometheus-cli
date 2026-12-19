import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdtemp } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { test } from 'node:test'
import { detectAgent, resolveOutput } from '../dist/output.js'

const executable = fileURLToPath(new URL('../dist/index.js', import.meta.url))

// The tests themselves may run under an agent; each case sets the variables it needs on a clean environment
const AGENT_VARIABLES = [
  'CLAUDECODE',
  'CLAUDE_CODE',
  'CODEX_SANDBOX',
  'CODEX_CI',
  'CODEX_THREAD_ID',
  'CURSOR_AGENT',
  'GEMINI_CLI',
  'CLINE_ACTIVE',
  'OPENCODE',
  'OPENCODE_CLIENT',
  'AUGMENT_AGENT',
  'ANTIGRAVITY_AGENT',
  'COPILOT_MODEL',
  'GROK_AGENT',
  'AI_AGENT',
  'GOP_AGENT',
  'GOP_OUTPUT',
]

const clean = Object.fromEntries(Object.entries(process.env).filter(([name]) => !AGENT_VARIABLES.includes(name)))

test('the output mode: flag, then GOP_OUTPUT, then an agent or a pipe gives JSON, else text', () => {
  assert.deepEqual(resolveOutput(undefined, {}, true), { mode: 'text', reason: 'terminal', agent: null, detail: 'a person in a terminal' })
  assert.equal(resolveOutput(undefined, {}, false).reason, 'pipe')
  assert.equal(resolveOutput(undefined, {}, false).mode, 'json')
  assert.deepEqual(resolveOutput(undefined, { CLAUDECODE: '1' }, true), { mode: 'json', reason: 'agent', agent: 'claude-code', detail: 'CLAUDECODE is set' })
  assert.equal(resolveOutput(undefined, { CODEX_THREAD_ID: 'abc' }, true).agent, 'codex')
  assert.equal(resolveOutput(undefined, { AI_AGENT: 'something' }, true).mode, 'json')
  // Cursor sets CURSOR_TRACE_ID in the terminal of a person too
  assert.equal(resolveOutput(undefined, { CURSOR_TRACE_ID: 'x' }, true).mode, 'text')
  assert.equal(resolveOutput(undefined, { CLAUDECODE: '0' }, true).mode, 'text')
  // GOP_AGENT=0 turns the detection off, GOP_AGENT=1 turns it on
  assert.equal(resolveOutput(undefined, { CLAUDECODE: '1', GOP_AGENT: '0' }, true).mode, 'text')
  assert.deepEqual(resolveOutput(undefined, { GOP_AGENT: '1' }, true), { mode: 'json', reason: 'agent', agent: 'unknown', detail: 'GOP_AGENT is set' })
  assert.equal(resolveOutput(undefined, { GOP_AGENT: '0' }, false).mode, 'json', 'a pipe still gets JSON')
  // GOP_OUTPUT beats the detection, a flag beats GOP_OUTPUT
  assert.equal(resolveOutput(undefined, { CLAUDECODE: '1', GOP_OUTPUT: 'text' }, false).mode, 'text')
  assert.equal(resolveOutput(undefined, { GOP_OUTPUT: 'json' }, true).reason, 'env')
  assert.equal(resolveOutput('text', { CLAUDECODE: '1', GOP_OUTPUT: 'json' }, false).mode, 'text')
  assert.equal(resolveOutput('json', {}, true).reason, 'flag')
  assert.deepEqual(detectAgent({ CLAUDECODE: '1', GOP_AGENT: '0' }), { agent: false, source: 'GOP_AGENT' })
})

async function serve() {
  const server = createServer((request, response) => {
    response.setHeader('Content-Type', 'application/json')
    response.end(JSON.stringify({ items: [], page: 1, totalPages: 1 }))
  })

  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))

  return { base: `http://127.0.0.1:${server.address().port}`, close: () => new Promise(resolve => server.close(resolve)) }
}

async function cli(base, args, env = {}) {
  const config = await mkdtemp(join(tmpdir(), 'giftsofprometheus-output-'))

  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [executable, ...args], {
      env: {
        ...clean,
        GIFTSOFPROMETHEUS_URL: base,
        XDG_CONFIG_HOME: config,
        GIFTSOFPROMETHEUS_NO_UPDATE_CHECK: '1',
        GIFTSOFPROMETHEUS_NO_BROWSER: '1',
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
  })
}

test('a pipe and an agent get JSON without --json; --text and -o text give text; doctor names the reason', async () => {
  const server = await serve()

  try {
    const piped = await cli(server.base, ['talks', 'list'])
    assert.equal(piped.code, 0)
    assert.deepEqual(JSON.parse(piped.stdout), { items: [], page: 1, totalPages: 1 })

    for (const flag of [['--text'], ['-o', 'text'], ['--output', 'text']])
      assert.equal((await cli(server.base, [...flag, 'talks', 'list'], { CLAUDECODE: '1' })).stdout, 'No talks on this page.\n')

    assert.equal((await cli(server.base, ['talks', 'list'], { GOP_OUTPUT: 'text' })).stdout, 'No talks on this page.\n')
    assert.deepEqual(JSON.parse((await cli(server.base, ['--json', 'talks', 'list'], { GOP_OUTPUT: 'text' })).stdout).items, [])

    const doctor = JSON.parse((await cli(server.base, ['doctor'], { CODEX_SANDBOX: 'seatbelt' })).stdout)
    assert.deepEqual(doctor.output, { mode: 'json', reason: 'agent', agent: 'codex', detail: 'CODEX_SANDBOX is set' })
    assert.equal(JSON.parse((await cli(server.base, ['doctor'])).stdout).output.reason, 'pipe')
    assert.match((await cli(server.base, ['doctor'], { GOP_OUTPUT: 'text' })).stdout, /^ {4}Output {2}text \(GOP_OUTPUT=text\)$/m)

    const both = await cli(server.base, ['--json', '--text', 'talks', 'list'])
    assert.notEqual(both.code, 0)
    assert.match(both.stdout + both.stderr, /Choose one output mode/)

    const wrong = await cli(server.base, ['talks', 'list'], { GOP_OUTPUT: 'xml' })
    assert.notEqual(wrong.code, 0)
    assert.match(wrong.stdout + wrong.stderr, /GOP_OUTPUT.*Allowed choices are text, json/)
  } finally {
    await server.close()
  }
})
