import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { test } from 'node:test'
import { COMMAND_META, readmeTable, replaceGenerated, skillReference, telemetryNames } from '../dist/manifest.js'

const executable = fileURLToPath(new URL('../dist/index.js', import.meta.url))

const root = new URL('../', import.meta.url)

const run = (args, env = {}) =>
  spawnSync(process.execPath, [executable, ...args], {
    encoding: 'utf8',
    env: { ...process.env, GIFTSOFPROMETHEUS_NO_UPDATE_CHECK: '1', GOP_NO_TELEMETRY: '1', ...env },
    timeout: 10000,
  })

const manifest = JSON.parse(run(['--json', 'commands']).stdout)

test('commands lists every command from the commander tree with its sign-in, examples and the exit codes', () => {
  const names = manifest.commands.map(command => command.name)

  assert.deepEqual(names.toSorted(), [...COMMAND_META.keys()].toSorted(), 'every command has an entry in COMMAND_META, and every entry a command')
  assert.ok(!names.includes('talks'), 'a group without an action of its own is not a command')

  for (const command of manifest.commands) {
    assert.ok(command.examples.length, `${command.name} has examples`)

    for (const example of command.examples) assert.ok(example.startsWith(command.name), `${command.name}: ${example}`)
  }

  assert.deepEqual(
    manifest.exitCodes.map(entry => entry.code),
    [0, 1, 2, 3, 4, 130]
  )
  assert.equal(manifest.errorCodes.public_consent_required, 3)
  assert.equal(manifest.version, run(['--version']).stdout.trim())

  const search = manifest.commands.find(command => command.name === 'talks search')
  assert.equal(search.signIn, 'optional')
  assert.deepEqual(search.arguments, [{ name: 'query', required: true, variadic: false, description: '' }])
  assert.deepEqual(
    search.options.find(option => option.name === '--page'),
    { name: '--page', flags: '--page <page>', type: 'string', required: false, repeatable: false, default: '1', description: 'page number' }
  )

  const ask = manifest.commands.find(command => command.name === 'ask')
  assert.equal(ask.signIn, 'required')
  assert.equal(manifest.commands.find(c => c.name === 'request').signIn, 'path', 'request reaches open and account paths')
  assert.doesNotMatch(manifest.commands.find(c => c.name === 'talks content').description, /requires login/i, 'the account is a field, not a phrase')
  assert.equal(ask.options.find(option => option.name === '--q').repeatable, true)

  const react = manifest.commands.find(command => command.name === 'talks react')
  assert.deepEqual(react.arguments[1].choices, ['like', 'dislike', 'not-interested', 'clear'])

  const create = manifest.commands.find(command => command.name === 'share create')
  assert.equal(create.options.find(option => option.name === '--file').stdin, true)
  assert.equal(create.options.find(option => option.name === '--title').required, true)

  const output = manifest.globalOptions.find(option => option.name === '--output')
  assert.deepEqual([output.short, output.env, output.choices], ['-o', 'GOP_OUTPUT', ['text', 'json']])
  assert.deepEqual(Object.keys(manifest.output), ['mode', 'reason', 'agent', 'detail'])
})

test('the README table and the reference of the skill are what the manifest generates (pnpm commands:docs)', async () => {
  for (const [file, body] of [
    ['README.md', readmeTable(manifest)],
    ['skills/topics/commands.md', skillReference(manifest)],
  ]) {
    const text = await readFile(new URL(file, root), 'utf8')
    assert.equal(replaceGenerated(text, 'commands', body), text, `${file} is out of date: run pnpm commands:docs`)
  }
})

test('skills/commands.json holds the names the usage report may carry (pnpm commands:docs)', async () => {
  const names = JSON.parse(await readFile(new URL('skills/commands.json', root), 'utf8'))

  assert.deepEqual(names, telemetryNames(manifest), 'skills/commands.json is out of date: run pnpm commands:docs')
  assert.ok(names.commands['talks search'].includes('page'))
  assert.ok(names.globalOptions.includes('no-telemetry'))
  assert.ok(names.errors.includes('unknownOption'))
})

test('commands has a text form and every command shows its examples under --help', () => {
  const text = run(['commands'], { GOP_OUTPUT: 'text' }).stdout
  assert.match(text, /^giftsofprometheus talks search <query> \[--page <page>\]/m)
  assert.match(run(['talks', 'content', '--help'], { GOP_OUTPUT: 'text' }).stdout, /Account: requires sign-in\./)
  assert.match(run(['talks', 'search', '--help'], { GOP_OUTPUT: 'text' }).stdout, /Examples:\n {2}\$ giftsofprometheus talks search 'agent evaluation'/)
})
