---
name: commands
summary: Every command of this CLI version in one line each - usage, what it does and whether it needs sign-in.
surfaces: cli
---

# Commands

<!-- commands:start -->
All commands of this CLI version. `giftsofprometheus commands` prints them with every option, its type and default, examples and the exit codes.

- `login [--start] [--wait] [--timeout <seconds>]`: Authorize this CLI in a browser.
- `logout`: Revoke this CLI session.
- `whoami`: Show the current account. Requires sign-in.
- `doctor`: Check configuration, server and authorization.
- `commands`: Every command of this CLI version: arguments, options, whether sign-in is needed, examples, exit codes and the output mode.
- `ask <query> [--q <query>…] [--limit <n>] [--per-talk <n>]`: Find relevant passages in talk transcripts, and talks where only a slide shows it; without any, a Next: hint says not to repeat the search with new wordings. Requires sign-in.
- `talks list [--page <page>] [--topic <slug>] [--event <slug>] [--organizer <slug>]`: List published talks, page by page, of the whole catalog or of a topic, conference or organizer. Works without sign-in, gives more with it.
- `talks search <query> [--page <page>] [--topic <slug>] [--event <slug>] [--organizer <slug>]`: Search published talks by 1-3 keywords (a topic, a technology, a name) in title, summary, speaker or topic; every word must match. Page 1 also names matching organizers, conferences, speakers and topics, and a weak result names shorter queries of the same words. Works without sign-in, gives more with it.
- `talks get <slug-or-id>`: Show one talk: summary, speakers, topics and links.
- `talks content <slug-or-id> [--rec-id <recId>] [--from <time>] [--to <time>] [--outline] [--slides]`: Read the transcript with chapters and timestamps. Requires sign-in.
- `talks similar <slug-or-id>`: Up to four talks like this one, each with a reason. Works without sign-in, gives more with it.
- `talks react <slug-or-id> <reaction> [--rec-id <recId>]`: Record what the user said about a talk: like, dislike, not-interested or clear. Requires sign-in.
- `favorites list [--page <page>] [--limit <limit>]`: List saved talks. Requires sign-in.
- `favorites add <slug-or-id> [--rec-id <recId>]`: Save a talk to favorites. Requires sign-in.
- `favorites remove <slug-or-id>`: Remove a talk from favorites. Requires sign-in.
- `profile get`: Show interests, topics inferred from reading and the current task. Requires sign-in.
- `profile update [--interest <topic=level>…] [--remove-interest <topic>…] [--query-text <text>] [--dry-run]`: Change interests or add a task; what you do not pass stays as it is. Requires sign-in.
- `onboarding topics`: List topics to match interests against; no account needed.
- `onboarding deck [--interest <topic=level>…] [--query-text <text>]`: Start a new draft from topic choices and get up to 8 numbered talks to judge; no account needed.
- `onboarding react <answers...>`: Judge deck cards by number and get the recommendations they lead to; no account needed.
- `onboarding finish [--query-text <text>]`: Save the draft to the signed-in account. Requires sign-in.
- `inbox [--include-read]`: Read unread messages of the agent inbox: project news and the weekly letter the user subscribed to; returned messages count as read. Requires sign-in.
- `inbox subscribe [--mailing <name>]`: Turn the agent inbox on: project news and the weekly letter arrive as messages for the agent (only this channel; email: mailings set, Telegram: telegram connect). Requires sign-in.
- `inbox unsubscribe [--mailing <name>]`: Turn the agent inbox off. Requires sign-in.
- `mailings`: Show the mailings of the project (weekly letter, project news) by channel: email, agent inbox, Telegram. Requires sign-in.
- `mailings set <mailing> <state> [--channel <channel>]`: Turn a mailing on or off by email or in the agent inbox (Telegram: telegram connect). Requires sign-in.
- `telegram connect [--wait] [--timeout <seconds>]`: Get a one-time link that links the user's Telegram to the bot (turns both mailings on in Telegram); a repeat returns the same link while it lives, so the user never gets one that no longer works. Requires sign-in.
- `telegram status [--wait] [--timeout <seconds>]`: Whether Telegram is linked, and its mailings. Requires sign-in.
- `suggest <text...> [--link <url>…] [--query <query>]`: Send the catalog editor what the user misses: a task, topic or question without talks, and links to talks worth adding. The editor reads every request; at most 5 a day. Requires sign-in.
- `feedback <text...> [--command <command>]`: Tell the Gifts of Prometheus project where this CLI let the agent down: an error that made no sense, a missing option, a wrong result. Sent with the user's session when signed in, so the project sees whose it is; keep the user's data out of the text. A JSON error of the CLI carries a ready feedback command. Works without sign-in, gives more with it.
- `feed`: Get personalized recommendations. Requires sign-in.
- `share create --title <title> --question <question> --file <path> [--dry-run]`: Upload an answer as a private draft; prints the preview link that only the signed-in user can open. Requires sign-in.
- `share publish <id> [--visibility <mode>] [--password <password>] [--confirm]`: Publish a draft: by default anyone with the link can open it, not search engines. Requires sign-in.
- `share list`: The user's drafts and published pages. Requires sign-in.
- `share get <id>`: One page with its Markdown, for an update. Requires sign-in.
- `share update <id> [--title <title>] [--question <question>] [--file <path>] [--dry-run]`: Replace the content of a page; the address stays, no history is kept. Requires sign-in.
- `share visibility <id> <mode> [--password <password>] [--confirm]`: Change who can open a page: unlisted, password or public. Requires sign-in.
- `share delete <id> [--confirm]`: Delete a page: its address then answers that the author removed it. Needs --confirm: without it nothing is deleted (exit 3). Requires sign-in.
- `request <path>`: Make an authenticated GET request to a Knowledge API path, e.g. /api/knowledge/profile. Sign-in depends on the path.
- `skill [--path]`: Print the agent skill that matches this CLI version.
- `skill update [--force]`: Replace installed copies of the skill that are older than this CLI; a custom description is kept.
- `skill topics`: List the topics of the skill: the details of each kind of task, read one with skill read.
- `skill read <topic> [--lines <from:to>]`: Read one topic of the skill, or the lines of it given by --lines.
- `skill search <words...>`: Find the topics of the skill and their lines in which every word of the query starts a word; else the lines with the most of them.
- `skill personalize --file <path> [--reading <answer>]`: Add the user's topics (ten words at most) to the description of the skill copy at --file: their interests, then topics from their reading once they agreed. Requires sign-in.
<!-- commands:end -->
