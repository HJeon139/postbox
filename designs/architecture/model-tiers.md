# Model tiers: an agent runs its harness’s newest model of a tier

Part of [the architecture](../architecture.md). **Status: proposed, 2 January 2027** ([#2980](https://github.com/HJeon139/postbox/issues/2980)). Nothing here is built.

**Why.** Postbox starts agents on a model ID written in its code and saves it as if the person had chosen it, so an agent stays on that version for good. The owner ruled on 17 December 2026 that no model ID is written into the code, and on 2 January 2027 asked that every harness be asked for its newest model by tier.

**Decision.** An agent is set to a tier (low, medium or high) or to a model someone named. A tier becomes a model each time a process starts for the agent, from the last list its harness gave, here or on its host. A named model never moves.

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

| Harness | Low | Medium | High | New agent | Source |
|---|---|---|---|---|---|
| Claude Code | Haiku | Sonnet | Opus | High | The owner. Its short-name rows (`opus`) say which version is current, so they decide before any sorting of ours |
| Codex | Luna | Sol, then Terra | Astra | High | [Codex’s models page](https://learn.chatgpt.com/docs/models.md): Astra “for the hardest end-to-end work”, Sol “for everyday work”, Luna for high-volume tasks |
| Antigravity | Helium, then Hydrogen | Neon | Carbon | Medium | [Google’s model list](https://aistudio.google.com/docs/models): Carbon is “our strongest reasoning model”, and Helium is for “high-volume workloads”. [Google on Neon](https://blog.google/innovation-and-ai/models-and-research/gemini-models/introducing-gemini-4-neon/): it “balances depth and efficiency” |
| Kiro | Haiku | Sonnet | Opus | `auto` | Claude’s families, where Kiro lists them. `auto` is Kiro’s own default (`default_model`) |

- **Fable stays out of the tiers,** as the owner named Opus for high. The advisor and the stand-in keep their own “strongest” tables.
- **Antigravity’s new agents start on medium** because agy itself does: [its docs](https://antigravity.google/docs/models) make Neon the default for a new conversation. Google has no stated ranking beyond the descriptions above. Its orchestrator IDs pair two models, so no tier picks one.
- **Where IDs name their effort, as agy’s do,** the tier picks the family and the agent’s effort picks the ID. Extra high and max take the highest one listed.
- **`small` becomes the low tier,** and its table goes. It gains Helium, ahead of Hydrogen.
- **Codex’s `isDefault` and descriptions aren’t used.** The docs define `isDefault` as the recommended default, not the strongest, and a description is prose.
- **Known limit:** no harness reports a tier. A vendor that renames its families, as Google did with Gemini 4, needs a word added here. Until then, agents stay on the newest model of the families we know.

## What is stored

`DATA_FORMAT` stays at 5. The agent keeps `model`, an ID, and gains one field:

```json
{ "model": "claude-opus-5-5", "modelTier": { "tier": "high", "filled": "claude-opus-5-5" } }
```

- An older Postbox ignores `modelTier` and runs `model`, as it does today.
- The tier holds only while `model` equals `filled`. So if the person names a model in an older Postbox, that choice wins after the next upgrade.
- `model` isn’t rewritten when a tier moves. It’s empty if the harness has never listed.
- The page, `agents.json` and the API give a tier as `model: "high"`. The server turns it into the field.

## When an agent moves

- **Only when a process starts for it.** A running turn keeps its model. So does a Claude Code process that outlives its turn: a message enters it only if the start arguments match, so for a live process the tier is the model it started with. Otherwise a moved tier would hold messages back.
- **The conversation is kept.** `--model` decides on a resumed Claude Code session ([its docs](https://code.claude.com/docs/en/model-config)). Codex takes the model for that turn and later ones, and adds a one-time model-switch instruction ([app-server docs](https://learn.chatgpt.com/docs/app-server)). Kiro and agy take `--model` on each run. No test was found that resumes a conversation on another model on those two, so the live test covers it.
- **The first turn after a move reads the conversation with no cache** on Claude Code: “each model has its own cache” ([its docs](https://code.claude.com/docs/en/prompt-caching)). We assume the same elsewhere. It’s paid once per conversation per move, and moves follow model releases.
- **Codex on `auto` doesn’t move in an existing conversation:** a resumed thread keeps the model it opened with. That’s why new Codex agents get a tier. `auto` can still be picked, and agents on it stay on it, since it means the person’s Codex configuration decides.
- **A tier is looked up where the agent runs.** On 2 January 2027 `opus` meant Opus 5.5 on a Mac with Claude Code 2.1.339 and Opus 5.6 on a host with 2.1.358. Two agents on high, one on each, run different models, and both are right. Copying an agent to another computer copies its tier, not the ID it means here.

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

Every process start uses the last list and never waits. Beside it, Postbox asks the harness again if the CLI’s file changed since the last list, or the list is over an hour old. It also asks once as it starts, for each harness an agent uses. A host is asked when it connects, and then hourly while its agents work, through the daemon’s existing `models` message. So the first turn after a CLI update can still run the old model, and the next start runs the new one.

Measured here on 2 January 2027, three runs each: Claude Code answers in 0.13 s, Codex in 0.08 s, Kiro in 0.6 s and agy in 1.5 to 5.6 s. None runs a model.

## When there’s no such model

1. **The harness doesn’t list the tier** (Kiro’s high, here): the next lower tier it lists, then the harness’s own default. Never a higher one, which would cost more than was asked. The Model field offers only the tiers the harness lists.
2. **It has never listed:** the harness’s own word. That’s `opus`, `sonnet` or `haiku` on Claude Code, `auto` on Kiro, and no model named on Codex and agy.
3. **The sign-in can’t run it:** a model whose last turn there failed before its first step (`server/model-runs.mjs`) is passed over for a day, for the next newest in its family, then the next tier down. The turn that found out starts again on that model by itself, once. If every one has failed, the newest runs, since the cause is then probably not the model.

## Agents already saved

**The log can’t say who chose a model.** A `persona` event holds the whole agent and no chooser, and a snapshot deletes the events before it. So the rule is by value. An agent or a saved boilerplate moves to its harness’s default tier when its model is exactly one Postbox has filled in: `claude-opus-5-5` on Claude Code, `gemini-4-hydrogen-high` or `gemini-3.8-flash-high` on Antigravity. Temporary agents are left alone, since a parent may have named theirs.

- It runs once per agent, as the store loads, and a later choice of the same ID stays.
- **Who it would surprise:** someone who chose one of those IDs on purpose, to stay on it. They’d move at the next newer model, and the Model field shows the tier. Typing the ID again pins it.
- **Who it misses:** an agent Postbox gave another ID, because its harness didn’t list the default. Nothing marks that, so it stays where it is.
- **It also moves agents whose ID a setup file or script named,** if it’s one of these three. In one live room, a lead agent was given `claude-opus-5-5` by its setup file and a second by a script that copied the first, and both would move. The leads on Codex and Antigravity were given other IDs, so they stay until someone sets them to a tier.
- Those three IDs are the only dated ones left in the code, as facts about old records. The lint allows that one table by name.

## What the person sees

- **The Model field** takes a tier or any ID. Its suggestions start with the tiers, each with its model now: `high`, “High, now Opus 5.6”.
- **The agent’s row** says “High (Opus 5.6)”.
- **“Not the model you set”** compares the model that answered with the one Postbox asked for when that process started, which the session keeps. So a tier that moved raises nothing, and a harness that ran something else still does.

## What holds it

- A lint fails on a dated model ID in a string in `server/`, `shared/` or `app/`. Comments and fixtures are free.
- Tests use made-up future IDs, so they pass only if the value came from a list.
- The UAT tools take tiers as defaults, resolved once at the start of a run. They still take an exact ID, and record the one that ran. The models fixed on purpose, for the #2574 study and the #1606 and #2520 tests, stay.

## Order of work

1. The tier function and `small` on it, and lists that refresh by themselves.
2. The stored tier, its resolution at process start, and the fallbacks.
3. The Model field, the row, the defaults for new agents, and the saved-agent rule. Together, so no agent moves before the page can say so.
4. The tools, then the lint.

Temporary agents’ inheritance is in part 2.

Parts 2 and 3 change what agents run, so they wait for the live test before they merge.
