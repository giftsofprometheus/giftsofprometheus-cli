// This copy of the CLI: its version, how it was installed, and the commands a hint names so they can be pasted back

import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import { z } from 'zod'

export const { version } = z.object({ version: z.string() }).parse(createRequire(import.meta.url)('../package.json'))

export const packageRoot = fileURLToPath(new URL('../', import.meta.url))

// Installed from npm (global or a project dependency), not a one-off npx, pnpm dlx or bunx run and not a source checkout:
// only then is there an installed version to update
export const installed = /[\\/]node_modules[\\/]/.test(packageRoot) && !/[\\/](_npx|dlx|bunx-[^\\/]*)[\\/]/.test(packageRoot)

export const updateCommand = /[\\/]pnpm[\\/]global[\\/]/.test(packageRoot)
  ? 'pnpm add -g @giftsofprometheus/cli@latest'
  : /[\\/]\.bun[\\/]install[\\/]global[\\/]/.test(packageRoot)
    ? 'bun add -g @giftsofprometheus/cli@latest'
    : 'npm install -g @giftsofprometheus/cli@latest'

// The command a person typed, so a hint can be pasted back as is
export const detectedLauncher = /[\\/]_npx[\\/]/.test(packageRoot)
  ? 'npx @giftsofprometheus/cli'
  : /[\\/]bunx-[^\\/]*[\\/]/.test(packageRoot)
    ? 'bunx @giftsofprometheus/cli'
    : /[\\/]dlx[\\/]/.test(packageRoot)
      ? 'pnpm dlx @giftsofprometheus/cli'
      : 'giftsofprometheus'

// --json output keeps the commands it has always named: agents follow them, and the skill says how to run the CLI
export const jsonLauncher = /[\\/]_npx[\\/]/.test(packageRoot) ? 'npx @giftsofprometheus/cli' : 'giftsofprometheus'

/** A word of a ready command that the user or the agent pastes into a shell */
export const shellQuote = (value: string) => `'${value.replaceAll("'", `'\\''`)}'`

/** A word of the service (a slug, a recId) in a ready command: as it is when it is plain, quoted otherwise */
export const shellArg = (value: string) => (/^[A-Za-z0-9._:/@%+=,-]+$/.test(value) ? value : shellQuote(value))
