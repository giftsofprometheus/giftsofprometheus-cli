---
name: sign-in
summary: How to sign the user in without leaving the chat, how to wait for a person (exit codes 3 and 4), and what to do when the code expires.
surfaces: cli
---

# Sign-in and waiting for a person

Do not stop the task to send the user to the terminal. When a command needs an account (passage search, transcripts, favorites, profile, feed, inbox, `onboarding finish`) or fails with status 401: if the user asked for this action, sign in right away; if you chose the command yourself, offer the sign-in in one line first and sign in after they agree.

1. Run `giftsofprometheus login --start` (a plain `login` does the same when you run it). It returns `url`, `code`, `expiresAt` and `nextStep` at once, tries to open the browser and exits with code 3: a person acts next. Running it again while the code lives returns the same link and code, so the user never gets a code that no longer works; if they already confirmed it, it signs in and returns `{"signedIn":true}` with exit 0. After a code that expired it returns a new one with `previous: "expired"` and a `message` that says so; after a code the user declined it ends the sign-in as below.
2. Tell the user in one message to open the link and confirm the code, and end your turn: many chats show your text only then, and the user cannot confirm a code they have not seen. Never ask the user to run the login command.
3. When they reply, run `giftsofprometheus login --wait`. It returns `{"signedIn":true}` after the confirmation. One wait lasts at most 90 seconds (`--timeout <seconds>` sets it): if the user has not confirmed by then, it exits with code 4 and the same `url` and `code`; run `login --wait` again, or give them the link once more if they lost it. Give the command a tool timeout above `--timeout` (two minutes for the default 90 seconds), or pass a smaller `--timeout` when your tool timeout is shorter.
4. Repeat the command that needed the account and continue.

The sign-in ends without the account when `login --wait` (or `login --start` after a declined code) returns `signedIn: false` on stdout with exit 1: `status` is `denied` (the user declined it in the browser) or `expired` (the code expired; a code lives 15 minutes), and `message` says it for the user. The sign-in has also ended when the user tells you they declined it or the code expired; `login --wait` is not needed then. Either way, say once in your answer how it ended, in the user's language: the user declined the sign-in, or the code expired. Continue without the account, and do not run `login --start` again unless the user asks for a new code: "the code expired" is not such a request, and after an expired code `login --start` issues a new one.

One exception: when the user is not signed in and asks a question about talks, do not start with sign-in. Answer first from `talks search` and `talks get`, then offer in one line to sign in for quotes from transcripts and a deeper answer. Sign in when they agree.

The CLI stores its session outside the project. Never print, copy or ask for it.

## Waiting in general

Every wait for a person (sign-in, linking Telegram) has the same shape: exit `3` with `url` and `nextStep` (give the user the link and end your turn), then exit `4` while they have not answered (run the `--wait` in `nextStep`). A `--wait` returns after `--timeout` seconds at most (90 by default, 900 at most): give the tool that runs it a longer timeout.
