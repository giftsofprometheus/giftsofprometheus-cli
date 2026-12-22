// Refreshes the samples of the service answers: `pnpm contract:sync <file>`, where the file is the one the contract test of
// the service writes ({ "GET /api/...": { status, body } }). Only the routes the CLI reads are copied. The diff shows what
// changed in the service, and `tests/contract-samples.test.mjs` whether the CLI still understands it.
import { readFileSync, writeFileSync } from 'node:fs'
import { z } from 'zod'
import { READS } from '../../tests/support/contract.mjs'

const [file] = process.argv.slice(2)

if (!file) {
  console.error('Usage: pnpm contract:sync <file of the answers written by the contract test of the service>')
  process.exit(2)
}

const answers = z.record(z.string(), z.object({ status: z.number(), body: z.json() })).parse(JSON.parse(readFileSync(file, 'utf8')))

const missing = Object.keys(READS).filter(route => !answers[route])

if (missing.length) {
  console.error(`The file has no answer for: ${missing.join(', ')}. The samples stay as they were.`)
  process.exit(1)
}

const samples = Object.fromEntries(Object.keys(READS).map(route => [route, answers[route]]))

const target = new URL('../../tests/fixtures/contract/answers.json', import.meta.url)

writeFileSync(target, `${JSON.stringify(samples, null, 2)}\n`)

console.log(`Copied ${Object.keys(samples).length} answers. Read the diff, then run pnpm test.`)
