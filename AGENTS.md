# AGENTS.md

Instructions for AI coding agents working in this repository.

## Layout

- `src/index.ts`: the CLI (commander). Responses from the service are validated with zod before use.
- `src/run.ts`: one run (`createRun`): what a command returns (`Result`), the output, the error document, the exit code, the sign-in after a 401, Ctrl-C and the usage report. What a run learns on its way is in one `RunState`; the output, the exit code and the report read nothing else.
- `src/agent-view.ts`: how an agent reads the talks of an answer in JSON.
- `src/package.ts`: this copy of the CLI: its version, how it was installed, the launcher and the quoting of the commands a hint names.
- `src/transport.ts`: one call of the service (`send`): the allowed paths, what is repeated, the time limits, the error classes, and the body kept for `--raw`. It knows neither the session nor the output: the caller gives the token and the client headers, and the count of unread inbox messages comes back with the answer. `request()` in `src/index.ts` is the call a command makes: it adds those and turns the count into a hint.
- `src/state.ts`: the config folder: paths of its files, reading and writing them, the session, `withLock` and `changePending`.
- `src/output.ts`: the output mode (JSON or text) and the agent detection.
- `src/telemetry.ts`: the usage report of a run: the opt-out, the walk of the arguments over the commander tree, the target URL, the detached start of `src/telemetry-send.ts`, which reads the session and the installation id itself and sends the report once within 3 seconds. `src/installation.ts` creates the installation id for both.
- `src/exit.ts`: the exit codes and the table of error codes that gives them.
- `src/wait.ts`: waiting for a person (`login`, `telegram connect`/`status --wait`): the pending request is kept next to the credentials (`login.json`, `telegram.json`) and reused while it lives, one wait is bounded (`--timeout`, 90 seconds by default) and ends with exit 4 and the same `{status:"pending", url, code, expiresAt, nextStep}` the start gave with exit 3, `slow_down` of RFC 8628 makes the interval longer for the next polls.
- `src/manifest.ts`: the manifest of `commands`, built from the commander tree, and `COMMAND_META`: what commander does not know about a command (whether it needs sign-in, examples, the Russian line of the README table, stdin).
- `tools/commands-docs/sync.ts` (`pnpm commands:docs`): writes the README commands table and the reference in `skills/topics/commands.md` between the `<!-- commands:start -->` and `<!-- commands:end -->` markers from the manifest of the build. It also writes `skills/commands.json`: the names of commands, options and error codes the usage report may carry, which the service syncs to accept only these names. `tests/manifest.test.mjs` fails when they are out of date.
- `skills/giftsofprometheus/SKILL.md`: the core of the agent skill. It ships in the npm package, prints with `giftsofprometheus skill` and installs with `npx skills add`; `skills/history.json` holds its hash per release (`pnpm skill-history`), which covers `SKILL.md` only.
- `skills/topics/<name>.md`: the topics of the skill, one per kind of task, read with `skill read` and found with `skill search` (`src/topics.ts`). They ship in the package and are read through the CLI, never installed next to `SKILL.md`. A topic has frontmatter (`name`, a one-line `summary`, `surfaces: cli, mcp` or one of them) and Markdown. Lines between `<!-- cli -->` and `<!-- /cli -->` are for the CLI only, between `<!-- mcp -->` and `<!-- /mcp -->` for the remote MCP server only; the rest serves both, so write it in terms of actions (passage search, a page), not commands; the summary and the title serve both too. A marker stands alone on its line without indent (an indented one is refused). Something that exists only in the CLI (its feedback, the skill and its personal topics, the command reference) stays in a CLI block or a CLI-only topic. The MCP server of the service keeps a copy of the MCP view of these topics, synced from a release of this repository: a change of a topic with `mcp` reaches MCP agents after that sync. `tests/topics.test.mjs` checks the format, that `SKILL.md` lists every topic, that the CLI view names no MCP tool and the MCP view no CLI command or CLI-only concept, that no rendering keeps a `<!--`, and that `SKILL.md` stays under 12 KB; a broken topic file fails `pnpm check`.
- `.claude-plugin/marketplace.json`: the Claude Code plugin marketplace entry for the skill.
- `server.json`: the listing of the remote MCP server `com.giftsofprometheus/talks` in the official MCP Registry. It is not part of the npm package. To change the listing, edit it, raise `version`, then `mcp-publisher login dns --domain giftsofprometheus.com --private-key "$(security find-generic-password -s mcp-registry-dns-key -w)"` and `mcp-publisher publish`. The key is in the owner's macOS Keychain; its public part is the `v=MCPv1` TXT record on the apex of giftsofprometheus.com (zone in `infra-dns`).
- `tests/`: `node --test` suites that run the built CLI against a local fake server. Tests never call the real service.
- `tests/golden.test.mjs`: the output of every command (stdout, stderr, exit code, the requests it sent) in JSON and in text against one fake service, compared with `tests/golden/snapshots.json`. A command of the manifest without a case fails it. A change that is meant to change output updates the snapshots with `GOLDEN_UPDATE=1 node --test tests/golden.test.mjs` after `pnpm build`, and the diff of the snapshots is reviewed as part of the change; a refactoring leaves them as they are.
- `tools/typescript-quality/`: the local Oxlint rule plugin and its self-test, copied from the main giftsofprometheus repository. Keep it in sync with that copy when the rules change.

## Commands

Use pnpm. `pnpm check` runs lint (oxlint with the quality plugin), formatting (oxfmt), the type check and build with tsrs, the quality-rule self-test and the tests; it must pass before a commit.

`unknown` is acceptable only at genuine boundaries (HTTP responses, JSON parsing, errors). Validate such values with zod before using them. A rule exception is an exact-file override in `oxlint.config.ts` with a comment explaining why.

## Rules

- The CLI calls only the public API prefixes listed in `publicApi` in `src/transport.ts`. Do not add internal service endpoints, admin routes or hosts other than the configured origin.
- The `User-Agent` stays `giftsofprometheus/<version>`: the service recognizes the CLI by this prefix when it names the device on the account page.
- Never log, print or include the stored session token in errors.
- The usage report (`src/telemetry.ts`) carries names only: the command path and option names come from the commander tree, never from what the user typed, and the error is a code, never a message: one of `TELEMETRY_ERRORS` or `SERVICE_ERRORS` (the service's API error codes, kept in step with it by hand), else `other`. A new field of the report needs the service's schema first, a README line and a test that no value leaks. The session goes only to `telemetryTarget(base)`.
- The output mode is chosen in this order: an explicit flag (`--json`, `--text`, `-o text|json`), then `GOP_OUTPUT`, then JSON when an agent runs the CLI (`detectAgent` in `src/output.ts`; `GOP_AGENT=0/1` turns the detection off or on) or stdout is not a terminal, else text. `doctor` shows the mode and the reason. Colour is only for a person in a terminal.
- In text mode a command prints text for a person through a renderer in `src/render.ts`; the renderer checks the shape with zod and falls back to indented JSON, so a service change never breaks a command. `request` stays JSON. Server text goes through `printable` before it reaches the terminal.
- JSON output is a contract for agents: one JSON document of data on stdout and nothing else; an error is one document on stderr, `{"error":{"message","status","code"?,"nextStep"?,"feedback"?}}`, and stdout stays empty. `status` is the HTTP status of the service's answer, or the exit code for an error of the CLI itself (`invalid_usage` has 2). `feedback` is a ready `feedback` command for the agent, only on failures of the CLI itself (`cliFailure` in `src/run.ts`: an exception of the CLI, an answer it cannot read, a 5xx without a code), never on an answer the service explains with a code or a 4xx, the network, a wait, a bad call or errors of `feedback` itself. `feedback` goes with the session when the user is signed in; the `feedback` topic keeps the user's data and project out of its text. `code` is the service's stable error code or the CLI's own (`invalid_usage`), and agents decide by it. Keep it stable.
- Exit codes say who acts next (`src/exit.ts`): 0 done, 1 failed, 2 a bad call (unknown command, option or value; the agent fixes it), 3 a person is needed (sign-in, a confirmation in the browser or in Telegram, consent to publish), 4 still waiting for a person (the output names the command that continues), 130 Ctrl-C. `EXIT_BY_CODE` maps error codes to exit codes; HTTP 401 gives 3. A check of an argument or an option before any request throws `UsageError` (exit 2). A result that needs a person, like `login --start`, prints its data and exits 3. `--no-fail` turns 1, 3 and 4 into 0.
- A command returns `{ data }` and never sets the exit code or the report itself: a search adds `results`, how many it found (a new search command gets a case in `tests/run.test.mjs`), a result that needs a person or is still waiting adds `exit`.
- A 401 of the service takes a person at a terminal through the sign-in, and then the whole command runs again, its changes included. This is safe only because the service checks the session before any side effect: a 401 after one would do the action twice. A command keeps to it too: nothing it does before a request that may answer 401 may be harmful to repeat, on this machine or on the service.
- Lists come one page per call: a list command adds `nextPage` to its JSON, the number of the next page from the `page` and `totalPages` of the service, or `null` on the last page and for a list the service does not page (`share list`); the text form ends with the ready command for the next page. Only a command whose purpose is the whole list reads every page. A new list command follows the same rule (`withNextPage` in `src/index.ts`).
- Commands that change the user's data (`favorites add/remove`, `profile update`) run only on an explicit command. Do not add side effects to read commands.
- An action that cannot be undone or that makes something public needs `--confirm` (`share delete`, `share publish`/`share visibility` to public; `--confirm-public` stays as a hidden older name, texts name `--confirm`); without it the CLI sends nothing and fails with `confirmation_required` or `public_consent_required`, exit 3. A command that uploads or replaces content (`share create/update`, `profile update`) takes `--dry-run`: the same code builds the body for the dry run and the real call and checks the limits the CLI knows, and the dry run prints `{dryRun:true, request:{method,path,body}, note}` without a request that changes data (long Markdown as its size and start; `note` says what only the service checks). A text argument or a `--file` that reads stdin takes `-`: it refuses a terminal, stops reading past the limit of the command and fails on empty input (exit 2).
- `--raw` prints the body of the service answer the result came from, as it came (`rawBody`, `keepRaw` in `src/transport.ts`); a result the CLI builds itself prints as JSON. A command that checks or reshapes an answer passes it through `keepRaw` (`checked(schema, answer)` does both). `tests/raw.test.mjs` runs every command that prints an answer with `--raw` against a fake service and compares stdout with the served body; a new command is added there or to its list of commands left out, with the reason.
- `send()` repeats a GET after a connection failure, a broken-off answer or a 502-504 of the proxy; any other method only when the request surely never reached the service (refused connection, unknown host, a 503 of the proxy), since the service may have acted on it. `request <path>` prints the answer as it came (no `agentView`).
- The client headers (`X-Client-Id`, `X-Skill-Tail`) are read from disk by the first request of a run and kept for the rest of it; a run without a request reads nothing and creates no `client.json`.
- `send()` reads the headers and the body in one scope: a body that breaks off, or that is not JSON on a success, is a `TransportError` (exit 1, no `feedback`), a body cut by a wait's deadline is `DeadlineReached` (exit 4), an empty body is `{}`. A command that wraps an error of `request()` keeps `TransportError` as it is.
- Locks go through `withLock`: the lock file holds the process id, a lock of a run that is gone or older than its stale time is taken over, and Ctrl-C releases the locks of the run. Read-modify-write of a state file that runs may share (`login.json`, `telegram.json`, `searches.json`, `guest-lists.json`) is done under its lock.
- A wait for a person never holds a lock while the person acts. It changes or removes its pending code or link (`login.json`, `telegram.json`) only through `changePending`: under a short lock and only while the file still holds the same request, so a newer `--start` or `connect` keeps its own. A wait with `--timeout` passes its deadline to the lock and to every request before it.
- recIds of lists this machine got without a session are kept in `guest-lists.json` (the last 50). The service refuses them for an account; `withList` repeats a call once without such a recId and says so in a hint. Any other `unknown_recommendation` stays an error.
- `searches.json` keeps the kind and the normalised query of the last 50 `talks search` and `ask` runs of 30 minutes, nothing else. A repeat (`repeated: true`) or a sixth fruitless search in a row (`fruitlessSearches`) gets a `Next:` hint to stop searching instead of the weak-search hint; the hint is not shown to a person in text mode, and a failure to read or write the file is no error.

## When a command changes

Update all of the following in the same change:

1. The command's `.description()`, arguments and options in `src/index.ts`. An option with a fixed set of values uses `.choices()`, a repeatable one the `collect` parser: the manifest reads both.
2. Its entry in `COMMAND_META` (`src/manifest.ts`): sign-in, examples, the README line.
3. `pnpm commands:docs`: regenerates the README commands table and the command reference of the skill. Never edit them between the markers by hand.
4. The topic of the skill that covers the command (`skills/topics/`), and `SKILL.md` only when the core loop changes; then `pnpm skill-history`.
5. `CHANGELOG.md`.
6. A test in `tests/`.

## Documentation

Do not hard-wrap prose in Markdown. Do not use emojis.

The README, the skill (`skills/`), the CHANGELOG, the comments in `src/` (they ship in `dist`) and every text the CLI prints (help, examples, hints, errors) are public and go to users and their agents. They carry no development context: no ADR or task ids (`GOP-…`), no links or paths into the private service repository, no notes on benchmarks, evals or release order. Say what the command does and what the user or agent should do; keep the why in the pull request.

The README is in Russian and also brings readers to the site. Keep it so:

- Every link to giftsofprometheus.com carries `utm_source=github&utm_medium=readme&utm_campaign=cli`.
- The conference and topic links in «Что есть в каталоге» point to the site's landing pages (`/events/<slug>`, `/topics/<slug>`). When the catalog gains a conference or the taxonomy changes, update them and check that each link opens a non-empty list.
- Do not state numbers about the catalog (talk counts): they go stale with every import.

## Releasing

1. Bump `version` in `package.json` and add a `CHANGELOG.md` section.
2. Commit, tag `vX.Y.Z` and push the tag. The `release` workflow runs the checks, creates a GitHub release with the package tarball attached and, when the `NPM_PUBLISH` repository variable is `true`, publishes to npm through Trusted Publishing (OIDC, no stored token; provenance is attached automatically). The trusted publisher on npmjs.com names this repository, `release.yml` and the `npm` environment.
3. Until the package is on npm, update the release URL in the README install section.
