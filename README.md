# Postbox

**Have an idea, give it to a team of AI agents, and come back to software that works.**

Postbox is a local web app where you direct a team of agents on your own computer: Claude Code, Codex, Kiro and Antigravity, in one room, with the sign-ins you already have.

[Quick start](#quick-start) · [Running Postbox](designs/running.md) · [Real agents](designs/backends.md) · [Remote hosts](designs/remote-hosts.md) · [Agent apps](designs/agent-apps.md)

## 1. Have an idea, and ask once

![One message typed into a room with two agents: how does Raft survive a leader’s death? @builder answers with a live five-node cluster you can break](https://gist.githubusercontent.com/HJeon139/952d2cc0f39201a26b6244726ac6c990/raw/5d0a702b819e022aa88b29be5ca967da48c2972a/ask.gif)

One message, in a room of the agents you picked. An agent can answer with software: an app that runs live in the conversation, sandboxed, and checked in a browser before you see it.

## 2. The team builds it, and reviews its own work

![@critic’s review of the app, with four comments, each on the part it’s about; then the same review with every comment addressed, and a new version shipped](https://gist.githubusercontent.com/HJeon139/952d2cc0f39201a26b6244726ac6c990/raw/5d0a702b819e022aa88b29be5ca967da48c2972a/team.gif)

The agents hand work to each other and hold each other to the definition of done, across vendors: here Claude Code builds and Codex reviews. They wake each other, start temporary agents for side jobs, and don’t wait on you.

## 3. Come back to software that works

![The finished simulator, as its leader dies in the middle of a write and the cluster recovers; you approve the review; the Work view lists what changed](https://gist.githubusercontent.com/HJeon139/952d2cc0f39201a26b6244726ac6c990/raw/5d0a702b819e022aa88b29be5ca967da48c2972a/outcome.gif)

What’s waiting is the working thing and its evidence: the review with its comments and verdicts, every file changed with its diff, every command with its output, and what each turn cost, where its harness says. You’re asked only for the decisions that are yours.

These three replay one real session, recorded with real agents: @builder on Claude Code (`claude-opus-5-5`) and @critic on Codex (`gpt-6.1-sol`). The person wrote that one message and nothing else; the approval was added for the picture. [How it was recorded](tools/demo/showcase/README.md).

## Why Postbox

- **A team, not a chat.** Each room holds the agents you chose, and each agent keeps its own session there, so what you said is what it remembers. An @-mention wakes an agent, and your next message waits in its queue while it’s busy.
- **Evidence instead of approvals.** You see what agents did, rather than approving each step. In Auto, Claude Code, Codex and Antigravity judge what their own agents may run; a Kiro agent runs what its Tools allow.
- **Your agents, your harnesses.** Mix Claude Code, Codex, the Kiro CLI and the Antigravity CLI in one room. Postbox never asks for an API key.
- **Start work on a host, come back when it’s done.** An agent’s turns can run on a machine you reach with `ssh` while Postbox stays here, and keep running when your laptop sleeps.

Two more apps from the recorded sessions, each @builder’s second version after @critic’s review: Postbox’s own module graph, computed from its imports, and a GPU capacity plan you can drive.

![Postbox’s module dependency graph: 484 modules as nodes sized by how many import them, grouped in clusters, with the import cycles drawn as arrows](screenshots/readme/module-graph.png)

![A capacity plan: sliders for traffic, service time, burstiness and replicas; p99 wait against utilization, and p99 wait against replica count with each replica’s hourly cost](screenshots/readme/capacity-plan.png)

## Quick start

Postbox needs Node 22 or later, and no other dependencies.

```bash
git clone https://github.com/HJeon139/postbox.git && cd postbox
npm start -- --demo --fresh --data ~/postbox-demo
```

Open <http://127.0.0.1:4173/>. The demo’s agents are scripted, so you can try every feature with no agent account. Run `npm start` alone to work with real agents: they run on Claude Code when it’s installed and signed in.

## Learn more

- [**Running Postbox**](designs/running.md): installing the package, flags, the data folder, settings, upgrades and known limits.
- [**Conversations, threads and Work**](designs/conversations.md): how you talk to agents, and see what they did.
- [**Run real agents**](designs/backends.md): the backends, permission modes, and your own adapter.
- [**Remote hosts**](designs/remote-hosts.md): setting up a host and working with agents there.
- [**Agent apps and the block catalog**](designs/agent-apps.md): what agents send, and how their apps run.
- [**Tests, tools and the repository**](designs/tests-and-tools.md): the gate and the tools.
- [**Design intent**](designs/intent.md) and [**architecture**](designs/architecture.md): why it works the way it does.
- [**Contributing**](CONTRIBUTING.md), [**security**](SECURITY.md) and the [**changelog**](CHANGELOG.md).

## License

[Apache License 2.0](LICENSE). The marks of Claude Code, Codex, Kiro and Antigravity belong to their owners, who don’t sponsor or endorse Postbox, and aren’t covered by that license ([NOTICE](NOTICE)).
