# Model tiers: an agent runs its harness’s newest model of a tier

Part of [the architecture](../architecture.md). **Status: approved, 2 January 2027** ([#2980](https://github.com/HJeon139/postbox/issues/2980)). Parts 1 to 3 of “Order of work” are built; the tools and the lint aren’t yet.

**Why.** Postbox starts agents on a model ID written in its code and saves it as if the person had chosen it, so an agent stays on that version for good. The owner ruled on 17 December 2026 that no model ID is written into the code, and on 2 January 2027 asked that every harness be asked for its newest model by tier.

**Decision.** An agent is set to a tier (low, medium or high) or to a model someone named. A tier becomes a model once, as a process starts for the agent: on Claude Code it’s the harness’s own short name (`opus`), and elsewhere the newest model in the last list the harness gave, here or on its host. A named model never moves.

```mermaid
flowchart LR
  L["The harness’s own list, here or on the host"] --> K["Last list, kept on disk"]
  R["model-runs: how each model’s last turn ended"] --> T
  K --> T["One function: harness + tier → model"]
  P["The agent’s setting: a tier"] --> T
  T --> S["A process starts for the agent"]
  N["The agent’s setting: a named model"] --> S
  S -. "asks again, beside the turn" .-> L
```

## The tiers

Family words are in the code; versions and full IDs aren’t. In a family, the newest version wins.

| Harness | Low | Medium | High | New agent | What the order rests on |
|---|---|---|---|---|---|
| Claude Code | `haiku` | `sonnet` | `opus` | High | The owner named the three. Postbox passes the short name, and Claude Code picks the version |
| Codex | Luna | Sol, then Terra | Astra | High | [Codex’s models page](https://learn.chatgpt.com/docs/models.md): Astra “for the hardest end-to-end work”, Sol “for everyday work”, Luna for high-volume tasks. Terra’s place is our judgment |
| Antigravity | Helium, then Hydrogen | Neon | Carbon | Medium | [Google’s model list](https://aistudio.google.com/docs/models) and [its post on Neon](https://blog.google/innovation-and-ai/models-and-research/gemini-models/introducing-gemini-4-neon/), below |
| Kiro | Haiku | Sonnet | Opus | `auto` | Claude’s families, where Kiro lists them. `auto` is Kiro’s own default (`default_model`) |

The order is the vendors’ own positioning. Postbox has measured nothing about how well these models work.

- **Why a short name on Claude Code:** it’s right on the first turn after an update, here and on a host with any version of Postbox’s daemon, and it needs no list. It works for Amazon Bedrock’s IDs too, which Claude Code resolves itself. Where an organization blocks the newest version, Claude Code “substitutes the newest version of the family that the allowlist permits” ([its docs](https://code.claude.com/docs/en/model-config)). If the person set a variable such as `ANTHROPIC_DEFAULT_OPUS_MODEL`, that decides, as it does in their own terminal. Then “Newest Opus” isn’t literally true, and the row’s version says what ran.
- **The short name needs one fix elsewhere:** `assumedWindow` knows `claude-` IDs only, so for `opus` it would take a 200,000-token window until the turn’s first message names the model. It has to count the short names as Claude’s.
- **Fable stays out of the tiers,** as the owner named Opus for high. The advisor and the stand-in keep their own “strongest” tables.
- **Antigravity’s order is the least certain.** For it: Google calls Carbon “our strongest reasoning model”, for the “hardest, long-horizon projects”, while Neon “balances depth and efficiency” and Hydrogen is for “fast everyday execution”. Against it: the same post has Neon ahead of Carbon on some security tests, at a 32% lower cost per task, and [Google’s benchmark tables](https://deepmind.google/models/gemini/) give Neon 61 and Carbon 59, though on different versions of the index (5.0.1 and 5.0).
- **Antigravity’s own default depends on the plan:** Neon on paid plans, and Helium on Free, Plus and standard Pro trials, where Neon isn’t offered on Free and Plus ([its docs](https://antigravity.google/docs/models)).
- **What high changes on Codex:** with no model set, Codex “uses a recommended model”. The one its list marked `isDefault` on 2 January 2027 was Astra, which high picks too, so high should cost more only for someone whose configuration names a smaller model. We haven’t confirmed that the marked model is always the one that runs. A plan may also limit Astra’s effort.
- **Where IDs name their effort, as agy’s do,** the tier picks the family and the agent’s effort picks the ID. All the IDs of one version count as one model. Extra high and max take the highest effort listed; today’s `familyModel` gives the low one for max.
- **Left out of the sort:** orchestrator IDs, which pair two models and contain a family’s word, and a context suffix such as `[1m]`, which today’s sort reads as a version.
- **`small` becomes the low tier,** and its table goes. It gains Helium, ahead of Hydrogen.
- **Codex’s `isDefault` and descriptions don’t decide.** The docs define `isDefault` as the recommended default, not the strongest, and a description is prose.
- **Known limit:** no harness reports a tier. A vendor that renames its families, as Google did with Gemini 4, needs a word added here. Until then, agents stay on the newest model of the families we know.

## What is stored

`DATA_FORMAT` stays at 5. Every agent and boilerplate this version saves has `model` and one new field, `modelTier`:

```json
{ "model": "opus", "modelTier": { "tier": "high", "filled": "opus" } }
{ "model": "claude-opus-5-5", "modelTier": { "tier": "named" } }
```

- **`named` is stored, not implied,** so nothing later takes a model someone named for one Postbox filled in. Temporary agents get the field too, and keep it when one becomes a room agent.
- `filled` is what an older Postbox runs: the short name on Claude Code, and elsewhere the ID the tier meant when the agent was saved. If the harness had never listed, it’s `auto` on Codex and Kiro, and empty on Antigravity.
- An older Postbox ignores `modelTier`, keeps it as it edits the agent, and runs `model`. The tier holds only while `model` equals `filled`, so a model named in an older Postbox wins after the next upgrade. **Known limit:** naming exactly the `filled` value there can’t be told from leaving it alone.
- The page, `agents.json` and the API give a tier as `model: "high"`. The server turns it into the field.

**A turn carries two things: the setting, and the model it resolved to, worked out once as its process starts.** Everything about a turn reads the resolved one: the start arguments, the context window, `model-runs`, the guide’s facts, whose vendor the advisor avoids, and what the start of a temporary agent says. Only the form, boilerplates and inheritance read the setting. Several of these read the stored agent directly today, so changing `Personas.forSession()` alone isn’t enough.

## When an agent moves

- **Only when a process starts for it.** A running turn keeps its model, and so does a process that outlives its turn. That process keeps both the setting and the model it started with. While the agent’s setting is the same, a new message enters it, even if the tier means a newer model by now. Once the person changes the setting, a message waits for the next process, as today. What ends a process or clears the last model compares settings, not models.
- **The conversation is kept.** `--model` decides on a resumed Claude Code session ([its docs](https://code.claude.com/docs/en/model-config)). Codex takes the model for that turn and later ones, and adds a one-time model-switch instruction ([app-server docs](https://learn.chatgpt.com/docs/app-server)). Kiro and agy take `--model` on each run. No test was found that resumes a conversation on another model on those two, so the live test covers it.
- **The first turn after a move reads the conversation with no cache** on Claude Code: “each model has its own cache” ([its docs](https://code.claude.com/docs/en/prompt-caching)). We assume the same elsewhere. It’s paid once per conversation per move, and moves follow model releases.
- **Codex on `auto` doesn’t move in an existing conversation:** a resumed thread keeps the model it opened with. That’s why new Codex agents get a tier. `auto` can still be picked, and agents on it stay on it, since it means the person’s Codex configuration decides.
- **A tier is looked up where the agent runs.** On 2 January 2027 `opus` meant Opus 5.5 on a Mac with Claude Code 2.1.339 and Opus 5.6 on a host with 2.1.358. Two agents on high, one on each, run different models, and both are right. Copying an agent to another computer copies its tier, not the model it means here.

## Temporary agents

A temporary agent starts on its parent’s setting: the tier if the parent has one, else the parent’s exact model. In one live room, 99 of 101 temporary agents started in 24 hours ran on Opus 5.5, because each copied its parent’s saved ID.

| The parent or the picker says | On the parent’s harness | On another harness |
|---|---|---|
| A model by name | That model | That model |
| `small` | The low tier | The low tier |
| “strong”, or no pick | The parent’s setting, tier or exact | That harness’s default for a new agent, in the first table |

- **“Strong” means the model the parent would use for its own work,** not the high tier. A parent on medium starts a medium helper, so a pick never costs more per token than the parent’s own model on that harness. The start’s answer says “your model” there, where it says “a strong model” today. The picker’s prompt and how often it picks small don’t change.
- **The tier is looked up on the temporary agent’s computer,** so one on a host runs that host’s newest.
- **One that stays keeps the setting it was started with** (the owner, 25 December 2026). If that’s a tier, its model can move at a later process start, as its parent’s does.
- **A parent on Codex’s `auto` works as today:** its temporary agent names the model the parent’s turn reported (#2493).

## Keeping lists current

Claude Code’s tiers need no list. The others’ do, and the Model field shows one for each. Every process start uses the last list and never waits, and so does starting a temporary agent, which today waits for a listing. Only a harness that has never listed is waited for there, and one whose last list lacks the model an agent named, before that start is refused. Beside each turn that starts (`server/model-refresh.mjs`), Postbox asks the harness again if the CLI’s file changed since the last list, or the list is over an hour old. It also asks once as it starts, for each harness an agent uses. A host is asked when it connects, if the version of its CLI changed or an hour has passed, and then hourly while its agents work, through the daemon’s existing `models` message. So the first turn after a CLI update can still run the old model, and the next start runs the new one.

Measured here on 2 January 2027, three runs each: Claude Code answers in 0.13 s, Codex in 0.08 s, Kiro in 0.6 s and agy in 1.5 to 5.6 s. None runs a model.

## When there’s no such model

1. **The harness doesn’t list the tier** (Kiro’s high, here): the next lower tier it lists. The Model field offers only the tiers the harness lists.
2. **It lists none of them, or has never listed:** the harness’s own default, which is `auto` on Kiro and no model named on Codex and agy. We can’t say how that one ranks.
3. **The sign-in can’t run it.** A harness doesn’t say so in a form we can rely on: on a Bedrock host, [#1977](https://github.com/HJeon139/postbox/issues/1977) saw three different errors. A sign-in that ran out, or an MCP server that failed, looks the same. So one failure moves nothing:
   - After two turns in a row on a model fail there before their first step, the next turn tries the next one: the next newest in its family, then the next tier down. On Claude Code it’s the next tier’s short name.
   - If that one answers, the first is passed over for a day. If it fails too, the cause is probably not the model, so the newest runs again.
   - Network, quota and passing provider failures never count, nor does a sign-in failure the adapter can recognize, as Claude Code’s can.
   - A new list, a changed CLI or “Try it” ends the pass-over early.
   - **Known limit:** on Codex, Kiro and agy, two turns that fail because nobody is signed in, and then a sign-in, can leave agents on the lower model for up to a day.
   - Nothing restarts by itself. The reply fails with Retry, as today. Four other paths already send a failed turn again, and a fifth isn’t worth its risk in the first version.

**When the harness runs another model than it was asked for,** as Claude Code can when its provider refuses one, `model-runs` doesn’t count the asked one as answered. The row says “not the model you set” if it’s another family, and nothing if it’s another version of the same one.

## Agents already saved

**The owner approved this rule on 2 January 2027,** with the three IDs it names.

**The log can’t say who chose a model.** A `persona` event holds the whole agent and no chooser, and a snapshot deletes the events before it. So the rule goes by value, and only for an agent or boilerplate with no `modelTier`. It moves to its harness’s default tier when its model is exactly one Postbox has filled in: `claude-opus-5-5` on Claude Code, `gemini-4-hydrogen-high` or `gemini-3.8-flash-high` on Antigravity. Every other one is saved as `named`, temporary agents included, since a parent may have named theirs.

- **It runs once,** as the store loads, because each agent then has the field. Naming the same ID again pins it, through any number of restarts.
- **Who it would surprise:**
  - Someone who chose one of those IDs on purpose, to stay on it. On Claude Code they move at the first process start after the upgrade, if their `opus` is newer. The Model field shows it.
  - **Everyone it moves on Antigravity,** since the family changes: Hydrogen is a low-tier model, and medium is Neon, which not every plan has. The effort is taken from the old ID, so it stays high. A boilerplate keeps it too.
- **Who it misses:** an agent Postbox gave another ID, because its harness didn’t list the default. Nothing marks that, so it stays where it is.
- **It also moves agents whose ID a setup file or script named,** if it’s one of these three. In one live room, a lead agent was given `claude-opus-5-5` by its setup file and a second by a script that copied the first, and both would move. The leads on Codex and Antigravity were given other IDs, so they stay until someone sets them to a tier. A study that must stay on `claude-opus-5-5` ([#2574](https://github.com/HJeon139/postbox/issues/2574)) has to name it in the new version, or finish first.
- **An agent made in an older Postbox after a rollback** has no field, so the rule applies to it at the next upgrade.
- Those three IDs are the only dated ones left in the code, and they decide only which old agents move. The owner allowed that exception to their rule. The lint will allow that one table (`server/saved-models.mjs`) by name.

## What the person sees

Effort already uses the words low, medium and high, so a tier is shown by its family. `high` stays the value in files and the API.

- **The Model field** takes a tier or any ID, and the line under it says what the tier means now: “Newest Opus is Opus 5.6 here now.” Its suggestions start with the tiers: “Newest Opus”, with the version it means now from the last list. Claude Code’s three are always offered, with no version when the list doesn’t give one: with `ANTHROPIC_DEFAULT_OPUS_MODEL` set, 2.1.339 leaves the `opus` row out.
- **The agent’s row** says “Newest Opus (5.6) · medium effort”, and a screen reader hears the same words. The version is the one that last answered. One of another family, which the tier fell back to, is there by its own name: “Newest Opus (Sonnet 5.6)”.
- **Nothing replaces a tier by itself.** Today the field swaps in the model that last answered, or the list’s default, when it doesn’t find the value in the list (`pickModel`, `selectBackend`). A tier always counts as found. “Try it” tries the model the tier means now.
- **“Not the model you set”** compares the model that answered with the one Postbox asked for when that process started, which the session keeps. So a tier that moved raises nothing.

## What holds it

- A lint fails on a dated model ID in a string in `server/`, `shared/` or `app/`. Comments and fixtures are free.
- Tests use made-up future IDs, so they pass only if the value came from a list. They include:
  - a named `claude-opus-5-5` that survives two restarts, and the same after an older Postbox edited the agent;
  - an agent and its temporary agent that both stay on an exact model, and a temporary agent that becomes a room agent;
  - the setting changed while a process runs, and a tier that moved while one runs;
  - one sign-in failure that lowers nothing, and a harness that answers on another model;
  - a host with an older daemon, a list of Bedrock’s IDs, `[1m]` IDs, and agy at extra high and max effort;
  - a New agent sheet that keeps its tier when another model answered last, and one that offers Newest Opus when the list has no `opus` row.
- The UAT tools take tiers as defaults, resolved once at the start of a run. They still take an exact ID, and record the one that ran. The models fixed on purpose, for the #2574 study and the #1606 and #2520 tests, stay.

## Order of work

1. The tier function with `small` on it, and lists that refresh by themselves.
2. The stored tier, its resolution at process start, and the fallbacks for a tier that isn’t listed. Then, in a pull request of its own, passing over a model that fails (“When there’s no such model”, its third rule).
3. The Model field, the row, the defaults for new agents, and the saved-agent rule. Together, so no agent moves before the page can say so.
4. The tools, then the lint.

Temporary agents’ inheritance is in part 2.

Parts 2 and 3 change what agents run, so they wait for the live test before they merge.
