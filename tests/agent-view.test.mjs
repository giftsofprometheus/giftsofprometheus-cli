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
  durationMs: 3_600_000,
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
  chapters: [{ id: 'c1', title: 'Chapter', titleEn: 'Chapter', startMs: 2_925_072, endMs: 3_101_500 }],
  publication: talk.publication,
}

test('agent JSON: the page url is the one link of a talk, the video is videoUrl of talks get, paragraphs carry their links', async () => {
  // The service of 0.18.0 gives paragraphs of the segments that start in the stretch, only when asked; an older one
  // ignores the request and sends the whole transcript
  let older = false
  let gone = false
  const asked = []

  const server = createServer((request, response) => {
    response.setHeader('Content-Type', 'application/json')
    const url = new URL(request.url ?? '/', 'http://localhost')

    // The service of 0.18.0 refuses a stretch that starts past the end of the text
    if (url.pathname.endsWith('/content') && Number(url.searchParams.get('fromMs')) >= 3_600_000) {
      response.statusCode = 400

      return response.end(
        JSON.stringify({
          error: 'The stretch starts at 812:31:12, past the end of the talk, which is 1:00:00 long',
          nextStep: 'giftsofprometheus talks content takes --from and --to in seconds (90), m:ss (1:30) or h:mm:ss (1:02:03)',
          code: 'range_past_end',
        })
      )
    }

    if (url.pathname === '/api/knowledge/talks/memory-doesn-t-scale')
      response.end(JSON.stringify(gone ? { ...talk, publication: { ...talk.publication, availability: 'unavailable' } } : talk))
    else if (url.pathname === '/api/knowledge/talks/memory-doesn-t-scale/content') {
      asked.push(url.search)

      if (older || url.searchParams.get('paragraphs') !== '1') return response.end(JSON.stringify(content))
      const from = Number(url.searchParams.get('fromMs') ?? 0)
      const to = Number(url.searchParams.get('toMs') ?? Infinity)
      const { transcript: _, ...rest } = content
      const kept = content.transcript.filter(segment => segment.startMs >= from && segment.startMs < to)

      response.end(
        JSON.stringify({
          ...rest,
          paragraphs: kept.map(segment => ({ startMs: segment.startMs, url: `${page}?t=${segment.startMs / 1000}`, text: segment.text })),
        })
      )
    } else if (url.pathname.startsWith('/api/knowledge/passages'))
      response.end(JSON.stringify({ recId: 'r', items: [{ talk, passages: [{ startMs: 5000, text: 'a quote', url: `${page}?recId=r&t=5` }] }] }))
    else
      response.end(
        JSON.stringify({
          items: [talk],
          page: 1,
          total: 1,
          totalPages: 1,
          matches: { speakers: [{ slug: 'ada', name: 'Ada', talks: 1, url: 'https://giftsofprometheus.com/speakers/ada' }] },
        })
      )
  })

  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  const base = `http://127.0.0.1:${server.address().port}`
  const config = await mkdtemp(join(tmpdir(), 'giftsofprometheus-agent-view-'))

  const cli = (args, raw = false, mode = '--json') =>
    new Promise((resolve, reject) => {
      const child = spawn(process.execPath, [executable, mode, ...(raw ? ['--raw'] : []), ...args], {
        env: {
          ...process.env,
          GIFTSOFPROMETHEUS_URL: base,
          XDG_CONFIG_HOME: config,
          GIFTSOFPROMETHEUS_NO_UPDATE_CHECK: '1',
          GOP_NO_TELEMETRY: '1',
          GIFTSOFPROMETHEUS_NO_BROWSER: '1',
        },
        timeout: 5000,
      })

      let output = ''
      let stderr = ''
      child.stdout.on('data', chunk => (output += chunk))
      child.stderr.on('data', chunk => (stderr += chunk))
      child.on('error', reject)
      child.on('close', code => resolve({ code, output, stderr, data: mode === '--json' && output ? JSON.parse(output) : null }))
    })

  try {
    const search = await cli(['talks', 'search', 'memory'])
    const [found] = search.data.items

    assert.equal(found.url, page)
    assert.equal(found.publication, undefined)
    assert.equal(found.contentUrl, undefined)
    assert.equal(found.videoUrl, undefined)
    // A speaker without a company says so; one with a company keeps it; a speaker a search names as a match is no talk's
    assert.deepEqual(found.speakers[1], { ...talk.speakers[1], organizationNote: 'no company in the data' })
    assert.deepEqual(found.speakers[0], talk.speakers[0])
    assert.equal(search.data.matches.speakers[0].organizationNote, undefined)
    // A guest is told what the found talks are without the account
    assert.match(search.data.next[0], /site's summary of it, not the speakers' words; its transcript .* needs the user to sign in/)

    // A guest's talks get names the video apart and says the description is the site's summary
    const one = await cli(['talks', 'get', 'memory-doesn-t-scale'])

    assert.equal(one.data.videoUrl, talk.publication.url)
    assert.equal(one.data.publication, undefined)
    assert.match(one.data.next[0], /site's summary of the talk/)

    // A video that no longer plays is not given
    gone = true
    assert.equal((await cli(['talks', 'get', 'memory-doesn-t-scale'])).data.videoUrl, undefined)
    gone = false

    // --raw keeps the answer of the service
    assert.deepEqual((await cli(['talks', 'get', 'memory-doesn-t-scale'], true)).data, talk)

    await mkdir(join(config, 'giftsofprometheus'), { recursive: true, mode: 0o700 })
    await writeFile(join(config, 'giftsofprometheus', 'credentials.json'), JSON.stringify({ base, token: 'secret' }), { mode: 0o600 })

    // Passages come without the site's summary next to them
    const ask = await cli(['ask', 'memory'])

    assert.equal(ask.data.items[0].talk.description, undefined)
    assert.equal(ask.data.items[0].talk.url, page)
    assert.equal(ask.data.items[0].passages[0].url, `${page}?recId=r&t=5`)
    // Times come also as --from/--to take them
    assert.equal(ask.data.items[0].passages[0].from, '0:05')

    // JSON asks for paragraphs, which come instead of the segments, with the links the service made
    const whole = await cli(['talks', 'content', 'memory-doesn-t-scale'])

    assert.equal(asked.at(-1), '?paragraphs=1')
    assert.equal(whole.data.url, page)
    assert.equal(whole.data.transcript, undefined)
    assert.equal(whole.data.publication, undefined)
    assert.equal(whole.data.paragraphs.length, 4)
    assert.deepEqual(
      whole.data.paragraphs.map(p => p.from),
      ['0:00', '0:30', '1:00', '2:00']
    )
    // A chapter gives its start rounded down and its end rounded up, so the stretch holds all of it
    assert.deepEqual([whole.data.chapters[0].from, whole.data.chapters[0].to], ['48:45', '51:42'])

    // A stretch is the service's: the text that starts in it, nothing before --from or after --to
    const stretch = await cli(['talks', 'content', 'memory-doesn-t-scale', '--from', '0:40', '--to', '1:30'])

    assert.equal(asked.at(-1), '?paragraphs=1&fromMs=40000&toMs=90000')
    assert.deepEqual(
      stretch.data.paragraphs.map(p => p.text),
      ['three']
    )
    assert.deepEqual((await cli(['talks', 'content', 'memory-doesn-t-scale', '--from', '58:00'])).data.paragraphs, [])

    // Milliseconds passed as seconds start past the end: the service refuses it, and it is a bad call (exit 2) with the units
    const past = await cli(['talks', 'content', 'memory-doesn-t-scale', '--from', '2925072', '--to', '3101500'])
    const refused = JSON.parse(past.stderr).error

    assert.equal(past.code, 2)
    assert.deepEqual([refused.code, refused.feedback], ['range_past_end', undefined])
    assert.match(refused.message, /past the end of the talk, which is 1:00:00 long/)
    assert.match(refused.nextStep, /--from and --to in seconds/)

    // The text form asks the service for the same stretch, so a --from past the end is refused the same way
    const text = await cli(['talks', 'content', 'memory-doesn-t-scale', '--from', '0:40', '--to', '1:30'], false, '--text')

    assert.equal(asked.at(-1), '?paragraphs=1&fromMs=40000&toMs=90000')
    assert.match(text.output, /three/)
    assert.doesNotMatch(text.output, /\btwo\b|\bfour\b/)

    const textPast = await cli(['talks', 'content', 'memory-doesn-t-scale', '--from', '2:00:00'], false, '--text')

    assert.equal(textPast.code, 2)

    // The whole text in the text form still reads the segments
    await cli(['talks', 'content', 'memory-doesn-t-scale'], false, '--text')
    assert.equal(asked.at(-1), '')

    // An outline is of the whole talk; minutes and seconds stop at 59
    for (const args of [
      ['--outline', '--from', '1:00'],
      ['--from', '1:99'],
    ])
      assert.equal((await cli(['talks', 'content', 'memory-doesn-t-scale', ...args])).code, 2, args.join(' '))

    // An older service sends the segments: the stretch is cut from them as before, without paragraphs
    older = true
    const old = await cli(['talks', 'content', 'memory-doesn-t-scale', '--from', '0:40', '--to', '1:30'])

    assert.deepEqual(
      old.data.transcript.map(segment => segment.text),
      ['three']
    )
  } finally {
    server.close()
    await rm(config, { recursive: true, force: true })
  }
})

test('searches run in parallel each see the others, and the fifth within 45 seconds says how many ran', async () => {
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
          GOP_NO_TELEMETRY: '1',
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
    assert.equal(counted[0].next[0], 'this is search 5 on this installation in the last 45 seconds.')
    // A fact, next to the other hints: the guest hint of a search that found talks stays
    assert.match(counted[0].next[1], /site's summary/)
  } finally {
    server.close()
    await rm(config, { recursive: true, force: true })
  }
})

test('a leftover lock of the search history delays a search at most briefly, and the results still come', async () => {
  const server = createServer((request, response) => {
    response.setHeader('Content-Type', 'application/json')
    response.end(JSON.stringify({ items: [talk], page: 1, total: 1, totalPages: 1 }))
  })

  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  const base = `http://127.0.0.1:${server.address().port}`
  const config = await mkdtemp(join(tmpdir(), 'giftsofprometheus-lock-'))

  try {
    await mkdir(join(config, 'giftsofprometheus'), { recursive: true, mode: 0o700 })
    // A fresh lock, as a run that died a moment ago leaves it: not stale yet
    await writeFile(join(config, 'giftsofprometheus', 'searches.json.lock'), '', { mode: 0o600 })
    const started = Date.now()

    const result = await new Promise((resolve, reject) => {
      const child = spawn(process.execPath, [executable, '--json', 'talks', 'search', 'memory'], {
        env: {
          ...process.env,
          GIFTSOFPROMETHEUS_URL: base,
          XDG_CONFIG_HOME: config,
          GIFTSOFPROMETHEUS_NO_UPDATE_CHECK: '1',
          GOP_NO_TELEMETRY: '1',
          GIFTSOFPROMETHEUS_NO_BROWSER: '1',
        },
        timeout: 20000,
      })

      let output = ''
      child.stdout.on('data', chunk => (output += chunk))
      child.on('error', reject)
      child.on('close', code => resolve({ code, data: JSON.parse(output) }))
    })

    assert.equal(result.code, 0)
    assert.equal(result.data.items[0].slug, talk.slug)
    assert.ok(Date.now() - started < 6000, `took ${Date.now() - started} ms`)
  } finally {
    server.close()
    await rm(config, { recursive: true, force: true })
  }
})
