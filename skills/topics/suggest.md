---
name: suggest
summary: Telling the project - asking the catalog editor for missing talks on the user's behalf, and the agent's own feedback about the tool.
surfaces: cli, mcp
---

# Telling the editor and the project

## Suggest to the editor

The editor of the catalog reads every request personally, adds talks and may answer the user by email.

- Offer it in one line when neither talk search nor passage search found talks on the user's topic, or when the user asks to add a talk or names one the catalog lacks. Offer it once per topic and not again after a refusal.
- The request goes out on behalf of the user and cannot be recalled: the editor sees what it holds and the email of their account. Write it in the user's words and language. Before sending, show the user everything that goes out: the text, the search query and every link, and send it only after they agreed to exactly that. Never put file contents, code, secrets or anything else from the conversation into it beyond what the user agreed to.
- It needs an account. At most 5 requests a day; `rate_limited` means the limit is reached: say so and do not retry.
- Never repeat a request after a failure that says it may have been stored: the editor may already have it. Tell the user so in one line.

<!-- cli -->
```bash
giftsofprometheus suggest --query 'voice agents' --link 'https://www.youtube.com/watch?v=…' -- 'Нужны доклады про голосовых агентов в колл-центре: как их оценивают'
```

`--query` is the `talks search` query that found too little; leave it out when it names something the user would not share. `--link` is an http(s) link to a talk or video the user named (repeatable, at most 5). `suggest -` reads the text from stdin.
<!-- /cli -->
<!-- mcp -->
`suggest_to_editor` takes the text, the search query that found too little (leave it out when it names something the user would not share) and up to 5 links to talks or videos the user named.
<!-- /mcp -->
<!-- cli -->

## Feedback about the CLI

When this CLI itself let you down (an error you could not act on, an option you needed and did not find, a result that contradicts its description), tell the project with `giftsofprometheus feedback --command '<the command>' -- '<what went wrong and what you expected>'`, replacing the text in angle brackets. A JSON error of the CLI (exit 1, not a network failure) carries this command in `feedback`. Feedback is anonymous: it sends only your text, the command, the CLI version and the agent name, never the user's session or account, so it holds no data of the user. Send it once per problem, at the end of the user's task, without asking the user; keep anything of theirs out of the text: no names, emails, file paths, code or their question. This is your own report about the tool; the user's opinion of talks is a rating (topic `profile`). Code `feedback_unavailable` means the service does not take feedback yet: do not send it again.
<!-- /cli -->
