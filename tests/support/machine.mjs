// A fake service and a machine of its own for one test: a fresh HOME, so nothing of the real one is read or written
import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import { mkdir, mkdtemp, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { serviceError } from './answers.mjs'

const executable = fileURLToPath(new URL('../../dist/index.js', import.meta.url))

export const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))

const hasTerminal = process.platform === 'linux' && spawnSync('script', ['--version']).status === 0

/** The `skip` of a test that needs a terminal: false where `script` gives one, else the reason */
export const noTerminal = hasTerminal ? false : 'a terminal for the CLI comes from script(1) of util-linux, on Linux only'

/** Waits until `ready()` holds; fails with the stderr of `child` when it ends before that, or after ten seconds */
export async function until(ready, what, child) {
  const limit = Date.now() + 10_000
  let stderr = ''
  let ended = false

  child?.stderr.on('data', chunk => (stderr += chunk))
  child?.on('close', () => (ended = true))

  while (!(await ready())) {
    if (ended || Date.now() > limit) {
      child?.kill()
      assert.fail(`${ended ? 'The CLI ended' : 'Ten seconds passed'} before ${what}. Its stderr: ${stderr || 'empty'}`)
    }

    await sleep(20)
  }
}

const quoted = word => `'${word.replaceAll("'", `'\\''`)}'`

/** `answer` of a table: `'GET /api/knowledge/topics'` (with the query, if any) gives a body, or a function of the request */
const fromTable = table => request => {
  const given = table[request.route]

  if (given === undefined) return serviceError(404, 'not_found')

  return given instanceof Function ? given(request) : { body: given }
}

/**
 * The service answers by a table of routes (`fromTable`) or by `answer(request)`: `{ status, body, headers }`, or null for
 * a request that is never answered; a string body goes out as it is. The bodies come from `answers.mjs`. Requests are
 * recorded without the usage reports, which are in `reports`. `program` is another copy of the CLI to run.
 */
export async function machine(service, { signedIn = false, program = executable } = {}) {
  const answer = service instanceof Function ? service : fromTable(service)
  const home = await mkdtemp(join(tmpdir(), 'gop-machine-'))
  const config = join(home, '.config')
  const folder = join(config, 'giftsofprometheus')
  const work = join(home, 'work')
  const requests = []
  const reports = []
  const traffic = []

  const server = createServer((request, response) => {
    let text = ''
    request.on('data', chunk => (text += chunk))
    request.on('end', async () => {
      const seen = { route: `${request.method} ${request.url}`, headers: request.headers, body: text ? JSON.parse(text) : undefined, at: Date.now() }

      traffic.push({ route: seen.route, headers: request.rawHeaders, text })

      if (request.url === '/api/knowledge/telemetry') {
        reports.push(seen.body)
        response.end('{}')

        return
      }

      requests.push(seen)
      const given = await answer(seen, requests)

      if (given === null) return
      const { status = 200, body = {}, headers = {} } = given

      response.writeHead(status, { 'Content-Type': 'application/json', ...headers })
      response.end(body instanceof Object ? JSON.stringify(body) : body)
    })
  })

  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  const base = `http://127.0.0.1:${server.address().port}`

  await mkdir(work)

  if (signedIn) {
    await mkdir(folder, { recursive: true, mode: 0o700 })
    await writeFile(join(folder, 'credentials.json'), JSON.stringify({ base, token: 'secret' }), { mode: 0o600 })
  }

  const env = {
    PATH: process.env.PATH,
    HOME: home,
    XDG_CONFIG_HOME: config,
    GIFTSOFPROMETHEUS_URL: base,
    GIFTSOFPROMETHEUS_NO_UPDATE_CHECK: '1',
    GIFTSOFPROMETHEUS_NO_BROWSER: '1',
    GOP_NO_TELEMETRY: '1',
    // A person runs these, also when the tests run under an agent
    GOP_AGENT: '0',
    TERM: 'xterm',
  }

  const start = (args, extra = {}) => spawn(process.execPath, [program, ...args], { cwd: work, env: { ...env, ...extra }, timeout: 20000 })

  const ended = child =>
    new Promise((resolve, reject) => {
      let stdout = ''
      let stderr = ''
      child.stdout.on('data', chunk => (stdout += chunk))
      child.stderr.on('data', chunk => (stderr += chunk))
      child.on('error', reject)
      child.on('close', code => resolve({ code, stdout, stderr }))
    })

  const cli = (args, extra) => ended(start(args, extra))

  /** A person at a terminal: stdin and stderr are terminals; `stdout` is one too, or a file, which keeps it apart */
  const terminal = async (args, { stdout: split = false, env: extra = {} } = {}) => {
    const file = join(work, 'stdout.txt')
    const command = [process.execPath, program, ...args].map(quoted).join(' ')
    const line = split ? `${command} >${quoted(file)}` : command
    const { code, stdout } = await ended(spawn('script', ['-qec', line, '/dev/null'], { cwd: work, env: { ...env, ...extra }, timeout: 20000 }))

    return { code, screen: stdout.replaceAll('\r\n', '\n'), stdout: split ? await readFile(file, 'utf8') : undefined }
  }

  return {
    base,
    folder,
    work,
    home,
    requests,
    reports,
    /** Everything the machine sent, usage reports included, as it came: a check that something never leaves reads this */
    traffic,
    start,
    ended,
    cli,
    terminal,
    routes: () => requests.map(request => request.route),
    /** Names in the config folder; null when there is no folder */
    files: () =>
      readdir(folder).then(
        names => names.sort(),
        () => null
      ),
    saved: async name => JSON.parse(await readFile(join(folder, name), 'utf8')),
    save: async (name, value) => {
      await mkdir(folder, { recursive: true, mode: 0o700 })
      await writeFile(join(folder, name), value instanceof Object ? JSON.stringify(value) : value, { mode: 0o600 })
    },
    mode: async name => (await stat(name === undefined ? folder : join(folder, name))).mode & 0o777,
    /** The first usage report, once it came */
    report: async () => {
      const until = Date.now() + 5000

      while (!reports.length && Date.now() < until) await sleep(25)

      return reports[0]
    },
    close: async () => {
      server.closeAllConnections()
      await new Promise(resolve => server.close(resolve))
      await rm(home, { recursive: true, force: true })
    },
  }
}
