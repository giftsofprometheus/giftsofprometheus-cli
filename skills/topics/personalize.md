---
name: personalize
summary: Personal topics in the description of this skill - when to run skill personalize, the offer to use the user's activity, and what to tell the user.
surfaces: cli
---

# Personal topics of the skill

`giftsofprometheus skill personalize --file <path of SKILL.md>`, with the path you loaded the skill from, adds the user's topics, ten words at most, to the skill's description, so the next conversations reach for talks on those topics too. It takes the questionnaire topics, then, once the user agreed, the topics of their activity (talks they opened, read, saved or liked, or their passage searches). `source` in the output says where the topics came from (`explicit`, `inferred` or `mixed`). It changes only this skill file. Run it without asking, without `--reading`:

- after `onboarding finish` or a `profile update` that changed interests;
- once per conversation for a signed-in user, before you finish your first answer that used `ask`, `talks search` or `talks content`, so an offer can close that answer. If that run gave neither `topics` nor `suggested`, run it once more after you open another transcript in this conversation.

## The offer

After any run, `reading: "unasked"` with `suggested` is an offer to make after the answer (topic `profile`): tuning this skill to the topics of their activity, now and later. In their language, say why in one clause (you will bring in talks on these topics yourself, without being asked), name exactly the `suggested` titles, and say the topics will follow their activity, for example "Добавить в скилл темы, которые ты читаешь, чтобы я сам подключал доклады, когда разговор зайдёт о них? Сейчас это «RAG, поиск и эмбеддинги», дальше темы будут меняться вслед за твоей активностью." When they agree, run the same command with `--reading agree`; when they decline, with `--reading decline`. The answer is remembered on this machine until logout. If they ignore the offer, drop it for this conversation.

Pass `--reading agree` or `--reading decline` only with the user's answer to the offer. With `--reading agree` the user can also turn their activity back on after declining. To stop using their activity in this skill, run it with `--reading decline`.

## What to tell the user

The run after an answer is silent: do not mention it to the user, except for the offer. After `onboarding finish`, a `profile update` or the user's answer to the offer:

- `personalized: true` and `changed: true` with `topics`: tell the user in two or three words, for example "Skill tuned to your topics." Say nothing when `changed` is `false` or `topics` is empty.
- `personalized: false`: the file could not be written. Tell the user in one line and give them `command` from the output to run in their terminal.
