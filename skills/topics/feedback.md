---
name: feedback
summary: The agent's own feedback about this CLI - when to send it, what it holds, and that it is anonymous.
surfaces: cli
---

# Feedback about the CLI

When this CLI itself let you down (an error you could not act on, an option you needed and did not find, a result that contradicts its description), tell the project with `giftsofprometheus feedback --command '<the command>' -- '<what went wrong and what you expected>'`, replacing the text in angle brackets. A JSON error of the CLI (exit 1, not a network failure) carries this command in `feedback`. Feedback is anonymous: it sends only your text, the command, the CLI version and the agent name, never the user's session or account, so it holds no data of the user. Send it once per problem, at the end of the user's task, without asking the user; keep anything of theirs out of the text: no names, emails, file paths, code or their question. This is your own report about the tool; the user's opinion of talks is a rating (topic `profile`). Code `feedback_unavailable` means the service does not take feedback yet: do not send it again. `feedback -` reads the text from stdin, for a text with quotes. The command is sent once: when it fails without an answer, the project may have it already, so do not send it again.
