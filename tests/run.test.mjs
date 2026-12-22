// How a run ends: its exit code, what the usage report says of its result, which errors ask for feedback, and when the
// daily notice of an update follows
import assert from 'node:assert/strict'
import { copyFile, mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { test } from 'node:test'
import { Command } from 'commander'
import { cliFailure, createRun } from '../dist/run.js'
import { ApiError, DeadlineReached, TransportError, UsageError } from '../dist/transport.js'
import { machine } from './support/machine.mjs'

const old = fileURLToPath(new URL('./fixtures/skill-0.1.3.md', import.meta.url))

/** A call of each search command and the number of results its answer holds */
const SEARCHES = {
  ask: { args: ['ask', 'private words'], results: 2 },
  'talks search': { args: ['talks', 'search', 'private words'], results: 41 },
  'skill search': { args: ['skill', 'search', 'transcript'], results: undefined },
}

test('every search command reports how many results it found, and nothing of the query', async () => {
  const pc = await machine(({ route }) => ({ body: route.includes('/passages') ? { items: [{}, {}] } : { items: [{}], page: 1, totalPages: 3, total: 41 } }))

  try {
    const { commands } = JSON.parse((await pc.cli(['--json', 'commands'])).stdout)
    // A command that searches takes a query, or is named so
    const searching = commands.filter(command => /search$/.test(command.name) || command.arguments.some(argument => argument.name === 'query'))

    assert.deepEqual(searching.map(command => command.name).sort(), Object.keys(SEARCHES).sort(), 'a new search command gets a case here')

    for (const { args, results } of Object.values(SEARCHES)) {
      pc.reports.length = 0
      const { code, stdout, stderr } = await pc.cli(['--json', ...args], { GOP_NO_TELEMETRY: '' })
      const report = await pc.report()

      assert.equal(code, 0, stderr)
      assert.equal(report.results, results ?? JSON.parse(stdout).topics.length, args.join(' '))
      assert.ok(report.results > 0)
      assert.doesNotMatch(JSON.stringify(report), /private|transcript/)
    }

    // A command that does not search reports no number, whatever its answer holds
    pc.reports.length = 0
    await pc.cli(['--json', 'talks', 'list'], { GOP_NO_TELEMETRY: '' })
    assert.equal('results' in (await pc.report()), false)
  } finally {
    await pc.close()
  }
})

test('the notice of an update comes last on stderr, once a day, and only after a run that is done', async () => {
  const pc = await machine(({ route }) =>
    route.endsWith('/device/code')
      ? { body: { user_code: 'CODE-0001', device_code: 'device-1', interval: 1, expires_in: 900 } }
      : route.endsWith('/feed')
        ? { status: 401, body: { error: 'Sign in' } }
        : { body: { id: 1, slug: 'one', title: 'One' } }
  )

  const cli = args => pc.cli(['--json', ...args], { GIFTSOFPROMETHEUS_NO_UPDATE_CHECK: '' })

  try {
    const skill = join(pc.home, '.claude', 'skills', 'giftsofprometheus')
    await mkdir(skill, { recursive: true })
    await copyFile(old, join(skill, 'SKILL.md'))

    // An error, a person needed, a bad call and the commands that tell it themselves
    for (const [args, code] of [
      [['feed'], 3],
      [['login', '--start'], 3],
      [['talks', 'list', '--page', 'x'], 2],
      [['skill', 'topics'], 0],
      [['--help'], 0],
    ]) {
      const result = await cli(args)

      assert.equal(result.code, code, args.join(' '))
      assert.doesNotMatch(result.stderr, /Update:/, args.join(' '))
      assert.equal((await pc.files())?.includes('update.json') ?? false, false, args.join(' '))
    }

    const first = await cli(['talks', 'get', 'one'])
    const lines = first.stderr.trimEnd().split('\n')

    assert.match(lines[0], /^Next: /)
    assert.equal(lines[1], 'Update: the agent skill in ~/.claude/skills/giftsofprometheus is older than this CLI. Run: giftsofprometheus skill update')
    assert.equal(lines.length, 2)
    assert.doesNotMatch(first.stdout, /Update/)
    assert.doesNotMatch((await cli(['talks', 'get', 'one'])).stderr, /Update:/)
  } finally {
    await pc.close()
  }
})

/** Runs one command of a program of its own, without a process around it, and gives what a run ends with */
async function ended(command, flags = []) {
  const program = new Command().exitOverride().option('--json').option('--no-fail').option('--raw')
  const { state, run } = createRun(program, { signIn: async () => assert.fail('no terminal here'), updateNotice: async () => {} })
  const errors = []
  const { error, log } = console
  const { exitCode } = process

  program.command('work').action(run(command))
  console.error = line => errors.push(JSON.parse(line).error)
  console.log = () => {}

  try {
    await program.parseAsync(['--json', ...flags, 'work'], { from: 'user' })

    return { state, code: process.exitCode, error: errors[0] }
  } finally {
    Object.assign(console, { error, log })
    process.exitCode = exitCode
  }
}

const fails = error => () => Promise.reject(error)

test('an error asks for feedback only when the CLI or the service failed without an explanation', async () => {
  const cases = [
    [new TypeError('x is undefined'), true],
    [new ApiError('HTTP 500', 500), true],
    [new ApiError('Broken', 500, 'internal'), false],
    [new ApiError('No talk', 404), false],
    [new ApiError('No talk', 404, 'talk_not_found'), false],
    [new ApiError('Cannot read the file'), false],
    [new TransportError('Unreachable'), false],
    [new TransportError('Bad gateway', 502), false],
    [new DeadlineReached(), false],
    [new UsageError('Wrong value'), false],
  ]

  for (const [error, reportable] of cases) {
    assert.equal(cliFailure(error), reportable, error.message)
    assert.equal((await ended(fails(error))).error.feedback !== undefined, reportable, error.message)
  }
})

test('the exit code, the error of the report and the softened code of a run', async () => {
  const cases = [
    [async () => ({ data: {} }), { code: 0, exit: 0 }],
    [async () => ({ data: {}, exit: 3 }), { code: 3, exit: 3, soft: 0 }],
    [async () => ({ data: {}, exit: 4 }), { code: 4, exit: 4, soft: 0 }],
    [async () => ({ data: {}, exit: 1, error: 'login_denied' }), { code: 1, exit: 1, soft: 0, error: 'login_denied' }],
    [fails(new ApiError('Sign in', 401)), { code: 3, exit: 3, soft: 0, error: 'failed' }],
    [fails(new ApiError('Agree', 400, 'public_consent_required')), { code: 3, exit: 3, soft: 0, error: 'public_consent_required' }],
    [fails(new ApiError('No talk', 404, 'talk_not_found')), { code: 1, exit: 1, soft: 0, error: 'talk_not_found' }],
    [fails(new UsageError('Wrong value')), { code: 2, exit: 2, soft: 2, error: 'invalid_usage' }],
    [fails(new TransportError('Unreachable')), { code: 1, exit: 1, soft: 0, error: 'network' }],
    [fails(new Error('Broken')), { code: 1, exit: 1, soft: 0, error: 'failed' }],
  ]

  for (const [command, { code, exit, soft = code, error }] of cases) {
    const plain = await ended(command)

    assert.deepEqual([plain.code, plain.state.exit, plain.state.error], [code, exit, error])
    const softened = await ended(command, ['--no-fail'])

    assert.deepEqual([softened.code, softened.state.exit], [soft, exit], 'the report keeps the real code')
  }
})
