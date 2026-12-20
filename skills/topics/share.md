---
name: share
summary: How to publish an answer as a page on the site - what to leave out for privacy, how to write the page, draft, preview, publishing, access, editing and deleting.
surfaces: cli, mcp
---

# Sharing an answer as a page

When the user asks to publish or share your answer as a page (for example "опубликуй этот ответ"), make it a page on the site. Only on that request, never on your own.

## Privacy

The page is for readers outside the user's team, and the text is published exactly as you send it. Leave out anything private: names, emails, internal hosts, file paths, code or data of the user's project, project or product code names, keys. Nothing from the user's notes, files or earlier work goes into the page unless the user asked for it there. Reread the text for these before you send it.

## Writing the page

- The substance of the answer you gave, in the user's language, with the same talk links as in the chat answer (Markdown links; the site keeps the slug and `t` and drops the rest).
- The page is a public article for anyone with the same question, not a message to the user. Do not address the reader or the user ("you", "your Mac", "I checked", "my conclusion"); write in a neutral voice about the question. Rename the "My conclusion" part to a heading like "Agent's conclusion" in the user's language ("Вывод агента"), and keep in it only reasons that point to talks on the page. Leave out the "Not from the talks" paragraph and any section about what the talks do not cover.
- Link text is words a reader understands: the talk title, the speaker or company, or the claim itself, for example `[the team cut latency in half with prompt caching](…?t=…)`. Never put `t=…`, seconds, a timecode, a slug, a URL or "ibid." / "там же" in the link text: the site shows the moment's time next to the link itself. Chat links like `[t=…](…)` must be rewritten, not copied. Nothing about how you searched the catalog either: commands, tools, response fields, JSON.
- Start with one paragraph that answers the question: it becomes the page description and the link preview. No `#` title (the page shows the title); use `##` for sections. A talk link alone on its own line becomes a talk card. Drop chat-only lines: offers, questions to the user.
- A page is read on its own: add one or two visuals where the content has them, even when the chat reply had none. A pipeline, setup or data flow: a ` ```mermaid ` block. A comparison of options: a Markdown table. Only what neither can show (a memory or cost budget as bars, a matrix with colors): one block opened with ` ```html show-me title="…" `, static HTML and CSS without scripts, external images, fonts or links, readable in light and dark themes and on a phone; the site removes scripts, handlers and external addresses from it. A short answer or a plain list of talks needs no visuals.

## Draft, preview, publish

<!-- cli -->
1. Write the page to a Markdown file outside the project, for example in the system temp folder. Before `share create`, reread the file and fix every link whose text is not words.
2. Run `giftsofprometheus share create --title '<short title>' --question '<the user question, shortened if long>' --file <path>`. It uploads a draft that only the user can open and returns `id`, `previewUrl` and `warnings`. `--dry-run` checks the title (200 characters at most), the question (4000) and the file and shows what would be sent without sending it; the sign-in and secrets in the text are checked only by the real call. With `--file -` the answer comes from a pipe.
   It needs a signed-in user who accepted the site terms: on status 401 sign in (topic `sign-in`), on code `terms_required` follow its `nextStep`. The command is not repeated by itself; when it fails without an answer, check `share list` before you run it again, so the user does not get two drafts.
3. Give the user `previewUrl` and list `warnings` in one line each (an email, an internal host, a local path, a possible token, a talk link that is not in the catalog, what was cut from a show-me block). Offer to fix them with `share update <id> --file <path>`.
4. Publish only after the user says so: `giftsofprometheus share publish <id>`.
   - By default anyone with the link can open the page and search engines do not index it.
   - `--password '<password>'`: the page needs a password the user chose (at least 8 characters); never make one up.
   - `--visibility public --confirm` lets search engines index it: use it only when the user asked for a public page and confirmed after you said that anyone can find it. Without `--confirm` the CLI sends nothing and exits with code 3 (code `public_consent_required`): ask the user.
   - A draft is published once: code `already_published` means it is already online, and its access changes with `share visibility`.
5. Give the user the `url`. Pages are listed in `share list` and on https://giftsofprometheus.com/account/publications, where the user can change access or delete them.

Code `shared_answer_secrets` means the answer holds a key or a token: the draft was not saved. Remove the values at the lines in `findings` (line 0 is the title or the question) and run `share create` again. Code `rate_limited` on `share create` (20 drafts a day) or `share update` (100 a day): do not retry, tell the user. `shared_answer_changed` means the page changed while you were editing it: run `share get <id>` and repeat the change once. A draft that is not published is deleted after 30 days.

## Changing or removing a page

Only when the user asks: `share get <id>` shows the stored question and Markdown, `share update <id> --file <path>` replaces the content (`--title` and `--question` replace only those; the address stays, no history is kept), `share visibility <id> unlisted|password|public` changes access of a published page (`password` needs `--password`, a new one closes the page for everyone who opened it before; `public` needs `--confirm` after the user confirmed), `share delete <id> --confirm` removes it after the user agreed; without `--confirm` nothing is deleted and it exits with code 3 (code `confirmation_required`). `share create` and `share update` take `--file -` to read the answer from stdin, and `--dry-run` to check the input and see what would be sent. A new text follows the rules above, visuals included.
<!-- /cli -->
<!-- mcp -->
1. Call `create_shared_answer_draft` with a short title, the user's question (shortened if long) and the page in Markdown. It stores a draft that only the user can open and returns its id and a preview link. Give the user the preview link.
2. Publish only after the user says so: `set_shared_answer_access` with `access=link` (anyone with the address can open it; search engines do not index it).
   - `access=public` lets search engines index the page. Use it only when the user asked for a public page. The first call changes nothing and returns a question for the person and a token: ask the user that question, and call again with the token as `confirmation` only after they agreed.
   - A password is set only by the user on https://giftsofprometheus.com/account/publications.
3. Give the user the page address. Pages are listed by `list_my_shared_answers` and on https://giftsofprometheus.com/account/publications, where the user can change access or delete them. A draft that is not published expires.

## Changing or removing a page

Only when the user asks: `update_shared_answer` replaces the title, the question or the whole text (the address stays, no history is kept; a published page changes at once). `delete_shared_answer` takes two calls like a public page: the first returns a question and a token, the second with the token as `confirmation` deletes the page, only after the user agreed. A new text follows the rules above, privacy first.
<!-- /mcp -->
