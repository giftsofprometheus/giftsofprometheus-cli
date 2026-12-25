#!/usr/bin/env node
import { Command, Option } from 'commander'
import { createLogin } from './login.js'
import { COMMAND_META, commandPath, HELP_ACCOUNT, runnable } from './manifest.js'
import { OUTPUT_MODES } from './output.js'
import { version } from './package.js'
import { createRequest } from './request.js'
import { createRun } from './run.js'
import { updateNotice } from './skill-install.js'
import { NO_TELEMETRY_FLAG } from './telemetry.js'
import { register as registerAccount } from './commands/account.js'
import { register as cli } from './commands/cli.js'
import { register as ask } from './commands/ask.js'
import { register as talks } from './commands/talks.js'
import { register as favorites } from './commands/favorites.js'
import { register as profile } from './commands/profile.js'
import { register as onboarding } from './commands/onboarding.js'
import { register as mailings } from './commands/mailings.js'
import { register as telegram } from './commands/telegram.js'
import { register as suggest } from './commands/suggest.js'
import { register as feedback } from './commands/feedback.js'
import { register as feed } from './commands/feed.js'
import { register as share } from './commands/share.js'
import { register as requestPath } from './commands/request.js'
import { register as skill } from './commands/skill.js'

const program = new Command()

const { run, start, hint, cmd, output, jsonMode } = createRun(program, { signIn: () => signIn(), updateNotice })

const request = createRequest({ hint, cmd })

const { login, signIn } = createLogin({ request, cmd, jsonMode })

const ctx = { run, hint, cmd, output, jsonMode, request }

program.exitOverride()

program.configureOutput({
  outputError: (str, write) => {
    if (!jsonMode()) write(str)
  },
  // The help commander prints for a group called without its command: JSON mode gets one error document instead
  writeErr: str => {
    if (!jsonMode()) process.stderr.write(str)
  },
})

program
  .name('giftsofprometheus')
  .description('Gifts of Prometheus catalog and personal account')
  .version(version)
  .option('--json', 'JSON output: one document on stdout; the default for agents and pipes')
  .option('--text', 'text for a person, also in a pipe or under an agent')
  .addOption(new Option('-o, --output <mode>', 'output mode').choices(OUTPUT_MODES).env('GOP_OUTPUT'))
  .option('--no-fail', 'exit 0 instead of 1, 3 or 4, for CI; the error is printed as usual')
  .option('--raw', "print the service's answer as it came, without the CLI's processing; a result the CLI builds itself prints as JSON")
  .option(NO_TELEMETRY_FLAG, 'send no usage report and no chat number in this run; GOP_NO_TELEMETRY=1 or DO_NOT_TRACK=1 turn both off for every run')

registerAccount(program, { ...ctx, login })

// Their order is the order of --help, of `commands` and of the generated references
for (const register of [cli, ask, talks, favorites, profile, onboarding, mailings, telegram, suggest, feedback, feed, share, requestPath, skill])
  register(program, ctx)

// Examples under --help of every command, from the same table as the manifest
for (const command of runnable(program)) {
  const meta = COMMAND_META.get(commandPath(command))
  const examples = meta?.examples ?? []
  const account = meta ? HELP_ACCOUNT.get(meta.signIn) : undefined

  if (account) command.addHelpText('after', `\n${account}`)

  if (examples.length) command.addHelpText('after', `\nExamples:\n${examples.map(example => `  $ giftsofprometheus ${example}`).join('\n')}`)
}

start()
