// One Mermaid diagram of each type agents draw in Postbox (designs/*.md has flowcharts, sequence, state and ER
// diagrams), with the parts each type has: shapes, groups, edge labels, notes, activations, a loop, a composite state,
// attributes. diagram-style.spec.mjs draws them all to hold Postbox’s look on every part.

export const SAMPLES = {
  flowchart: `flowchart LR
  subgraph src["Source"]
    order["📦 order"]
    donation("🎁 donation")
  end
  subgraph chk["Check"]
    catalog(["🏷️ catalog"])
    bindery{"bindery check"}
  end
  shelf[("📚 branch shelf")]
  order --> catalog --> shelf
  donation -->|gift| bindery -->|passes| shelf
  bindery -.->|fails| recycle[[recycle]]`,
  sequence: `sequenceDiagram
  autonumber
  participant P as Person
  participant S as Server
  participant A as Agent
  P->>S: send message
  activate S
  S->>A: wake
  Note over S,A: one turn at a time
  loop each tool call
    A->>S: tool result
  end
  A-->>S: reply
  deactivate S
  S-->>P: event stream`,
  state: `stateDiagram-v2
  [*] --> Idle
  Idle --> Working: woken
  state Working {
    [*] --> Thinking
    Thinking --> Tool: calls
    Tool --> Thinking: result
  }
  Working --> Idle: done
  Working --> Failed: error
  note right of Failed: the agent hears why
  Failed --> [*]`,
  er: `erDiagram
  ROOM ||--o{ THREAD : holds
  THREAD ||--|{ ITEM : contains
  AGENT }o--o{ ROOM : joins
  ITEM {
    string id PK
    string threadId FK
    string text
  }`,
  class: `classDiagram
  class Store {
    +open(folder)
    +close()
  }
  class Thread {
    +string id
    +post(item)
  }
  Store "1" --> "many" Thread : keeps`,
};
