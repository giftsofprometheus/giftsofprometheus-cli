// Writes the README commands table, the commands topic of the skill and skills/commands.json (the names the usage report
// may carry, synced by the service) from the manifest of the built CLI (`commands`).
// `pnpm commands:docs` runs it after a build; `tests/manifest.test.mjs` fails when the files differ from what it would write.
import { execFileSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
// The built module: the sources import each other with the .js suffix of the build
import { docsManifestSchema, namesManifestSchema, readmeTable, replaceGenerated, skillReference, telemetryNames } from '../../dist/manifest.js'

const root = new URL('../../', import.meta.url)

// The manifest is the output of the built CLI: the command tree exists only once the program is set up
// Without the usage report: this runs with the developer's session against the configured service
const output = execFileSync(process.execPath, [fileURLToPath(new URL('dist/index.js', root)), '--json', 'commands'], {
  encoding: 'utf8',
  env: { ...process.env, GOP_NO_TELEMETRY: '1' },
})

const manifest = docsManifestSchema.parse(JSON.parse(output))

writeFileSync(new URL('skills/commands.json', root), `${JSON.stringify(telemetryNames(namesManifestSchema.parse(JSON.parse(output))), null, 2)}\n`)

for (const [file, name, body] of [
  ['README.md', 'commands', readmeTable(manifest)],
  ['skills/topics/commands.md', 'commands', skillReference(manifest)],
] as const) {
  const path = new URL(file, root)
  const next = replaceGenerated(readFileSync(path, 'utf8'), name, body)

  if (next === null) throw new Error(`${file} has no <!-- ${name}:start --> and <!-- ${name}:end --> markers`)
  writeFileSync(path, next)
}
