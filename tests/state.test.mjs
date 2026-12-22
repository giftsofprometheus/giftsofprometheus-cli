// Locks and pending requests of src/state.ts, without a command around them
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { access, mkdtemp, readdir, readFile, rm, stat, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import { z } from 'zod'

const config = await mkdtemp(join(tmpdir(), 'gop-state-'))

after(() => rm(config, { recursive: true, force: true }))

// Read when the modules are loaded
process.env.XDG_CONFIG_HOME = config

process.env.GIFTSOFPROMETHEUS_URL = 'http://localhost:1'

const { changePending, pendingLogin, readState, releaseLocks, saveJson, withLock } = await import('../dist/state.js')

const { ApiError, base, DeadlineReached } = await import('../dist/transport.js')

const folder = join(config, 'giftsofprometheus')

const lock = join(folder, 'test.lock')

const schema = z.object({ base: z.string(), code: z.string() })

const gone = () => spawnSync(process.execPath, ['-e', '']).pid

/** Writes a lock of `pid`, `ageMs` old */
async function held(pid, ageMs = 0) {
  await writeFile(lock, String(pid))
  const at = new Date(Date.now() - ageMs)
  await utimes(lock, at, at)
}

test('a lock runs one at a time and is released, also after a failure', async () => {
  const order = []

  const work = name => async () => {
    order.push(`${name} in`)
    await new Promise(resolve => setTimeout(resolve, 50))
    order.push(`${name} out`)
  }

  await Promise.all([withLock(lock, work('a')), withLock(lock, work('b'))])
  assert.ok(['a in,a out,b in,b out', 'b in,b out,a in,a out'].includes(order.join()), order.join())

  await assert.rejects(
    withLock(lock, () => Promise.reject(new Error('no'))),
    /no/
  )
  await assert.rejects(access(lock))
})

test('a lock is taken over when its run is gone or it is too old, else waited for until the limit or the deadline', async () => {
  const quick = { waitMs: 150, busy: 'Busy' }

  await held(gone())
  assert.equal(await withLock(lock, async () => 'taken', Infinity, quick), 'taken')

  // The parent of this test is alive
  await held(process.ppid, 120_000)
  assert.equal(await withLock(lock, async () => 'taken', Infinity, quick), 'taken')

  await held(process.ppid, 60_000)
  await assert.rejects(
    withLock(lock, async () => 'taken', Infinity, quick),
    e => e.constructor === ApiError && e.message === 'Busy'
  )
  await assert.rejects(
    withLock(lock, async () => 'taken', Date.now() + 50),
    DeadlineReached
  )
  assert.equal(await readFile(lock, 'utf8'), String(process.ppid), 'a living lock is left alone')

  // An empty lock is one being written
  await writeFile(lock, '')
  await assert.rejects(
    withLock(lock, async () => 'taken', Infinity, quick),
    /Busy/
  )
  await rm(lock)
})

test('releaseLocks removes the locks this run holds and no other', async () => {
  const other = join(folder, 'other.lock')
  await writeFile(other, String(process.ppid))
  await withLock(lock, async () => {
    releaseLocks()
    await assert.rejects(access(lock))
  })
  await access(other)
  await rm(other)
})

test('a pending request changes only while the file still holds it', async () => {
  const same = saved => saved.code === 'old'

  await saveJson(pendingLogin, { base, code: 'old' })
  assert.equal((await stat(pendingLogin)).mode & 0o777, 0o600)
  await changePending(pendingLogin, schema, same, { base, code: 'old', extra: 1 })
  assert.deepEqual(JSON.parse(await readFile(pendingLogin, 'utf8')), { base, code: 'old', extra: 1 })

  // A newer request took its place: neither changed nor removed
  await saveJson(pendingLogin, { base, code: 'new' })
  await changePending(pendingLogin, schema, same, { base, code: 'old' })
  await changePending(pendingLogin, schema, same, null)
  assert.deepEqual(await readState(pendingLogin, schema), { base, code: 'new' })

  await changePending(pendingLogin, schema, saved => saved.code === 'new', null)
  assert.equal(await readState(pendingLogin, schema), null)
  assert.deepEqual(await readdir(folder), [], 'nothing is left behind')
})

test('a state file of another service, of another shape or broken reads as absent', async () => {
  for (const content of ['{', '[]', JSON.stringify({ base }), JSON.stringify({ base: 'https://elsewhere.example', code: 'x' })]) {
    await writeFile(pendingLogin, content)
    assert.equal(await readState(pendingLogin, schema), null, content)
  }
})
