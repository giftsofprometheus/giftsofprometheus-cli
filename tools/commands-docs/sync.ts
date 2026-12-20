// Writes the README commands table and the reference part of SKILL.md from the manifest of the built CLI (`commands`).
// `pnpm commands:docs` runs it after a build; `tests/manifest.test.mjs` fails when the files differ from what it would write.
import { execFileSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
// The built module: the sources import each other with the .js suffix of the build
import { docsManifestSchema, readmeTable, replaceGenerated, skillReference } from '../../dist/manifest.js'

const root = new URL('../../', import.meta.url)

// The manifest is the output of the built CLI: the command tree exists only once the program is set up
const output = execFileSync(process.execPath, [fileURLToPath(new URL('dist/index.js', root)), '--json', 'commands'], { encoding: 'utf8' })

const manifest = docsManifestSchema.parse(JSON.parse(output))

for (const [file, name, body] of [
  ['README.md', 'commands', readmeTable(manifest)],
  ['skills/giftsofprometheus/SKILL.md', 'commands', skillReference(manifest)],
] as const) {
  const path = new URL(file, root)
  const next = replaceGenerated(readFileSync(path, 'utf8'), name, body)

  if (next === null) throw new Error(`${file} has no <!-- ${name}:start --> and <!-- ${name}:end --> markers`)
  writeFileSync(path, next)
}
