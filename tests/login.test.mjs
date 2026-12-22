// The sign-in: which code a person sees again, when the browser opens, and what a wait does to the saved code
import assert from 'node:assert/strict'
import { chmod, mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { test } from 'node:test'
import { machine, until } from './support/machine.mjs'

/** Codes numbered in the order they are issued; `polls` answers each poll of the token */
function codes(polls) {
  let issued = 0

  return ({ route, body }) => {
    if (route.endsWith('/device/code')) {
      issued += 1

      return { body: { user_code: `CODE-000${issued}`, device_code: `device-${issued}`, interval: 1, expires_in: 900 } }
    }

    const answer = polls(body.device_code)

    return answer === 'ok' ? { body: { access_token: `token-${body.device_code}` } } : { status: 400, body: { error: answer } }
  }
}

const noFakeBrowser = process.platform === 'linux' ? false : 'the fake browser stands in for xdg-open, which the CLI starts on Linux only'

test('a person is shown the code of an earlier run while it lives; the browser opens for a new code only', { skip: noFakeBrowser }, async () => {
  let answer = 'authorization_pending'
  const pc = await machine(codes(() => answer))
  const bin = join(pc.home, 'bin')
  const opened = join(pc.home, 'opened.txt')

  /** `login` in text until it shows a code, then Ctrl-C */
  async function shown() {
    const child = pc.start(['--text', 'login'], { GIFTSOFPROMETHEUS_NO_BROWSER: '', PATH: `${bin}:${process.env.PATH}` })
    const end = pc.ended(child)
    let text = ''

    child.stderr.on('data', chunk => (text += chunk))

    await until(() => text.includes('Waiting'), 'it waited for the confirmation', child)
    child.kill('SIGINT')
    assert.equal((await end).code, 130)

    return text.match(/confirm the code (\S+)/)[1]
  }

  /** The links the browser was opened with, once there are `count` of them: the CLI does not wait for the browser */
  const links = async count => {
    const read = async () => (await readFile(opened, 'utf8').catch(() => '')).split('\n').filter(Boolean)
    await until(async () => (await read()).length >= count, `the browser was opened ${count} times`)

    return read()
  }

  try {
    await mkdir(bin)
    await writeFile(join(bin, 'xdg-open'), `#!/bin/sh\necho "$1" >> '${opened}'\n`)
    await chmod(join(bin, 'xdg-open'), 0o755)

    assert.equal(await shown(), 'CODE-0001')
    assert.equal(await shown(), 'CODE-0001')
    assert.deepEqual(await links(1), [`${pc.base}/device?user_code=CODE-0001`])

    // Less than a minute of life left: no time to confirm it
    await pc.save('login.json', { ...(await pc.saved('login.json')), deadline: Date.now() + 30_000 })
    assert.equal(await shown(), 'CODE-0002')
    assert.deepEqual(
      await links(2),
      ['CODE-0001', 'CODE-0002'].map(code => `${pc.base}/device?user_code=${code}`)
    )

    // An agent gets the same code, and the wait of a person that was cut goes on
    assert.equal(JSON.parse((await pc.cli(['--json', 'login', '--start'])).stdout).code, 'CODE-0002')
    answer = 'ok'
    assert.equal((await pc.cli(['--json', 'login', '--wait'])).code, 0)
    assert.equal((await pc.saved('credentials.json')).token, 'token-device-2')
  } finally {
    await pc.close()
  }
})
