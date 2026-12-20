---
name: setup
summary: Installing and updating the CLI and this skill, the doctor command, and the output mode.
surfaces: cli
---

# Setup and updates

## Installing

Run `command -v giftsofprometheus`. If it is missing, install it with `npm install -g @giftsofprometheus/cli` (Node.js 22.12 or newer), asking the user first unless they already asked you to set it up. Do not run the CLI through `npx`, `pnpm dlx` or `bunx`: one-off runs mix versions on one machine, and an older version drops what a newer one saved. If the install fails, give the user the command and https://github.com/giftsofprometheus/giftsofprometheus-cli#install, and stop.

Use only the CLI. Do not call the site's API with `curl`, `fetch` or a script, even for public data: the service refuses any client other than the site and the CLI with `cli_required`. For a path that no command covers, use `request` (topic `search`).

## doctor

`giftsofprometheus doctor` checks the setup:

- `reachable: false`: the service is unavailable; report it and stop.
- `authenticated: false`: `talks search`, `talks get` and onboarding still work. Sign in only when a command needs it (topic `sign-in`).
- `update.available: true`, a skill in `skills` with `status: "outdated"`, or a line starting with `Update:` on stderr of any command: tell the user in one line and offer to update. Run `update.command` or `giftsofprometheus skill update` only after they agree, then continue the task. A skill with `status: "modified"` was edited by hand: do not offer to replace it.
- `skill read` or another command this skill names is unknown, or an option it names gives `unknown option`: the installed CLI is older than this skill. Offer `update.command` and run it after the user agrees.

## Output mode

The CLI prints JSON when an agent runs it or when its output goes to a pipe; a person in a terminal gets text. `doctor` shows the mode and why in `output`. If it says `text`, pass `--json` to every command or set `GOP_OUTPUT=json`. `--raw` prints the answer of the service as it came, without `next` and the shaping of the CLI.
