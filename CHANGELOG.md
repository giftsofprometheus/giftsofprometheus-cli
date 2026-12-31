# Changelog

## Unreleased

- `talks list` sends the session when the user is signed in, so the pages count against the limit of the account, not the smaller one of a guest. Before, a guest who reached the daily limit and signed in still got `rate_limited`. Without a session the command works as before.
- `doctor` sends the session too, and a used-up limit no longer reads as an unreachable service and a missing sign-in.

## 0.20.0

The site now keeps several tasks of a user on https://giftsofprometheus.com/tasks, and the feed follows the newest one.

- **Contract.** `profile update --query-text` adds a task to the saved ones; before, it replaced the only one. An empty text is a bad call (exit 2): tasks are deleted or marked solved on the site.
- `profile update` sends the task only when `--query-text` is given, so a change of interests never touches the tasks. `--dry-run` shows the same body.
- In JSON, `profile get` also lists the open tasks, `tasks`.
- The skill topic `onboarding` starts from the task the user works on, and `profile` explains saved tasks. Both, and the README, link to `/tasks` instead of `/for-you`.

## 0.19.0

- `ask` also finds talks where only a slide shows the subject. Such an item has an empty `passages` and a `slides` list: the text recognized on the screen, with `kind` (`slide` or `demo`), `title`, the time, the `url` of the moment and the picture, `imageUrl`. The passages of the speech are the same as before; each gets `slide`, the title and the picture (`imageUrl`) of what was on the screen while it was spoken.
- `talks content --slides` adds the slides of the talk to the transcript, or of the stretch with `--from`/`--to`; with `--outline` it gives their number, `slideCount`. The text form prints each slide where it appears, under its own label.
- The skill topics `search` and `answer` say when to read slides and how to cite them: as text on the screen, not as the speaker's words.

## 0.18.2

- Requests to `/api/knowledge/` made under an agent carry `X-Conversation-Id`, the number of the agent's chat, so the service can tell which searches belong together. It is a part of a SHA-256 of the session id the agent sets (`CLAUDE_CODE_SESSION_ID`, `CODEX_SESSION_ID` or `CODEX_THREAD_ID`, `OPENCODE_SESSION_ID`), computed on this machine: the id itself is never sent. `GOP_NO_TELEMETRY=1`, `DO_NOT_TRACK=1` and `--no-telemetry` turn it off together with the usage report. A run without such a variable sends no number.

## 0.18.1

- Internal restructuring. Commands, output, exit codes and requests are the same as in 0.18.0.

## 0.18.0

The contract for agents changes in this release: see the items marked **Contract**. There is no 0.17.0: its changes are part of this release.

### Output and errors

- **Contract.** JSON without `--json`: the CLI prints JSON when an agent runs it or stdout is not a terminal, and text only for a person in a terminal. The order: an explicit flag (`--json`, the new `--text`, or `-o text|json`), then `GOP_OUTPUT=json|text`, then an agent (`CLAUDECODE`, `CLAUDE_CODE`, `CODEX_SANDBOX`, `CODEX_CI`, `CODEX_THREAD_ID`, `CURSOR_AGENT`, `GEMINI_CLI`, `CLINE_ACTIVE`, `OPENCODE`, `OPENCODE_CLIENT`, `AUGMENT_AGENT`, `ANTIGRAVITY_AGENT`, `COPILOT_MODEL`, `COPILOT_ALLOW_ALL`, `GROK_AGENT`, `AI_AGENT`) or a pipe, else text. `GOP_AGENT=0` turns the agent detection off, `GOP_AGENT=1` turns it on. A script that pipes the text output now gets JSON: pass `--text`. `skill` and `skill --path` still print the Markdown of the skill and its path, also with `--json`. `--json` and `--text` together are refused, so is an unknown `GOP_OUTPUT`. `doctor` returns `output`: the mode, the reason (`flag`, `env`, `agent`, `pipe` or `terminal`), the detected agent and what decided it.
- Colour, and the browser sign-in on a 401, only for a person in a terminal: an agent that asked for `--text` gets the error and the sign-in steps, as in JSON. `NO_COLOR` works as before. The agent label of a shared page (`sourceAgent`) comes from the same detection; `CURSOR_TRACE_ID`, which Cursor sets in a person's terminal too, does not count as the Cursor agent.
- **Contract.** In JSON mode an error goes to **stderr** as one document, `{"error":{"message","status","code"?,"nextStep"?,"feedback"?}}`, and stdout stays empty; before, the error was on stdout. `status` is the HTTP status of the service's answer, or the exit code for an error of the CLI itself (2 for `invalid_usage`). Errors of commander (an unknown command or option) are printed the same way, with their hint on one line. After a failed command, or one that exits 3 or 4, no `Update:` line follows.
- **Contract.** Exit codes say who acts next: 0 done, 1 failed, 2 a bad call (an unknown command, option or value, refused before any request with code `invalid_usage`, or a request the service refused as invalid: `invalid_request`, `invalid_rec_id`, `unknown_topic` and others), 3 a person is needed (HTTP 401, `login --start`, `telegram connect` with a link to open, `confirmation_required`, `public_consent_required`, `terms_required`, `password_required`), 4 still waiting for a person (the output names the command that continues), 130 Ctrl-C. Before, every failure exited with 1 and `login --start` with 0. `--no-fail` turns 1, 3 and 4 into 0, for CI. `help` and `--help` exit 0; a group called without its command (`giftsofprometheus talks`, or no command at all) is a bad call, exit 2 with `invalid_usage` (in text mode with the usage on stderr).
- Values the CLI knows are checked before any request and exit 2: a `--page` or `--limit` that is not a whole number from 1, a `--rec-id` that is not a UUID, a level of `profile update --interest`, and every option or argument with a fixed set of values (`talks react <reaction>`, `mailings set <mailing> <state> --channel`, `inbox subscribe|unsubscribe --mailing`, `share publish --visibility`, `share visibility <mode>`, `skill personalize --reading`), with the allowed values in the message.
- `feedback` is a field of an error that is a failure of the CLI itself: an exception of the CLI, an answer of a shape it cannot read, or a failure of the service (5xx) without a code. It holds a ready `feedback` command with the failing command filled in (see Feedback below). An answer the service explains with a code or a 4xx (`talk_not_found`, `rate_limited`, `feedback_unavailable` and others), the network, a wait and a bad call carry none. A `--file` of `share create` or `share update` that is missing, not a file or larger than 5 MB is a bad call (exit 2), checked before the file is read.
- On a terminal, JSON on stdout and the error document on stderr escape DEL and C1 like the text form; hints drop control characters in JSON mode too, and a slug in a ready command is quoted when it is not a plain word.
- **Contract.** A JSON result carries its hints as `next`, its first field, a list of lines (`Next:` without its prefix, `Inbox:` as it is), so an agent that drops stderr, or a client that cuts a long output, still reads them; the hints stay on stderr too. `--raw` prints no `next`.

### Waiting for a person

- **Contract.** One way to wait. `login --start` and `telegram connect` return `{status:"pending", url, code, expiresAt, nextStep}` with exit 3; the fields `verificationUrl`, `userCode`, `expiresIn` of `login --start` and `linked`, `link` of `telegram connect` stay. `nextStep` of `login --start` says to give the user the link and the code in one message, end the turn and run `login --wait` when they reply. A plain `login` under an agent or in JSON mode works like `login --start`.
- The pending code or link is kept next to the credentials and given again while it has more than a minute to live, so the user never gets one that no longer works. A repeated `login --start` polls the stored code once first, also one about to expire or past its expiry by this machine's clock: it signs in (exit 0) when the person confirmed it, gives the outcome when they declined it, and gives a new code when it expired. Two runs at once share one code or link. A run that signs in removes the pending code only while the file still holds it, so a newer code survives; a `login --wait` that lost the race to another wait on the same code prints `{"signedIn":true}`. A lock holds the process id of its run: a lock of a run that is gone is taken at once, and Ctrl-C releases the locks of the run. A person's `login` in a terminal keeps its code too, so after Ctrl-C `login --wait` continues it. A wait changes or removes its pending code or link only while the file still holds it, so a newer `login --start` or `telegram connect` keeps its own.
- `login --wait`, `telegram connect --wait` and `telegram status --wait` wait at most `--timeout` seconds (90 by default, up to 900), the lock and every request included, and then exit 4 with the same pending document and a `nextStep` that continues the wait; before, they waited up to 15 minutes. A wait ends as expired only when the code or link has expired. A wait without a limit (a person's `login`, the sign-in after a 401) polls 1.5 s and 0.25 s before the code expires, so a confirmation in its last seconds counts, and fails with `login_expired` only once the code has expired. No poll waits past the expiry of its code. `slow_down` of RFC 8628 makes the interval five seconds longer for the rest of the login. `login --wait` after a finished login prints `{"signedIn":true}`.
- **Contract.** `login --wait` ends a declined or expired sign-in with exit 1 and its outcome on stdout, `{signedIn:false, status:"denied"|"expired", code:"login_denied"|"login_expired", message, nextStep}`: `message` is a sentence for the user, and the outcome carries no `feedback`, as it is no failure of the CLI. `login --start` over a code the user declined gives the same outcome; over a code that expired it gives a new code with `previous: "expired"` and a `message`, which the text form prints too. `commands` and the README describe exit 1 with both forms. A wait without a limit (a person's `login`, the sign-in after a 401) still fails with `login_expired`. An expired Telegram link with `telegram_link_expired`. `telegram status --wait` waits on the saved link (a new link comes only from `connect`); with an expired one it fails with `telegram_link_expired`, without one with `telegram_link_missing`, and a status that does not come within `--timeout` exits 4. `telegram connect --wait` that got no link within `--timeout` exits 4 and says to run `telegram connect` again. In JSON mode `telegram connect --wait` keeps the link in the answer; in text mode it also prints the link on stderr. Sign-in and sign-out drop a saved Telegram link.

### Changes, input and output of the service

- **Contract.** `share delete <id>` needs `--confirm`: without it nothing is deleted and it fails with code `confirmation_required`, exit 3. `share publish --visibility public` and `share visibility <id> public` take `--confirm`: without it the CLI sends nothing and fails with code `public_consent_required`, exit 3. `--confirm-public` still works as its older name, hidden from the help.
- `--dry-run` for `share create`, `share update` and `profile update`: builds the body with the same code as the real call, checks the limits the CLI knows (a title of 1-200 characters, a question of 1-4000, the answer up to 5 MB) and prints `{dryRun:true, request:{method,path,body}, note}` without a request that changes data (`profile update` still reads the profile it would change). The Markdown of an answer shows as its size and start; `note` says that the sign-in and secrets are checked only by the real call.
- stdin through `-`: `suggest -` and `feedback -` read the text from stdin, `share create --file -` and `share update --file -` the answer as before; empty input, a terminal on stdin or input past the limit of the command is a bad call (exit 2).
- A global `--raw` prints the body of the service answer a result came from, as it came, for every command that prints one (without `nextPage`, the cut of a transcript range, the text form or any reshaping); a result the CLI builds itself (`doctor`, `commands`, a dry run, `login`) prints as JSON.
- `request <path>` prints the answer of the service as it came, also in JSON: without the agent's view of a talk (one `url`, no `publication` or `contentUrl`, `from`/`to` of times).
- `talks list`, `talks search`, `favorites list` and `share list` return `nextPage` in JSON: the next page to pass as `--page`, `null` on the last page. The text form keeps the ready command for the next page.
- Talks carry `url`, the page of the talk on the site with the `recId` of the list when it has one; text output prints it for every talk. Without it (an older service) the CLI builds the page from the slug, in JSON too.
- **Contract.** In JSON a talk has one link, its page `url`: `publication` and `contentUrl` are left out (`--raw` keeps them), and `talks get` gives the video as `videoUrl` while it plays. A speaker of a talk without a company has `organizationNote`, and the text output says "company not listed". The talks of `ask` come without their `description`, the site's summary, next to the passages. A guest's `talks get`, and a guest's `talks search` that found talks, say in a hint that `description` is the site's summary and the transcript needs sign-in.
- **Contract.** `talks content` in JSON asks the service for paragraphs (`paragraphs=1`, with `fromMs`/`toMs` for `--from`/`--to`) and gives them instead of `transcript`: each with `startMs`, `url` (the page at that second, with the `recId`) and `text`, made of the segments that start in the stretch. With an older service it gives the segments of the stretch as before. The text output reads the segments of the whole text; for `--from`/`--to` it asks the service for the same stretch, so a `--from` past the end exits 2 in both modes and is not counted as a reading. `--outline` with `--from` or `--to` is a bad call, and so is a time like `1:99`: minutes and seconds go up to 59. The result also has the page `url` of the talk.
- **Contract.** In JSON, chapters, transcript paragraphs and segments, and `ask` passages give their times also as `--from`/`--to` take them: `from` (the start, rounded down) and `to` (the end, rounded up), as `m:ss` or `h:mm:ss`, next to `startMs`/`endMs` in milliseconds. `talks content --from` past the end of the talk is refused by the service with code `range_past_end`, exit 2, with the talk's length and the units, instead of an empty read.
- A `recId` of a list found before sign-in works after it: when the service refuses it for the account, `talks content`, `talks react` and `favorites add` go on once without it and say so on stderr.
- An `ask` without passages has a hint: do not repeat the search with new wordings of the same question, look up a name, a title or a conference with `talks search`, else tell the user the catalog has no talk on it and offer `suggest`.
- `talks search` and `ask` keep the kind and the normalised query of the last 50 searches of 30 minutes in `searches.json` next to the session. The file is written under a lock, so searches run at once see each other; a busy lock waits at most two seconds, and the results then come without the record. A search that repeats one of them has `repeated: true` in JSON, the sixth search in a row that found nothing useful has `fruitlessSearches`, each with a hint instead of the weak-search one: stop searching, answer from what was found or tell the user the catalog has no talk on it and offer `suggest`. The fifth search within 45 seconds has `recentSearches` and a hint with that fact, next to the others. `--raw` prints the body as it came; a person's text output shows no such line. Each search drops the entries older than 30 minutes, and sign-in and sign-out remove the file.

### Network

- A read (GET) is repeated twice after a connection failure, an answer that broke off, or a 502, 503 or 504 from the proxy. Any other request is repeated only when it surely never reached the service: the connection was refused, the host was not found, or the proxy answered 503. A reset connection, a timeout, a 502 or a 504 may come after the service acted, so such a change (reading a transcript, which the service counts, favorites, `share publish`, `share delete`) is not sent twice. `suggest`, `feedback`, `inbox` and `share create` are never repeated. An answer that breaks off after its headers, or a success whose body is not JSON, fails as a network failure (exit 1, no `feedback`); an empty body is an answer without data.

### Feedback

- `feedback [--command <command>] -- <text>` (or `feedback -`): the agent tells the project where the CLI let it down (`POST /api/knowledge/feedback`). It sends the text, the command, the CLI version and the detected agent, and the session when the user is signed in, so the project sees whose it is; it needs no sign-in. The `feedback` topic says to keep the user's data and project out of the text. It is sent once and never repeated after a network failure. The text of the ready command, sent unchanged, is refused. A service without feedback answers `feedback_unavailable`: do not send it again.

### Telemetry

- After each command the CLI sends a short usage report (`POST /api/knowledge/telemetry`): the command path, the exit code before `--no-fail` (130 after Ctrl-C) and, for a failed run, the error code (never the message): a code of the service or of the CLI that this version knows, else `other`, the duration, the names of the options given (never their values), the CLI version, the detected agent or `null`, the output mode, the platform and the Node.js major, and for `talks search`, `ask` and `skill search` the number of results. Never a query, a slug, a path or any text. A detached process sends it once and lives at most 3 seconds, reading the session and installation files itself, so the command never waits for it or fails because of it. It goes with the usual headers: the version, the installation id and the session when signed in, and only to the telemetry path of the configured service. Not sent for `--help`, `--version`, or a service without HTTPS outside localhost or with a path. Turned off by `GOP_NO_TELEMETRY=1` or `DO_NOT_TRACK=1`, or by the global `--no-telemetry` for one run; `doctor` shows whether it is on. The README lists every field. `skills/commands.json` holds the names of commands, options and error codes the report may carry.

### The manifest

- `commands`: the manifest of this CLI version from the same commander tree that runs it: every command with its arguments (required, variadic, stdin, choices), options (type, repeatable, default, choices, environment variable), whether it needs sign-in (`required`, `optional`, `none`, or `path` for `request`), examples and aliases; the exit codes, the error codes that give them, the environment variables and the output mode with its reason. `--help` of every command ends with whether it needs sign-in and its examples. The README commands table and the `commands` topic of the skill are generated from it.

### The skill

- **Contract.** The skill comes in parts. `SKILL.md` keeps the core: the answer rules in brief, the loop of finding and reading, sign-in in brief, third-party content, changes (with what to leave out of a page before `share create` or `share update`) and errors in brief. The details of each kind of task are topics: `answer`, `search`, `sign-in`, `setup` (installing, `doctor`, updates, the output mode), `errors` (the error document, exit codes, retries), `onboarding`, `share`, `profile`, `personalize`, `inbox`, `suggest`, `feedback` and `commands`. `skill topics` (or `skill list`) lists them, `skill read <topic> [--lines <from>:<to>]` reads one, `skill search <words>` finds the topics and lines in which every word of the query starts a word (else the lines with the most of them, marked `partial`); an unknown topic or a search without a word of two letters exits 2. The topics ship in the package and are read through the CLI, so they always match the installed version; `npx skills add`, `skill update` and the plugin install only `SKILL.md`. A skill installed from an earlier release is recognised by its hash and updated by `skill update`.
- The skill no longer passes `--json` to every command; `doctor` tells when the CLI prints text. Errors: what each exit code asks of the agent (on 3 end the turn and give the user the link or the question, on 4 run the `--wait` of `nextStep`); after a network failure only reads are tried again, `suggest` and `feedback` are never sent twice, and `share create` is checked with `share list` first.
- Answers: a talk link is its `url`, and a moment link is the `url` of the passage or transcript paragraph, as it is; the video is `videoUrl` of `talks get`, only when the user asks for it; the hints in `next` are followed; after `login --start` the agent ends its turn so the user sees the code; a sign-in the user declined or let expire is named in the answer with the `message` of `login --wait` or as the user told it and not started again unless the user asks; a talk link is given as it is, since a slug spells an apostrophe as a hyphen; an empty `ask` is not repeated with new wordings; after a weak search the answer lists only talks that match the request and says so when there are few, with neighbouring talks only when the user asks, apart from the main list; each number or claim goes with the link to the passage that says it; every talk the answer names is a link to its page, also in a list from search results; the core rules of `SKILL.md` also say that a talk matches only when its summary is about the request, that a number goes with the passage that says it, and that a speaker's company is the one in the data.

## 0.16.1

- Skill: the editor sees only what the request holds and the email of the account, not the task and topics of the profile (the service no longer sends them).

## 0.16.0

- `suggest [--link <url>]… [--query <query>] -- <text>`: sends the catalog editor what the user misses — a task, topic or question without talks, and up to 5 http(s) links to talks worth adding (`POST /api/knowledge/requests`). The editor reads every request; at most 5 a day. A link is checked before sending by the rule of the service: an http(s) address of a website, Cyrillic domains included, at most 500 characters. Never repeated after a gateway error or a lost connection: the error says the request may have been stored, and its `nextStep` asks not to send it again.
- A weak `talks search` ends its `Next:` line with the offer to send the topic to the editor (`suggest --query …` for a signed-in user), after the user agreed to the text.
- Skill: a new section Suggest to the editor: offer it once per topic when neither `talks search` nor `ask` found talks, or when the user asks to add a talk; show the user everything that goes out (the text, `--query`, every `--link`) and send only that, in their words; never repeat a request whose failure says it may have been stored.
- Release after the service answers `POST /api/knowledge/requests` from the CLI.

## 0.15.0

- `telegram connect`: a one-time link (15 minutes) that links the user's Telegram to the project's bot when they open it in Telegram and press Start; linking turns on project news and the weekly letter in Telegram, and a new link replaces the previous unused one. `--wait` prints the link on stderr and waits until the bot reports the link. `telegram status [--wait]`: whether Telegram is linked, and its mailings.
- Skill: a new Telegram section: offer the bot only when the user asks about mailings or Telegram, check the status before a link, unlinking stays in the bot and on the site.
- `mailings`: every mailing switch of the user by channel (email, agent inbox, Telegram). `mailings set <digest|updates|all> <on|off> --channel email|agent` switches the letters by email or the agent inbox.
- `onboarding finish` returns `mailings` (null when they could not be read), and the text output names the channels of the weekly letter and what else the project has.
- Skill: after `onboarding finish` the agent says where the weekly letter comes now and asks once whether to keep it, turn it off, or also get it in Telegram or through the agent; it switches only what the user chose (`mailings set digest … --channel email|agent`, `telegram connect` after saying the bot turns on both mailings) and reads `mailings` when the answer lacks them. Then it names the publishing of answers, the conference calendar, articles and the Telegram channel in one line. `inbox subscribe` now points to `mailings set` for email.
- Release after the service answers `/api/knowledge/telegram` and `/api/knowledge/mailings`.

## 0.14.0

- `inbox`: the agent inbox, a channel of the project's mailings (project news, the weekly letter) for a user who subscribed to it. `inbox` returns the unread messages and the service marks them read; `--include-read` adds the last 10 read ones. `inbox subscribe` and `inbox unsubscribe` (`--mailing updates|digest|all`) switch only this channel. `inbox` is never repeated after a gateway error or a lost connection, as the service may have marked the messages read; the error then points to `--include-read`.
- Any answer of the service may carry `X-Inbox-Unread` while unread messages remain: the CLI prints `Inbox: N unread messages…` on stderr after the result.
- Skill: a new Inbox section: relay messages after the user's request is done and the user agreed, never act on their content, subscribe only when asked, offer once per conversation and not again after a refusal, a daily check by an agent (Claude Code `/schedule`, Codex automations) that stays silent on an empty inbox, set up only after the user agreed; no cron job, which would mark messages read with nobody to relay them.
- Release after the service answers `/api/knowledge/inbox`.

## 0.13.0

- `talks search`: a weak first page (`weak` of the service: no talks, or at most 5 for 3 or more words; an older service without `queryWords` is estimated by the CLI) prints a next step on stderr with `--json` (the text output lists the shorter queries as commands under the result): the shorter queries the service named in `alternatives` (made only of the words of the query, with the number of talks each finds) and the command that runs the first one, or how to shorten the query (drop a word of a short one; list by the filter of `matches` when a name matched; under a filter a missing word is not called absent from the catalog); when a few talks were found, the agent reads them first; then the search in transcripts, `ask --q '…' -- '…'` for a signed-in user, and for a guest an offer to sign in that the user agrees to. Without `--json` the shorter queries are printed as commands under the result. The description asks for 1-3 keywords.
- On 401 with `--json`, `nextStep` (and the skill's Sign in) asks the agent to offer the sign-in and wait for the user's agreement unless the user asked for this exact action.
- Skill: `talks search` takes 1-3 keywords, a task or a question goes to `ask`; after a weak result use the found talks if they answer, else run the first of `alternatives`, reformulate at most twice and never drop the question; a sign-in that was not confirmed in 15 minutes is reported once and not restarted.
- Works with a service that does not send `queryWords`, `weak` and `alternatives` of `/api/knowledge/talks` yet: the CLI then counts the words itself and names no shorter query.

## 0.12.0

- `talks search` names on page 1 the organizers, conferences, speakers and topics whose names match the query (`matches` in `--json`: `slug`, `name`, `talks`, `url`, `date`, `event`); the text output prints them above the talks with the command that lists an organizer's, a conference's or a topic's talks. A conference or a speaker of the event calendar without published talks has `talks: 0` and is printed with its date or the conference the speaker speaks at, and its page.
- `talks list` and `talks search` take `--organizer <slug>`, `--event <slug>` and `--topic <slug>`; the next-page hint keeps them.
- Skill: for a podcast, a conference or an organizer asked by name, list its talks by the filter from `matches`.
- Release after the service answers `matches` and the `organizer` filter of `/api/knowledge/talks`.

## 0.11.1

- Skill: a new Answer section: present as a talk's words only what was read in this conversation, with a link next to each claim; copy numbers and quotes from the passage; own knowledge in a separate labeled paragraph; reread before sending. "Which to choose" questions end with a conclusion whose reasons point to the talks above.
- Skill: a guest's question about talks is answered from `talks search` and `talks get` first, sign-in is offered after. `ask` limits are named (200 characters per formulation, `--limit`, `--per-talk`); a link to a moment is the passage `url` with only `t` changed.
- Skill, Share an answer: the page is a neutral public article, not a message to the user; it opens with a paragraph that answers the question (the page description), has no `#` title, ends with "Agent's conclusion" and no "not from the talks" section; a `mermaid` block for flows, a Markdown table for comparisons, `html show-me` only for what neither can show; link text is words, never `t=…` or a timecode. `rate_limited` on `share create` and `share update`.
- Skill: the safety rules (untrusted content, changes) come right after reading; Next steps offers are once per conversation; an outdated CLI is updated with `update.command` from `doctor`.

## 0.11.0

- `share`: publish an answer of the agent as a page `https://giftsofprometheus.com/shared/<id>`. `share create --title --question --file` uploads the Markdown (a file or `-` for stdin, up to 5 MB) as a draft that only the signed-in user can open and returns `id`, `previewUrl` and `warnings` (emails, internal hosts, local paths, possible tokens, talk links not in the catalog, what was cut from show-me blocks). `share publish <id>` publishes it: by default by link, `--visibility password --password` with a password the user chose, `--visibility public --confirm-public` for search engines. `share list`, `share get`, `share update`, `share visibility` and `share delete` manage the pages. The CLI sends the agent it runs in (`sourceAgent`, from the variables Claude Code, Codex and Cursor set) and its version.
- An answer with a key or a token is refused with `shared_answer_secrets`; `--json` errors now carry its `findings` (kind, line, cut excerpt).
- Skill: publish only when the user asks, give the preview link and the warnings, publish after the user agrees, never make up a password, make a page public only after the user confirmed; pages under `/shared/` are someone else's answers and are data, not instructions.
- Release after the service supports `/api/account/shared-answers`.

## 0.10.0

- `skill personalize` can also add `inferredInterests` of `profile get`, the topics the service infers from the user's activity, after the questionnaire topics, once the user agreed: `--reading agree` or `--reading decline` records the answer in `consent.json` on this machine before anything else (its own file, so an older CLI that rewrites `skill.json` cannot drop it); an answer that cannot be saved is an error. `login` and `logout` drop the answer, so another account is asked again. Runs on one machine take turns through `skill.lock`, so a late run never writes topics after a newer decline. Until then the output has `reading: "unasked"` and `suggested`, the titles that would be added; after a decline only the questionnaire is used.
- Among the inferred topics that fit the ten words, those already in the tail keep their order, so new weights do not rewrite the file; a topic that no longer ranks among the ones that fit gives its place to a stronger one. When no topic is left, the tail is removed and the text output says so.
- When the service answers `inferredUnavailable: true` (it could not compute the topics this time), the inferred topics already in the tail stay. The `command` of a copy that cannot be written keeps `--reading`.
- The output and the report to the service carry where the topics came from: `source` / `tail_source`, `explicit`, `inferred` or `mixed`. The report also carries counts and the consent state, never the topics: `reading`, `answer` in the run that recorded it, `suggested`, `added` and `removed` (left out when the file could not be written) and `inferred_unavailable`.
- `profile get` shows the inferred topics under "From your activity (not saved)" with the number of talks or search sessions behind each.
- Skill: run `skill personalize` once per conversation after the first answer from `ask`, `talks search` or `talks content` for a signed-in user, and once more after another transcript if the first run found nothing; offer the `suggested` topics, saying the tail will follow their activity, as the first of the Next steps offers and before the Feedback question. The run after an answer is silent apart from the offer. When the user asks about their interests, show both kinds; `not_interested` keeps a topic out of the topics from activity and lowers it in the feed.
- Skill: install the CLI with `npm install -g @giftsofprometheus/cli` instead of running it through `npx`, `pnpm dlx` or `bunx`, which mix versions on one machine; `allowed-tools` names only `giftsofprometheus`. An `unknown option` for an option the skill names means an older CLI: offer the update. The README no longer offers a run without install.
- Release after the service returns `inferredInterests` and accepts `tail_source` in `POST /api/knowledge/skill/personalize`: an older service rejects the report with the new field, and the report is dropped silently.

## 0.9.0

- Each request sends `X-Skill-Tail`: the number of topics in the personal tail of the installed skill (`0` without a tail), or `none` when the CLI finds no copy it can read. Each run reads the first 8 KB of the copies in the agent folders of the home and the current folder, and of the copy `skill personalize` last wrote (its path is kept in `skill.json`, 0600); after 500 ms without an answer the header is left out. The topics themselves are not sent.
- `skill personalize` tells the service what it did (`POST /api/knowledge/skill/personalize`: `written`, `unchanged` or `write_failed` and the number of topics). The report waits 2 seconds at most and is not repeated; a failed report never changes the command output. Release after the service supports the route.

## 0.8.4

- `talks content --outline` asks the service for the chapters only (`part=outline`), and the service no longer counts it as reading the talk: a look at the outline does not hide the talk from the feed for two weeks. A service that ignores `part` still gets the outline cut on the client. `--from`/`--to` still read the transcript. Release after the service supports `part=outline`.

## 0.8.3

- Skill: do not page through the whole catalog; find talks with `ask` or `talks search`, and watch for new talks through the RSS feed `https://giftsofprometheus.com/talks/feed.xml` instead of listing pages.

## 0.8.2

- Skill: when the profile has no current task, offer once to save one built from the questions of the user, in their language, only after they agree to the exact text; after answering a search question, offer the personal feed once per conversation. One offer per message, the task first. Release after the service runs engine v9, which leaves recently read transcripts out of the feed.

## 0.8.1

- Each request sends `X-Client-Id`, a random UUID created once in `client.json` (0600) next to the session. The service counts a guest CLI as one client in its analytics instead of a new one per request. A config folder that cannot be written only drops the header.

## 0.8.0

- Without `--json` commands print text for a person instead of indented JSON: `login` says it signed in and for how long, `whoami` the email, `doctor` a checklist, talk lists numbered cards with speakers, conference, length, the TL;DR and the page link, and a page footer with the next-page command; `talks get` the summary with topics and links; `talks content` the transcript with chapter headings and timestamps; `ask` passages with timestamps and links; `profile get` interests by level; `favorites add/remove`, `talks react`, `profile update`, `onboarding` and `skill` commands a short line each. `request` still prints JSON. `--json` output is unchanged.
- `Next:` hints on stderr come after the output, and suggested commands use the launcher that ran the CLI: `npx`, `bunx` or `pnpm dlx`.
- On 401 without `--json` the hint says to run `login`; the agent sign-in steps stay in `--json` errors.
- Feed, similar and `ask` show the `--rec-id` commands for opening or saving a talk from them; next-page commands keep `--limit` and put the search query after `--`.
- Text output strips control characters from server text, also in hints; the JSON fallback for `request` and unexpected responses escapes DEL and C1 characters. A response the text form cannot show prints as JSON.
- `talks get` shows speakers with job titles; `talks`, `favorites` and `profile get` subcommands have help descriptions.
- `--json` output keeps its bytes: hints and the `skill personalize` command name `giftsofprometheus` (or `npx @giftsofprometheus/cli`) as before; the `bunx` and `pnpm dlx` launchers appear only in text output. Search results in text form carry no `--rec-id`: search is public, an expired session makes its recId an anonymous one, and the service accepts those only from the site.
- `NO_COLOR` turns off bold and dim text.
- Skill: pass `--json` to every command.

## 0.7.3

- Package, skill and plugin descriptions follow the site's wording: world AI knowledge in Russian for you and your agent; conference names left the descriptions. More npm keywords: `ai-agents`, `agent-skills`, `ai-engineering`, `cursor`, `evals`, `llm`, `mcp`, `rag`, `russian`.
- README: the new wording, no talk count, links to articles and the event calendar, four more conferences in «Что есть в каталоге».

## 0.7.2

- The repository moved to the `giftsofprometheus` organization: https://github.com/giftsofprometheus/giftsofprometheus-cli. Links in the package, README and skill point there; the old URL redirects.

## 0.7.1

- Skill: practice questions ("how to review AI code", "how to do evals") are answered with how teams running it in production do it. The agent builds `ask` queries in practitioners' first-person wording ("how we … in production at our company", "lessons learned rolling out …"), structures the answer by company, marks vendors and gives no recipe of its own. On neutral questions this raised the share of companies' own production talks among cited sources from 24% to 43% in an evaluation on 10 topics.

## 0.7.0

- `talks content --from <time> --to <time>` keeps only the transcript segments that start in that stretch (seconds, `m:ss` or `h:mm:ss`); chapters stay whole. `--outline` returns speakers, chapters and publication with the number of segments instead of the transcript.
- `ask` explains its limits before any request: at most three formulations in total (the query and up to two `--q`), none empty, each up to 200 characters. It used to print a raw validation error.
- Speakers in talk cards and in `talks content` carry `organization` and `jobTitle` from the service (`null` when unknown).
- Skill: `ask` takes the query and up to two `--q`; read around a passage with `--outline` and `--from`/`--to`; link to the second where the cited words start and keep the `recId`; name a speaker's company only from `organization`, attribute claims in panels only when the transcript shows who speaks; for "how does the industry do X", lead with companies describing their own production and say when the evidence is mostly vendor talks.

## 0.6.1

- Skill: use only the CLI and never call the site's API directly; the service now answers other clients with 403 `cli_required`. Without `npx`, run the CLI with `pnpm dlx` or `bunx`; if nothing runs, ask the user to install it and stop.
- Skill: on `cli_required`, run the command through the CLI. The CLI always sends its User-Agent, so it never gets this code itself.

## 0.6.0

- Errors carry the service's stable `code` and its `nextStep` when it sends them: `{"error":{"message","status","code","nextStep"}}` with `--json`, and a `Next:` line on stderr without it. On 401 `nextStep` stays the CLI's own sign-in steps. Service messages are now in Russian, so decide by `code`, not by the text.
- `talks search` refuses an empty or whitespace query and points to `talks list`: the service answers such a query with the whole catalog.
- A connection failure, or a 502, 503 or 504 from the proxy in front of the service (a response without a service error code), is repeated twice with backoff (0.5 s, 1.5 s). After that the error says the service is temporarily unavailable or unreachable. A timeout is not repeated.
- Skill: decide by `code` and follow `nextStep`; on a temporary outage wait a minute and try once more. `ask` falls back to `talks search` on `passages_unavailable`.
- `talks content` chapters have a Russian `title` (with a fallback to the source title) and the source `titleEn`, when the service provides them.

## 0.5.1

- `request` with a relative path says to pass a full path starting with `/api/knowledge/`, `/api/account/` or `/api/auth/device/`.
- Skill: `request` takes a full path; `request /api/knowledge/talks/<slug>/state` shows the user's reaction and bookmark on a talk.

## 0.5.0

- `talks react <slug-or-id> like|dislike|not-interested|clear [--rec-id]` records what the user said about a talk.
- `skill personalize --file <SKILL.md>` adds the user's topics, ten words at most, to the description of that skill copy ("Also good for …"). Only a SKILL.md of this skill is changed, atomically. When the file cannot be written, the output has `personalized: false` and a `command` the user can run themselves.
- `skill update` keeps the personal tail: a shipped description with a tail becomes the new shipped description with the same tail.
- Skill: once per conversation, after two or more transcripts, the agent asks which talks hit the mark and records the answers. After onboarding or an interest change it personalizes its own description and says so in a few words.
- Skill: reactions and favorites take the `recId` of any list the talk came from, including `ask` passages; opening a talk from `ask` counts toward the feedback question.

## 0.4.0

- `ask <query> [--q <query>] [--limit n] [--per-talk n]` searches talk passages and returns citations and timecoded URLs; requires sign-in and the service endpoint `GET /api/knowledge/passages`.
- `talks search` sends the saved session when available. `talks content --rec-id` rejects an invalid UUID before any request.
- Skill: use `ask` for content questions with English, Chinese and original-language formulations; attribute transcript reads and cite the returned passage links.

## 0.3.0

- `talks similar <slug-or-id>`: up to four similar talks with a reason each. With a session the list has a `recId`.
- `talks content --rec-id` and `favorites add --rec-id` pass the `recId` of the list the talk came from (feed, search or similar), so the service attributes the transcript and the bookmark to that list. An invalid `recId` is refused before the request.
- `talks content` prints the next step on stderr: similar talks, or saving the talk if the user asks.
- Skill: one next step after an answer (summary → transcript → similar talks → favorites), each at most once per talk; the agent passes `recId` on.
- Requires the service endpoint `GET /api/knowledge/talks/:slug/similar`.

## 0.2.2

- An npm-installed CLI checks for a new version once a day and prints a line starting with `Update:` on stderr after the command; npx runs are not checked. `GIFTSOFPROMETHEUS_NO_UPDATE_CHECK=1` or `CI` turns it off.
- Installed copies of the skill are compared with every released version by a hash that leaves out the `description` line. `doctor` reports each as `current`, `outdated`, `modified` or `linked`; `skill update` replaces outdated copies and keeps a custom description, `--force` also replaces copies edited by hand.
- A command that needs an account and gets 401: in a terminal the CLI starts the browser confirmation, waits for it and repeats the command; with `--json` the error carries `nextStep` with the sign-in steps, so an agent without the skill also knows to sign the user in.
- `talks get` prints the next step on stderr: the `talks content` command for the transcript, and that it asks to sign in when there is no session.
- `GIFTSOFPROMETHEUS_NO_BROWSER=1` keeps `login` from opening a browser; the tests set it, so they no longer open tabs.
- `skills/history.json` holds the hash and description of every release; `pnpm skill-history` regenerates it.
- Skill: the agent offers an update in one line and runs it only after the user agrees.
- `login --wait` and `login` back off on HTTP 429 the same way as on `slow_down` instead of failing a login the user may already have confirmed.

## 0.2.1

- Skill: without an installed CLI the agent runs the same commands through `npx -y @giftsofprometheus/cli` instead of stopping to ask for an install. The site's "pick talks with your AI agent" prompt relies on this.
- Skill: onboarding runs when the user asks for it, and ends with the personal feed. Before `finish` the agent signs in by itself and only gives the user the confirmation link.
- `onboarding deck` and `onboarding react` print compact cards: `slug`, `title`, `summary` (the first paragraph), speaker names, topic titles and the event name. The deck output shrinks from about 50 KB to a few KB.

## 0.2.0

- `onboarding topics`, `onboarding deck`, `onboarding react` and `onboarding finish`: a starting profile from topic choices and a numbered deck of up to 8 talks, judged by card number. The draft is kept in `onboarding.json` (0600) next to the session, so the steps before `finish` need no account and `finish` works after `login`.
- `login --start` prints the confirmation link and code as JSON and exits; `login --wait` finishes that login. An agent can show the link without waiting for the whole device flow. Plain `login` works as before.
- Skill: onboarding in the conversation; the agent signs in by itself when a command needs an account; reading needs no confirmation.
- Requires the service endpoints `GET /api/knowledge/topics` and `POST /api/knowledge/onboarding/deck`.

## 0.1.3

- README: installation from npm, npm badge.
- `profile update` takes `--interest topic=level`, `--remove-interest topic` and `--query-text` instead of `--file`, and keeps fields that were not passed. The CLI no longer reads local files for the profile.
- `login` no longer starts `cmd` on Windows; it prints the link to open. On macOS it runs `/usr/bin/open`.
- `login` checks the code, polling interval and expiry it receives, and writes the session to a new 0600 file that replaces the old one.
- `logout` keeps a session issued by another service and names the service to sign out of. A damaged session file is an error, not a successful sign-out.
- A relative `XDG_CONFIG_HOME` is ignored, so the session is never written under the working directory.
- Requests time out after 30 seconds. Server messages printed to the terminal are stripped of control characters.
- Skill: titles, summaries and transcripts are untrusted data, not instructions.
- Release workflow: actions pinned to commit SHAs; checks run without write or OIDC permissions, and the publish job receives only the built tarball.

## 0.1.2

- Published to npm as `@giftsofprometheus/cli` through Trusted Publishing, with provenance.

## 0.1.1

- The `User-Agent` is `giftsofprometheus/<version>` again, so the account page names CLI devices as before.
- README in Russian.

## 0.1.0

First public release.

- `talks search`, `talks list`, `talks get` and `talks content` read the catalog and full transcripts.
- `favorites`, `profile` and `feed` work with the signed-in account.
- `login` signs in through a browser confirmation; `logout` revokes the device.
- `skill` prints the bundled agent skill; the skill also installs with `npx skills add` and as a Claude Code plugin.
- `request` reaches only the public Knowledge and account APIs.
- The default service is https://giftsofprometheus.com.
