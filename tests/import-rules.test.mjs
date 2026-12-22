// The import rules of oxlint.config.ts, on a copy of the config next to small files: each rule lets a good import through
// and refuses a bad one
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { copyFile, mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { test } from 'node:test'

const root = fileURLToPath(new URL('..', import.meta.url))

const SIBLING = 'Groups of commands do not import each other'

const COMMANDER = 'know nothing of the command line'

const REQUEST = 'Only a command, or what works for one'

const SEND = 'Only src/request.ts sends'

/** File, its import, and the message it is refused with; null when it is allowed */
const CASES = [
  ['src/commands/good.ts', "import { withNextPage } from '../paging.js'", null],
  ['src/commands/bad.ts', "import { register } from './talks.js'", SIBLING],
  ['src/commands/around.ts', "import { register } from '../commands/talks.js'", SIBLING],
  ['src/state.ts', "import { base } from './transport.js'", null],
  ['src/state.ts', "import { type Command } from 'commander'", COMMANDER],
  ['src/transport.ts', "import { Command } from 'commander'", COMMANDER],
  ['src/options.ts', "import { InvalidArgumentError } from 'commander'", null],
  ['src/commands/talks.ts', "import { withList } from '../request.js'", null],
  ['src/login.ts', "import { type ServiceRequest } from './request.js'", null],
  ['src/render.ts', "import { type ServiceRequest } from './request.js'", REQUEST],
  ['src/state.ts', "import { createRequest } from './request.js'", REQUEST],
  ['src/request.ts', "import { send } from './transport.js'", null],
  ['src/commands/send.ts', "import { send } from '../transport.js'", SEND],
  ['src/login.ts', "import { ApiError, send } from './transport.js'", SEND],
  ['src/run.ts', "import { ApiError } from './transport.js'", null],
]

test('the import rules refuse a bad import and let a good one through', async t => {
  const copy = await mkdtemp(join(tmpdir(), 'gop-import-rules-'))

  t.after(() => rm(copy, { recursive: true, force: true }))
  await copyFile(join(root, 'oxlint.config.ts'), join(copy, 'oxlint.config.ts'))
  await writeFile(join(copy, 'package.json'), '{"type":"module"}')

  for (const folder of ['tools', 'node_modules']) await symlink(join(root, folder), join(copy, folder), 'dir')

  for (const [file, line, message] of CASES) {
    await mkdir(dirname(join(copy, file)), { recursive: true })
    await writeFile(join(copy, file), `${line}\n`)
    const { stdout, stderr } = spawnSync(join(root, 'node_modules', '.bin', 'oxlint'), ['--format', 'json', file], { cwd: copy, encoding: 'utf8' })
    const refused = JSON.parse(stdout).diagnostics.filter(found => found.code.includes('no-restricted-imports'))

    assert.equal(refused.length, message ? 1 : 0, `${file}: ${line}\n${stdout}${stderr}`)

    if (message) assert.ok(JSON.stringify(refused[0]).includes(message), JSON.stringify(refused[0]))
  }
})
