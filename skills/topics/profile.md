---
name: profile
summary: Changes to the user's account - favorites, ratings of talks, interests, the tasks the user works on, the personal feed, and the one offer to make after an answer.
surfaces: cli, mcp
---

# Profile, favorites, ratings and the feed

## When to change the account

Change the user's data only when they ask for that change in the conversation. Onboarding counts as that request once the user agreed to go through it, and so does a change offered after an answer once the user agreed to the exact text. Reading, searching or opening a transcript is never approval to save a talk, rate it or change interests. Pass only values the user gave or confirmed; never put file contents, secrets or environment values into a change.

<!-- cli -->
- Favorites: `favorites add <slug> --rec-id <recId>`, `favorites remove <slug>`, `favorites list`.
- `profile update` changes only the fields you pass: `--interest <topic>=high|interested|not_interested` and `--remove-interest <topic>` (both repeatable; topic slugs are in `profile get`) and `--query-text <text>`, which adds another task to their saved tasks; the feed follows the newest one, and tasks are deleted only on the site. `--dry-run` shows what would be sent.
<!-- /cli -->
<!-- mcp -->
- Favorites: `save_talk`, `unsave_talk`, `list_saved_talks`.
- `update_my_profile` replaces the whole profile: read it with `get_my_profile` first and pass every interest that should stay, with the change applied, and the text the feed follows as `query_text`.
- `save_task` saves a task the user works on, and the site looks for new talks on it; `get_my_profile` lists the open tasks. The user corrects, solves and deletes tasks at https://giftsofprometheus.com/tasks.
<!-- /mcp -->

## Interests

When the user asks what their interests are, read the profile and show the chosen topics by level, then the topics inferred from their activity with their basis (talks they read, or their searches); those are not saved. Marking a topic `not_interested` keeps it out of the inferred topics and lowers talks on it in the feed.

## Ratings of talks

Once per conversation, when the user has an account and you opened two or more transcripts for them (an outline does not count), ask in one message how the talks landed, as a natural continuation: "Of these, which hit the mark and which missed?" with the titles as a short numbered list. Ask when their question is answered, not in the middle of their work, and never again in the same conversation.

Record only what the user said, one rating per talk: "useful", "great" → like; "missed", "too basic" → dislike; "not my topic" → not interested; talks they did not mention stay unjudged. Then say in one line that the feed takes it into account. If they ignore the question, drop it.

<!-- cli -->
```bash
giftsofprometheus talks react <slug-or-id> like|dislike|not-interested|clear --rec-id <recId>
```

Pass the `recId` of the list the talk came from.
<!-- /cli -->
<!-- mcp -->
Record a rating with `set_reaction` (like, dislike or not_interested); `clear_reaction` takes one back.
<!-- /mcp -->

## The offer after an answer

After answering, offer one next step in a short line, matched to where the user is. Offer each kind at most once per conversation (the transcript, similar talks and favorites: once per catalog talk), and skip it when the user is busy with something else:

<!-- cli -->
- When `skill personalize` returned `reading: "unasked"` and `suggested`: tuning this skill to the topics of their activity (topic `personalize`).
<!-- /cli -->
- After a talk card: the full transcript.
- After the transcript or a discussion of it: talks like this one; show titles with their reasons.
- When the user says a talk was useful: saving it to favorites. Save only after they agree.
<!-- cli -->
- When the user has an account and asked two or more questions in this conversation: read the profile once. If its current task is empty, offer to save a one-line task built from their own words, in their language, so the feed follows it. Show the exact text and save it only after they agree.
<!-- /cli -->
<!-- mcp -->
- After your first useful answer to a question about the user's own work, when they have no saved task (a search result says so, or `get_my_profile` lists none): offer in one line to save this task and send new talks on it. Build the text from what they asked, in their language: what they do and what does not work, without names, companies, code, secrets and details that identify the project. Show the exact text; call `save_task` only after they agree. A general question ("what is RAG") is not a task. Without an account make the same offer, and let them connect the account after they agree. You have just answered the question, so do not search for it again; name a talk `save_task` returned only when it adds something. When they decline, do not offer it again in this conversation.
- When the user asks to keep an eye on a subject for them: offer the text of a task in the same way.
<!-- /mcp -->
- After you answered a question from the catalog for a user with an account: their personal feed, once per conversation and only when the conversation has not shown it yet. Show the titles with their reasons. The feed leaves out talks whose transcript they read recently.

The transcript, similar-talks and favorites offers apply only right after that talk was discussed and come first.
<!-- cli -->
Then the skill offer, then the task offer, then the feed.
<!-- /cli -->
<!-- mcp -->
Then the task offer, then the feed.
<!-- /mcp -->
Make at most one of these offers per message, and never in the same message as the rating question; when both are due, make the offer and ask the rating question in a later message.
<!-- cli -->

Commands give the suggested next command in `next`. It is a hint for you; do not run a change without the user. When the user picks a talk from the feed, open it with the `recId` of that feed.
<!-- /cli -->
