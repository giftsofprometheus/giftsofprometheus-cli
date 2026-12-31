// doctor, commands: this copy of the CLI, its state and its commands

import { type Command } from 'commander'
import * as text from '../render.js'
import { type CommandContext, context } from '../context.js'
import { buildManifest, manifestText } from '../manifest.js'
import { collect } from '../options.js'
import { detectedLauncher, installed, updateCommand, version } from '../package.js'
import { view } from '../run.js'
import { newerVersion } from '../skill-files.js'
import { installedSkills, latestVersion, updateCheckDisabled } from '../skill-install.js'
import { credentials, stored } from '../state.js'
import { telemetryOffBy, telemetryTarget } from '../telemetry.js'
import { ApiError, base } from '../transport.js'

/** Whether the usage report is sent, and what turned it off */
function telemetryState() {
  const off = telemetryOffBy(process.env, process.argv.slice(2)) ?? (telemetryTarget(base) ? null : 'GIFTSOFPROMETHEUS_URL')

  return { on: off === null, ...(off ? { offBy: off } : {}) }
}

export function register(program: Command, { run, request, output }: CommandContext) {
  program
    .command('doctor')
    .description('Check configuration, server and authorization')
    .action(
      run(
        async () => {
          const credential = await stored()

          let reachable = false,
            authenticated = false

          try {
            // With the session, whose limit is the account's. A limit that is used up is an answer too: the service is there
            await request('/api/knowledge/talks').catch(e => {
              if (!(e instanceof ApiError) || e.status !== 429) throw e
            })
            reachable = true

            if (credential) {
              await request('/api/account/me')
              authenticated = true
            }
          } catch {}

          const latest = installed && !updateCheckDisabled() ? (await latestVersion(true)).latest : null
          const skills = await installedSkills().catch(() => [])

          return {
            data: {
              base,
              reachable,
              authenticated,
              authSource: credential ? 'config' : 'missing',
              configPath: credentials,
              // `installed: false` for npx and source runs: they already use the version they asked for
              update: { installed, current: version, latest, available: Boolean(installed && latest && newerVersion(latest, version)), command: updateCommand },
              skills: skills.map(skill => ({ path: skill.path, status: skill.status, version: skill.version })),
              // The output mode and why: an agent that gets text, or a person who gets JSON, sees what to change
              output: output(),
              // Whether this run's usage report is sent, and what turned it off
              telemetry: telemetryState(),
              nextStep: !reachable
                ? 'Check GIFTSOFPROMETHEUS_URL and server availability'
                : !authenticated
                  ? 'Sign in when the user agrees: run giftsofprometheus login --start and follow its nextStep'
                  : null,
            },
          }
        },
        view(text.doctorSchema, value => text.doctor(context, value))
      )
    )

  const manifest = () => buildManifest(program, version, output(), option => Object.is(option.parseArg, collect))

  program
    .command('commands')
    .description('Every command of this CLI version: arguments, options, whether sign-in is needed, examples, exit codes and the output mode')
    .action(
      run(
        async () => ({ data: manifest() }),
        () => manifestText(manifest(), detectedLauncher)
      )
    )
}
