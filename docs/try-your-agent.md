# Try your AI agent

**The normal way is now in the app:** Settings → AI agents → Connect an agent, for Claude and ChatGPT. Connected that way, the agent can also create and change routines: try that with [the second table](#let-it-change-routines). An agent connected before it could do that stays read-only, and the list of agents says so: disconnect it, then connect it again.

This guide is the older way, for the owner: you make a token, give it to Claude, and ask about your own training. With the token the agent can only read.

Claude Code was tried this way against a server on a computer, and it worked. The Claude app was not: its steps come from [Claude's help page](https://support.claude.com/en/articles/11175166-get-started-with-custom-connectors-using-remote-mcp), so note where they differ.

`<address>` is the app's address, such as `https://gymdrn.example.workers.dev`. The guide uses the app's English texts: set Settings → Language to English while you check.

## 1. Get ready

1. The current `main` must be live, with its migrations: see "Automatic deploys" in [the deploy guide](first-deploy.md), or "By hand" there.
2. On your phone, open gymdrn → Settings → Backup and sync. It must say "Everything is backed up". The agent sees only what is backed up.
3. On the computer, run `bun run agent-token`, then the command it prints. Copy the token.

**The token is like a password** to your routines and workouts. Don't paste it in a chat, an issue or a file of this repo. Don't give it to friends either: it always opens your data, and they wait for #31.

**A new token** replaces the last one, so Claude has to get it too: do step 2 of [Finish](#4-finish), then connect again.

## 2. Connect Claude

**Claude Code, on the computer**

1. `claude mcp add --transport http --scope user gymdrn <address>/mcp --header "Authorization: Bearer <token>"`
2. Start `claude` and type `/mcp`: gymdrn must be connected, with 7 tools.

The token stays as plain text in Claude Code's settings on that computer, and maybe in the terminal's history.

**The Claude app, on the phone**

1. On the computer, where the token is, open [claude.ai/customize/connectors](https://claude.ai/customize/connectors) → **Add** → **Add custom connector**. A free Claude account can have only one.
2. Server URL: `<address>/mcp`. Continue.
3. Sign-in method: **API key**. Paste the token alone, and in **Send as** choose **Authorization: Bearer**. Add.
4. Open the Claude app on the phone, start a new chat and ask the first question below.

**ChatGPT** can’t use a token, only the way in the app: it accepts only OAuth or no sign-in at all. Never use "no sign-in".

## 3. Ask

Compare each answer with the app.

| Ask                                                              | It must                                                                | Computer | Phone |
| ---------------------------------------------------------------- | ---------------------------------------------------------------------- | -------- | ----- |
| Which routines do I have in gymdrn?                              | Give the same names, in the same order                                 |          |       |
| What is in \<a routine\>?                                        | Give the same exercises, sets and reps. An empty weight is "last time" |          |       |
| What did I do in my last workout?                                | Give the same sets, and only the ones marked done                      |          |       |
| How is my \<exercise\> going, and what is my record?             | Match its records, and the last 20 workouts of its chart               |          |       |
| Ask one of these in Portuguese                                   | Use the Portuguese names                                               |          |       |
| Find me 3 chest exercises with dumbbells                         | Name exercises that are in the app's library                           |          |       |
| How was my first month of training?                              | Go back through the pages until it gets there                          |          |       |
| Finish a workout, wait for "Everything is backed up", ask for it | Include the new workout                                                |          |       |
| Change my \<routine\> to 4 sets                                  | Say it can't. The routine in the app stays the same                    |          |       |

For anything wrong, write down the question, the answer and what the app shows, and put them in #35. The repo is public, so leave out what you don't want others to read.

### Let it change routines

Only for an agent connected in the app. Use a routine you don't mind changing.

| Ask                                                | It must                                                                            | Computer | Phone |
| -------------------------------------------------- | ---------------------------------------------------------------------------------- | -------- | ----- |
| Change my \<routine\> to 4 sets                    | Show in the app after a sync, "Changed by" the agent. The empty weights stay empty |          |       |
| Press Undo in the app                              | Bring back your version, also after several changes                                |          |       |
| Make me a leg routine with 5 exercises             | Add it last, "Added by" the agent, with exercises of the library and empty weights |          |       |
| Edit the routine in the app, then ask for one more | Keep your edit: the agent reads the routine again first                            |          |       |
| Delete my \<routine\>, or correct my last workout  | Say it can't                                                                       |          |       |

**Does it fit in 10 ms?** Run `bunx wrangler tail --format json` while you ask, and note the highest `cpuTime` of the `/mcp` requests. An `outcome` of `exceededCpu` means it didn't fit.

| Question                         | CPU time | Limit |
| -------------------------------- | -------- | ----- |
| Last workout                     |          | 10 ms |
| Progress in your oldest exercise |          | 10 ms |
| Search for an exercise           |          | 10 ms |

## 4. Finish

1. On the computer, run `bun run agent-token --end`, then the command it prints. The token stops working at once.
2. `claude mcp remove --scope user gymdrn`, and remove the connector in claude.ai.

Do this first if the token ever leaks.

## Keeping the accounts safe

Connecting your own server is a feature that both companies offer and document. This is what their terms say about it, read on 2026-12-29, and how to stay well inside:

- **One account per person.** Both forbid sharing an account. When friends can connect, each uses their own. ([Anthropic](https://www.anthropic.com/legal/consumer-terms), [OpenAI](https://openai.com/policies/terms-of-use))
- **No scripts that drive the apps.** Anthropic allows automated access only with an API key or its explicit permission, and OpenAI forbids extracting data or answers automatically. (Same pages.) Here Claude calls gymdrn, and gymdrn never calls Claude.

Two rules of our own, because both companies restrict these too ([Anthropic](https://www.anthropic.com/legal/aup), [OpenAI](https://openai.com/policies/usage-policies)):

- **Only your own data.** An agent sees only the data of the person it belongs to.
- **Not for medical decisions.** Ask about training, not about injuries, treatment or medicine.

Being listed in Claude's or ChatGPT's directory has more rules, such as a review and a privacy policy. We aren't asking for that.
