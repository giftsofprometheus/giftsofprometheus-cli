---
name: search
summary: How to find talks and passages - passage search or talk search, wordings, weak and empty results, organizers and conferences, reading transcripts, pages of results.
surfaces: cli, mcp
---

# Finding talks and passages

<!-- cli -->
Passage search is `ask` (needs sign-in), talk search is `talks search`, a talk card is `talks get`, a transcript is `talks content`. Every command with its options: `giftsofprometheus skill read commands`.
<!-- /cli -->
<!-- mcp -->
Passage search is `search_quotes` (needs a connected account), talk search is `search_talks`, a talk card is `get_talk`, a transcript is `read_transcript`.
<!-- /mcp -->

Reading never needs the user's confirmation: search, open talks and transcripts as the task requires.

## Which search

- For questions about what speakers say, search passages. It takes at most three wordings in total: the main query and up to two more, for example English, Chinese and the user's language. Each wording is a short search phrase of 200 characters at most, not the user's whole message. English matches best.
- Passage search also returns talks where only a slide shows the subject. Their text is what was on the screen, not what was said (topic `answer`).
- For names, titles, topics and conferences, search talks. It takes 1–3 keywords of a topic, a technology or a name, not a description of the user's task: a talk must have every word of the query. A task or a question goes to passage search.
- A user without an account: talk search and talk cards work. Answer from them first, then offer in one line to connect the account for quotes from transcripts and a deeper answer.

## Weak and empty results

<!-- cli -->
- An `ask` without `items` has a hint in `next`: the search already matched the meaning of every wording. Do not run it again with new wordings of the same question. A name, a title or a conference may find nothing there while the talk exists: look for it with `talks search`. Otherwise tell the user the catalog has no talk on it and offer to tell the editor (topic `suggest`).
- A weak `talks search` (page 1 with `weak: true`: no `items`, or at most 5 for a query of 3 or more words) has a hint in `next`, and may have `alternatives`: shorter queries made of the same words, each with the number of talks it finds (`total`). If the found talks already answer the user, use them. Otherwise run the first alternative.
- If `ask` fails with code `passages_unavailable`, use `talks search`.
- A search that repeats one of the last 30 minutes has `repeated: true`, and the sixth fruitless search in a row has `fruitlessSearches`, each with a hint in `next`: then stop searching, answer from what you found, or tell the user the catalog has no talk on it and offer to tell the editor. The fifth search within 45 seconds on this installation has `recentSearches` and says so in `next`: the results of the searches already run are there to answer from.
<!-- /cli -->
<!-- mcp -->
- Passage search with no passages has already matched the meaning of every wording. Do not run it again with new wordings of the same question. A name, a title or a conference may find nothing there while the talk exists: look for it with talk search. Otherwise tell the user the catalog has no talk on it and offer to tell the editor (topic `suggest`).
- When few talks match, talk search names shorter queries made of the same words with their counts. If the found talks already answer the user, use them. Otherwise run the first shorter query.
- A search that repeats an earlier one of the conversation says so, after several fruitless searches in a row the result says that the catalog has no talks on it, and after many searches in a short time it says how many ran. Then stop searching: answer from what you found, or tell the user the catalog has no talk on it and offer to tell the editor.
<!-- /mcp -->
- The answer lists only talks that match the request: their summary is about it, not just mentions a word of the query. A broad query («agents», «RAG») finds many talks that only touch the topic; read each summary before you list it, and with an account confirm the topic with passage search. If none or few match, say so plainly. Neighbouring talks come only when the user asks for them, in a separate list after the answer, never mixed into the main one.
- Reformulate a talk search at most twice per question of the user and never repeat a query. Then, for a task or a question: with an account, search passages; without one, answer with what you found and offer to connect the account for search in the transcripts. Never drop the question silently. When the transcripts do not cover it either, offer to tell the editor.

## Organizers, conferences, speakers, topics

<!-- cli -->
Page 1 of `talks search` has `matches`: organizers (a podcast, a channel, a conference series), conferences, speakers and topics whose names match the query, each with `slug`, `name`, `talks` and the page `url`. When the user asks for a podcast, a conference or an organizer by name, list its talks with `talks list --organizer <slug>`, `--event <slug>` or `--topic <slug>` from `matches` instead of relying on the words of the query: `items` holds only talks that have every word. A match with `talks: 0` is a conference or a speaker of the event calendar whose talks are not in the catalog yet (`date` is the conference's start, `event` the conference a speaker speaks at): give the user its `url`, do not list it by the filter.
<!-- /cli -->
<!-- mcp -->
The first page of talk search also lists organizers (a podcast, a channel, a conference series), conferences, speakers and topics whose names match the query, with the filter that lists their talks. When the user asks for a podcast, a conference or an organizer by name, list its talks with that filter (`organizer`, `event` or `topic`) instead of relying on the words of the query: the found talks are only those that have every word.
<!-- /mcp -->

## Reading a transcript

<!-- cli -->
- Open a found transcript with `talks content <slug>` and the `recId` of the list it came from. To read around a passage, take `--outline` for the chapters (a look at the outline does not count as reading the talk and does not hide it from the feed), then `--from`/`--to` for the stretch you need instead of the whole transcript.
- The transcript comes as `paragraphs`, each with `startMs` (milliseconds from the start of the talk), `from` (the same time as `--from` takes it), `url` (the talk page at that moment) and `text`. Chapters and passages also give `from` and `to`: pass them to `--from`/`--to` as they are. A `--from` past the end of the talk is a bad call (exit 2, code `range_past_end`) that names the talk's length. With `--from`/`--to` they hold the text that starts in that stretch. A talk without a transcript returns an empty list.
<!-- /cli -->
<!-- mcp -->
- Read the outline first (`part=outline`): the chapters with their times. Then read the stretch you need (`part=range` with `from` and `to`, at most 10 minutes per call) instead of the whole transcript.
<!-- /mcp -->
<!-- cli -->
- `talks content` with `--slides` adds `slides`: the text recognized on the screen, each with the time it appears and its `url`; with `--outline` it gives only `slideCount`. Take it when numbers, code, tables or names of tools matter: slides often hold what the speaker does not say. Many talks have no slides.
<!-- /cli -->
<!-- mcp -->
- `read_transcript` with `slides=true` adds the text recognized on the slides; the outline gives their number. Take it when numbers, code, tables or names of tools matter: slides often hold what the speaker does not say. Many talks have no slides.
<!-- /mcp -->
- A transcript is in the talk's original language. Summarize the positions of different speakers and give links to the moments (topic `answer`).

## Pages and the result id

<!-- cli -->
- Lists come one page per call: `talks list`, `talks search`, `favorites list` and `share list` return `nextPage`, the page to pass as `--page` for more, or `null` on the last page. Ask for the next page only while you still need more. Do not page through the whole catalog: find talks with `ask` or `talks search`. To watch for new talks, read the RSS feed `https://giftsofprometheus.com/talks/feed.xml` (newest 50, with ETag) instead of listing pages.
- A list with a `recId` (feed, search, similar, `ask`) returns it at the top of the response. When you open a talk from that list, pass it on: `talks content <slug> --rec-id <recId>`, and `favorites add <slug> --rec-id <recId>` when the user saves it. A `recId` of a list found before sign-in still works after it: the CLI goes on without it and says so.
- `request <path>` makes a read-only GET to a full path under `/api/knowledge/` or `/api/account/` that no command covers, for example `request /api/knowledge/talks/<slug>/state` for the user's current reaction and bookmark on a talk.
<!-- /cli -->
<!-- mcp -->
- Results come one page per call. Ask for the next page only while you still need more; do not page through the whole catalog.
- The links of a result list carry its result id; keep them as they are.
<!-- /mcp -->
