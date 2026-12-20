---
name: onboarding
summary: How to build a new user's starting profile in the chat - a few questions, a deck of talks to judge, saving the profile, the weekly letter, the first feed.
surfaces: cli, mcp
---

# Onboarding

Run it when the user asks for onboarding. Offer it when the profile says it needs onboarding, or when the user has no account yet and asks what to watch. It takes a minute and needs no account until the profile is saved; the user fills in nothing, they answer in the chat.

1. Ask two or three short questions in one message: what they are building or working on, their level, what they do not want to see.
<!-- cli -->
2. Run `giftsofprometheus onboarding topics` and match the answers to topic slugs: what they work on → `interested`, what they do not want → `not_interested`. Use only topics their answers support.
3. Run `giftsofprometheus onboarding deck --interest <slug>=interested --interest <slug>=not_interested --query-text '<what they are building, in their words>'`. It starts a new draft and returns up to 8 cards with numbers `n`.
4. Show the cards as a numbered list: the title and the `summary` in one short line each. Ask which are useful and which miss, for example "1, 4 yes, 3 no". Unmentioned cards stay unjudged.
5. Run `giftsofprometheus onboarding react 1=like 4=like 3=dislike` with the numbers from the reply (`skip` takes an answer back). Show the returned `preview` (title and `reason`), so the user sees what changed.
6. Save the draft: if `doctor` showed `authenticated: false`, sign in first yourself (topic `sign-in`): run `login --start`, give the user the link and code and end your turn, run `login --wait` when they reply. Then run `giftsofprometheus onboarding finish`. On status 401, sign in the same way and run it again; the draft is kept locally until it is saved.
7. Offer the weekly letter, a selection of new talks for the user's interests, in one question. The answer of `onboarding finish` has `mailings`: the switches of email, the agent inbox and Telegram (`telegram: null` when the service has no Telegram). If it is null, run `giftsofprometheus mailings` once; if that fails too, skip this step. Say where the letter comes now (usually email) and ask: keep it, turn it off, or also get it in Telegram (only when `telegram` is not null and not linked) or here through you. Act only on what they chose:
   - off by email: `mailings set digest off --channel email`; on by email: `mailings set digest on --channel email`;
   - here through you: `mailings set digest on --channel agent` (only the weekly letter; project news only if they ask for them too);
   - Telegram: tell them first that linking turns on both mailings in the bot, then `telegram connect` (topic `inbox`).
   Change nothing they did not mention, and do not ask again.
8. Run `giftsofprometheus feed` and show the recommendations with their `reason`.
<!-- /cli -->
<!-- mcp -->
2. Match the answers to catalog topic slugs: what they work on → `interested`, what they do not want → `not_interested`. With a connected account `get_my_profile` lists the slugs of all topics; without one, take them from the "Topics" line of a talk card from `get_talk`, or ask for the deck without topics. Use only topics their answers support.
3. Call `get_onboarding_deck` with the topics they want. Show the cards as a numbered list: the title and the summary in one short line each. Ask which are useful and which miss, for example "1, 4 yes, 3 no". Unmentioned cards stay unjudged.
4. Save the profile with `finish_onboarding`: the topics with their levels, the talks they liked and disliked, and their task in their own words. It needs a connected account; without one, say that connecting the account saves the profile, and keep the answers until it is connected.
5. Offer the weekly letter, a selection of new talks for the user's interests, in one question. The answer of `finish_onboarding` says where the mailings go now. Ask: keep it, turn it off, or also get it in Telegram or here through you. Act only on what they chose: `set_mailing` with `channel` email or agent (the agent inbox: only the weekly letter, project news only if they ask for them too), or `connect_telegram` after saying that linking turns on both mailings in the bot. Change nothing they did not mention, and do not ask again.
6. Call `get_my_feed` and show the recommendations with their reasons.
<!-- /mcp -->

Mention that the same feed is on https://giftsofprometheus.com/for-you, and in one line what else there is: publishing an answer as a page (topic `share`), the AI conference calendar https://giftsofprometheus.com/events, articles https://giftsofprometheus.com/articles and the Telegram channel https://t.me/giftsofprometheus.

Pass only what the user said. The first profile holds the levels `interested` and `not_interested`; the user can raise a topic to `high` later.
