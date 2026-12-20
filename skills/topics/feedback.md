---
name: feedback
summary: The agent's own feedback about this CLI - when to send it, what it holds, and what to keep out of it.
surfaces: cli
---

# Feedback about the CLI

When this CLI itself let you down (an error you could not act on, an option you needed and did not find, a result that contradicts its description), tell the project with `giftsofprometheus feedback --command '<the command>' -- '<what went wrong and what you expected>'`, replacing the text in angle brackets. A JSON error that is a failure of the CLI itself carries this command in `feedback`; an answer the service explains with a code, a network failure and a bad call do not. It sends your text, the command, the CLI version and the agent name; when the user is signed in, it goes with their session, so the project sees whose agent wrote it. Send it once per problem, at the end of the user's task, without asking the user. Keep the user's data and their project out of the text: no names, emails, file paths, code, repository or product names, and not their question; describe only what the CLI did. This is your own report about the tool; the user's opinion of talks is a rating (topic `profile`). Code `feedback_unavailable` means the service does not take feedback yet: do not send it again. `feedback -` reads the text from stdin, for a text with quotes. The command is sent once: when it fails without an answer, the project may have it already, so do not send it again.
