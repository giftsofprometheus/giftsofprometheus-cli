import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { test } from 'node:test'

const executable = fileURLToPath(new URL('../dist/index.js', import.meta.url))

const page = 'https://giftsofprometheus.com/talks/memory-doesn-t-scale'

const talk = {
  id: 3,
  slug: 'memory-doesn-t-scale',
  title: 'Memory',
  description: 'Сводка сайта: 40% экономии',
  publication: { platform: 'youtube', externalId: 'abc', url: 'https://www.youtube.com/watch?v=abc', thumbnailUrl: null, availability: 'available' },
  speakers: [
    { id: 1, name: 'Ada', slug: 'ada', organization: 'Acme', jobTitle: null },
    { id: 2, name: 'Bo', slug: 'bo', organization: null, jobTitle: 'Engineer' },
  ],
  url: page,
  contentUrl: '/api/knowledge/talks/memory-doesn-t-scale/content',
}

const content = {
  id: 3,
  title: 'Memory',
  url: page,
  speakers: talk.speakers,
  transcript: [
    { startMs: 0, text: 'one' },
    { startMs: 30_000, text: 'two' },
    { startMs: 60_000, text: 'three' },
    { startMs: 120_000, text: 'four' },
  ],
  paragraphs: [
    { startMs: 0, url: `${page}?t=0`, text: 'one two' },
    { startMs: 60_000, url: `${page}?t=60`, text: 'three' },
    { startMs: 120_000, url: `${page}?t=120`, text: 'four' },
  ],
  chapters: [],
  publication: talk.publication,
}

test('agent JSON: the page url is the one link of a talk, the video is videoUrl of talks get, paragraphs carry their links', async () => {
  const server = createServer((request, response) => {
    response.setHeader('Content-Type', 'application/json')

    if (request.url === '/api/knowledge/talks/memory-doesn-t-scale') response.end(JSON.stringify(talk))
    else if (request.url === '/api/knowledge/talks/memory-doesn-t-scale/content') response.end(JSON.stringify(content))
    else if (request.url?.startsWith('/api/knowledge/passages'))
      response.end(JSON.stringify({ recId: 'r', items: [{ talk, passages: [{ startMs: 5000, text: 'a quote', url: `${page}?recId=r&t=5` }] }] }))
    else response.end(JSON.stringify({ items: [talk], page: 1, total: 1, totalPages: 1 }))
  })

  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  const base = `http://127.0.0.1:${server.address().port}`
  const config = await mkdtemp(join(tmpdir(), 'giftsofprometheus-agent-view-'))

  const cli = (args, raw = false) =>
    new Promise((resolve, reject) => {
      const child = spawn(process.execPath, [executable, '--json', ...(raw ? ['--raw'] : []), ...args], {
        env: {
          ...process.env,
          GIFTSOFPROMETHEUS_URL: base,
          XDG_CONFIG_HOME: config,
          GIFTSOFPROMETHEUS_NO_UPDATE_CHECK: '1',
          GIFTSOFPROMETHEUS_NO_BROWSER: '1',
        },
        timeout: 5000,
      })

      let output = ''
      child.stdout.on('data', chunk => (output += chunk))
      child.on('error', reject)
      child.on('close', code => resolve({ code, data: JSON.parse(output) }))
    })

  try {
    const search = await cli(['talks', 'search', 'memory'])
    const [found] = search.data.items

    assert.equal(found.url, page)
    assert.equal(found.publication, undefined)
    assert.equal(found.contentUrl, undefined)
    assert.equal(found.videoUrl, undefined)
    // A speaker without a company says so; one with a company keeps it
    assert.deepEqual(found.speakers[1], { ...talk.speakers[1], organizationNote: 'no company in the data' })
    assert.deepEqual(found.speakers[0], talk.speakers[0])

    // A guest's talks get names the video apart and says the description is the site's summary
    const one = await cli(['talks', 'get', 'memory-doesn-t-scale'])

    assert.equal(one.data.videoUrl, talk.publication.url)
    assert.equal(one.data.publication, undefined)
    assert.match(one.data.next[0], /site's summary of the talk/)

    // --raw keeps the answer of the service
    assert.deepEqual((await cli(['talks', 'get', 'memory-doesn-t-scale'], true)).data, talk)

    await mkdir(join(config, 'giftsofprometheus'), { recursive: true, mode: 0o700 })
    await writeFile(join(config, 'giftsofprometheus', 'credentials.json'), JSON.stringify({ base, token: 'secret' }), { mode: 0o600 })

    // Passages come without the site's summary next to them
    const ask = await cli(['ask', 'memory'])

    assert.equal(ask.data.items[0].talk.description, undefined)
    assert.equal(ask.data.items[0].talk.url, page)
    assert.equal(ask.data.items[0].passages[0].url, `${page}?recId=r&t=5`)

    // Paragraphs replace the segments; a stretch keeps the paragraphs that overlap it, with the links the service made
    const whole = await cli(['talks', 'content', 'memory-doesn-t-scale'])

    assert.equal(whole.data.url, page)
    assert.equal(whole.data.transcript, undefined)
    assert.equal(whole.data.publication, undefined)
    assert.deepEqual(whole.data.paragraphs, content.paragraphs)
    const stretch = await cli(['talks', 'content', 'memory-doesn-t-scale', '--from', '0:40', '--to', '1:30'])

    assert.deepEqual(
      stretch.data.paragraphs.map(p => p.url),
      [`${page}?t=0`, `${page}?t=60`]
    )
  } finally {
    server.close()
    await rm(config, { recursive: true, force: true })
  }
})

test('searches run in parallel each see the others, and the fifth in two minutes says to answer from what was found', async () => {
  const server = createServer((request, response) => {
    response.setHeader('Content-Type', 'application/json')
    response.end(JSON.stringify({ items: [talk], page: 1, total: 1, totalPages: 1 }))
  })

  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  const base = `http://127.0.0.1:${server.address().port}`
  const config = await mkdtemp(join(tmpdir(), 'giftsofprometheus-burst-'))

  const search = query =>
    new Promise((resolve, reject) => {
      const child = spawn(process.execPath, [executable, '--json', 'talks', 'search', query], {
        env: {
          ...process.env,
          GIFTSOFPROMETHEUS_URL: base,
          XDG_CONFIG_HOME: config,
          GIFTSOFPROMETHEUS_NO_UPDATE_CHECK: '1',
          GIFTSOFPROMETHEUS_NO_BROWSER: '1',
        },
        timeout: 10000,
      })

      let output = ''
      child.stdout.on('data', chunk => (output += chunk))
      child.on('error', reject)
      child.on('close', () => resolve(JSON.parse(output)))
    })

  try {
    const results = await Promise.all(['a', 'b', 'c', 'd', 'e'].map(search))
    const counted = results.filter(result => result.recentSearches === 5)

    assert.equal(counted.length, 1, 'exactly one search is the fifth')
    assert.match(counted[0].next[0], /^this is search 5 in the last 2 minutes/)
  } finally {
    server.close()
    await rm(config, { recursive: true, force: true })
  }
})
