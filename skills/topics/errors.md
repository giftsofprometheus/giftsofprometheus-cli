---
name: errors
summary: The error document of the CLI, what each exit code means, and what to do after a failure, a lost answer or a refused call.
surfaces: cli
---

# Errors and exit codes

In JSON mode stdout holds the result. A failure exits with a code other than 0, prints one `{"error":{"message","status","code","nextStep","feedback"}}` on stderr and leaves stdout empty; `status` is the HTTP status of the service's answer, or the exit code for an error of the call itself. `feedback` is present on failures of the CLI itself (an exception, an answer it cannot read, a 5xx without a code), never on an answer the service explains with a code: see topic `feedback`. A sign-in that ended without the account is the one exception: `login --wait`, and `login --start` after the user declined the code, print `{"signedIn":false,"status","message"}` on stdout with exit 1 and nothing on stderr (topic `sign-in`).

The exit code says who acts next:

- `0`: done.
- `1`: failed; decide by `code` of the error on stderr as below, or, for a sign-in that ended, say its `message`.
- `2`: a bad call: an unknown command, option or value (code `invalid_usage`), or a request the service refused as invalid (codes such as `invalid_request`, `invalid_rec_id`, `unknown_topic`, `unknown_recommendation`). Fix the call from `message` and `nextStep` and run it again; do not ask the user.
- `3`: a person is needed: a sign-in, a confirmation in the browser or in Telegram, consent to a public page. Give the user the link, the code or the question in one message and end your turn.
- `4`: the person has not answered yet. Run the command in `nextStep` (a `--wait`) to keep waiting.
- `130`: the user stopped the command with Ctrl-C. Do not run it again unless they ask.

`code` and `nextStep` are present when the service sent them: decide by `code` (for example `talk_not_found`, `unknown_recommendation`, `rate_limited`), follow `nextStep`, and show `message` to the user as it is. Status 401 means the session is missing, expired or revoked: sign in and repeat the command. Code `cli_required` means the request did not come from the CLI: run the command through the CLI. An `unknown option` error for an option this skill names means the installed CLI is older than this skill (topic `setup`).

## After a failure

The CLI repeats a read twice by itself after a connection failure or a 502, 503 or 504 from the proxy; a change only when it surely never reached the service, and `suggest`, `feedback`, `inbox` and `share create` never. When a read still fails with "The service is temporarily unavailable", "The service is unreachable" or "The answer of the service broke off", tell the user in one line, wait a minute and try once more before you stop. A change whose answer was lost may have taken effect: never send `suggest` or `feedback` again (tell the user the editor may have it already), check `share list` before another `share create`, and repeat any other change once.
