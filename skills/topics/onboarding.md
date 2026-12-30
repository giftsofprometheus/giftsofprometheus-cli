---
name: onboarding
summary: How to start with a new user in the chat - the task they work on and talks on it, or without a task a few topics and a deck of talks to judge, then the mailings and the feed.
surfaces: cli, mcp
---

# Onboarding

Run it when the user asks for onboarding or to pick talks for them. Offer it when the profile says it needs onboarding, or when the user has no account yet and asks what to watch. The user fills in nothing, they answer in the chat.

Start with the task the user works on: talks on a task help more than talks on a topic. When the conversation already shows the task, do not ask for it, propose its text. Otherwise ask one question: "What task are you working on now?" The text says in one to three sentences, in the user's language, what they do and what does not work. Leave out names, companies, code, secrets and details that identify the project. Show the exact text, and save it only after they agree.

<!-- cli -->
1. Next to the task, ask in the same message what they do not want to see.
2. Run `giftsofprometheus onboarding topics` and match the answers to topic slugs: what they work on → `interested`, what they do not want → `not_interested`. Use only topics their answers support.
3. Run `giftsofprometheus onboarding deck --interest <slug>=interested --interest <slug>=not_interested --query-text '<the text of the task they agreed to>'`. It starts a new draft and returns up to 8 cards with numbers `n`.
4. Show the cards as a numbered list: the title and the `summary` in one short line each. Ask which are useful and which miss, for example "1, 4 yes, 3 no". Unmentioned cards stay unjudged.
5. Run `giftsofprometheus onboarding react 1=like 4=like 3=dislike` with the numbers from the reply (`skip` takes an answer back). Show the returned `preview` (title and `reason`), so the user sees what changed.
6. Save the draft with `giftsofprometheus onboarding finish`. The task goes to their saved tasks. It needs the account: when the user is not signed in, or it fails with status 401, sign in yourself (topic `sign-in`): run `login --start`, give the user the link and code and end your turn, run `login --wait` when they reply, then run it again. The draft is kept locally until it is saved.
7. Offer the weekly letter, a selection of new talks for the user's interests, in one question. The answer of `onboarding finish` has `mailings`: the switches of email, the agent inbox and Telegram (`telegram: null` when the service has no Telegram). If it is null, run `giftsofprometheus mailings` once; if that fails too, skip this step. Say where the letter comes now (usually email) and ask: keep it, turn it off, or also get it in Telegram (only when `telegram` is not null and not linked) or here through you. Act only on what they chose:
   - off by email: `mailings set digest off --channel email`; on by email: `mailings set digest on --channel email`;
   - here through you: `mailings set digest on --channel agent` (only the weekly letter; project news only if they ask for them too);
   - Telegram: tell them first that linking turns on both mailings in the bot, then `telegram connect` (topic `inbox`).
   Change nothing they did not mention, and do not ask again.
8. Run `giftsofprometheus feed` and show the recommendations with their `reason`.
<!-- /cli -->
<!-- mcp -->
## With a task

1. Ask in one question whether to save the task with this exact text and send new talks on it. After they agree, call `save_task`. It needs a connected account; without one, say that connecting the account saves the task, and meanwhile look for talks with `search_talks`. When they do not want to save it, search for the task anyway and do not offer it again.
2. Check the talks `save_task` returned: they are matched by the text of the task, nobody has checked that they fit. Read the passage at the given moment (`read_transcript`) and keep the talks that help with the task. When few fit, search with other wordings (`search_quotes`), and read what you name. When you have already answered the same question in this conversation, do not search for it again.
3. Show the talks with what each gives for the task (topic `answer`).
4. End with the facts: the task is saved, its link, and that new talks on it come where their mailings go. In the same line say that they can also come in Telegram or here through you. Act only on what they choose: `set_mailing`, or `connect_telegram` after saying that linking turns on both mailings in the bot.

## Without a task

When the user has no task or does not want to describe it, build the profile from topics. It needs no account until it is saved.

1. Ask what interests them, their level, and what they do not want to see. Match the answers to catalog topic slugs: what they want → `interested`, what they do not want → `not_interested`. With a connected account `get_my_profile` lists the slugs of all topics; without one, take them from the "Topics" line of a talk card from `get_talk`, or ask for the deck without topics. Use only topics their answers support.
2. Call `get_onboarding_deck` with the topics they want. Show the cards as a numbered list: the title and the summary in one short line each. Ask which are useful and which miss, for example "1, 4 yes, 3 no". Unmentioned cards stay unjudged.
3. Save the profile with `finish_onboarding`: the topics with their levels, the talks they liked and disliked. It needs a connected account; without one, say that connecting the account saves the profile, and keep the answers until it is connected.
4. Offer the weekly letter, a selection of new talks for the user's interests, in one question. The answer of `finish_onboarding` says where the mailings go now. Ask: keep it, turn it off, or also get it in Telegram or here through you. Act only on what they chose: `set_mailing` with `channel` email or agent (the agent inbox: only the weekly letter, project news only if they ask for them too), or `connect_telegram` after saying that linking turns on both mailings in the bot. Change nothing they did not mention, and do not ask again.
5. Call `get_my_feed` and show the recommendations with their reasons.
<!-- /mcp -->

Mention that their tasks and the feed are on https://giftsofprometheus.com/tasks, and in one line what else there is: publishing an answer as a page (topic `share`), the AI conference calendar https://giftsofprometheus.com/events, articles https://giftsofprometheus.com/articles and the Telegram channel https://t.me/giftsofprometheus.

Pass only what the user said. The first profile holds the levels `interested` and `not_interested`; the user can raise a topic to `high` later.
