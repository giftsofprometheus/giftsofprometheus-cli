import { defineConfig } from 'oxlint'
import qualityConfig from './tools/typescript-quality/.oxlintrc.json' with { type: 'json' }

// Who may import what in src/. A later override replaces the rule of an earlier one, so each names all that is refused there;
// tests/import-rules.test.mjs has a good and a bad import for each
const SEND = { regex: '/transport\\.js$', importNames: ['send'], message: 'Only src/request.ts sends: call the service through the `request` of the run.' }

const REQUEST = { regex: '/request\\.js$', message: 'Only a command, or what works for one, calls the service: take what you need as a parameter.' }

const COMMANDER = { group: ['commander'], message: 'The transport and the state files know nothing of the command line.' }

const COMMANDS = { regex: '^\\./|/commands/', message: 'Groups of commands do not import each other: a shared rule goes to a module of its own in src/.' }

const refuse = (files: string[], ...patterns: Array<typeof SEND | typeof REQUEST | typeof COMMANDER>) => ({
  files,
  rules: { 'no-restricted-imports': ['error' as const, { patterns }] },
})

export default defineConfig({
  ignorePatterns: ['**/node_modules/**', 'tools/typescript-quality/**', '**/dist/**'],
  plugins: ['eslint', 'typescript', 'oxc', 'import', 'node'],
  jsPlugins: [{ name: 'quality', specifier: './tools/typescript-quality/plugin/index.ts' }],
  rules: {
    ...qualityConfig.rules,
    'typescript/no-explicit-any': 'error',
    'no-prototype-builtins': 'error',
    'typescript/ban-ts-comment': 'error',
    'typescript/no-duplicate-enum-values': 'error',
    'typescript/no-empty-object-type': 'error',
    'typescript/no-require-imports': 'error',
    'typescript/no-unsafe-function-type': 'error',
    'typescript/no-empty-function': 'off',
    'typescript/no-unused-vars': ['error', { argsIgnorePattern: '^_', varsIgnorePattern: '^_' }],
  },
  overrides: [
    {
      // send/request/out/agentView/withNextPage/withSearchFacts are generic HTTP and JSON transport boundaries. Raw commands print opaque JSON;
      // login tokens, stored credentials, and talk IDs are parsed with Zod before business operations.
      files: ['src/transport.ts', 'src/run.ts', 'src/agent-view.ts', 'src/login.ts', 'src/request.ts', 'src/paging.ts', 'src/search-history.ts'],
      rules: { 'quality/no-unknown-parameters': 'off', 'quality/no-unknown-returns': 'off' },
    },
    refuse(['src/**/*.ts'], SEND, REQUEST),
    // The run that makes `request`, the type of what a command gets, and what signs in, personalizes or records for a command
    refuse(['src/index.ts', 'src/context.ts', 'src/login.ts', 'src/skill-install.ts', 'src/talk-events.ts'], SEND),
    refuse(['src/commands/*.ts'], SEND, COMMANDS),
    refuse(['src/transport.ts', 'src/state.ts'], SEND, REQUEST, COMMANDER),
    { files: ['src/request.ts'], rules: { 'no-restricted-imports': 'off' } },
  ],
})
