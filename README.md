# agent-board

A Claude Code mod that shows what your subagents are doing, beside the chat.

- **Progress bar above the prompt**: the task list's title, a pill with tasks done out of planned (or subagents finished out of started when there is no task list), the percent, and a `×N` button that opens the Agents pane. The bar stays in every session, showing Idle or Working and the working time when there is nothing to count; while Claude works a glow runs along the track. `✕` hides it until the next task list or subagent.
- **Agents pane** (`/agent-board`): cost, tokens and time tiles for the session (time counts only while Claude or a subagent is working), then two sections:
  - **Orchestrator**: the main chat, which hands work to the subagents. Its Clawd wears its model's look, and its card shows the model and effort, the task list's progress, its own tokens and cost, and whether it is working or idle.
  - **Subagents** (shown once there are any): a card for each running and finished subagent with its model, effort, context fill, tokens, estimated cost and time. A subagent waiting on others says so.
- **A Clawd dressed for each job**, Claude Code's own mascot, chosen from the subagent's type and description (the first match wins):

  | Job | Picked for | Clawd | While running |
  | --- | --- | --- | --- |
  | fixer | fix, bug, debug, crash, error | hard hat and wrench | turns the wrench, throws sparks |
  | tester | test, verify, QA | lab goggles and flask | the flask bubbles |
  | reviewer | review, audit, security | fedora and magnifier | sweeps the magnifier |
  | reader | research, read, search, explore, summarize; Explore and web-fetch agents | round glasses and a book | turns the page |
  | designer | design, UI, CSS, layout, logo | beret, palette and brush | dabs the brush |
  | planner | plan, architect, roadmap; Plan agents | pencil and checklist clipboard | ticks the boxes |
  | shipper | deploy, ship, release, publish | flight goggles and rocket | the rocket lifts off |
  | cleaner | clean up, lint, refactor | bandana and broom | sweeps up dust |
  | analyst | data, analyze, metrics, SQL | glasses and an easel chart | the bars grow |
  | coder | implement, code, build, feature, API | headphones and a laptop | code types itself in |
  | writer | write, draft, README, docs, poem | quill and paper | writes lines |

  When no job matches, the model picks the look. The Orchestrator's Clawd always wears its model's:

  | Model | Clawd | While running |
  | --- | --- | --- |
  | Haiku | astronaut, glass helmet | floats, antenna blinks |
  | Sonnet | racer, red cap and checkered flag | waves the flag |
  | Opus | conductor, top hat, bow tie and baton | beats time, music notes rise |
  | Fable | wizard, starry hat and wand | the stars and wand twinkle |

- **Effort on every card**, in its own colour: low, medium, high, extra (xhigh), max, or **ultracode** when "ultracode" was in the prompt that started the turn or in the Agent call's own prompt. The model's name is always shown in full; the stats give way first on a narrow pane.

See every look animated, with example cards, in [preview/clawds.html](preview/clawds.html) ([open it in a browser](https://htmlpreview.github.io/?https://github.com/zade-afk/agent-board/blob/main/preview/clawds.html)), and the pane's Orchestrator and Subagents sections with the bar in [preview/pane.html](preview/pane.html) ([open it in a browser](https://htmlpreview.github.io/?https://github.com/zade-afk/agent-board/blob/main/preview/pane.html)).

The desktop app draws the cards and bar as pictures; a terminal gets the same content as text.

Cost is an estimate from Claude Code's own `/cost` figures, not a bill. The mod uses no model tokens: it adds nothing to the prompt and gives the model no tools.

## Install

At the prompt of a terminal session:

```
/plugin install agent-board --marketplace zade-afk/agent-board
```

From a shell:

```
claude plugin install agent-board --marketplace zade-afk/agent-board
```

Answer `y` to add the marketplace, then pick the user scope so it loads in every session.

In the desktop app, where `/plugin` does not run: click + next to the prompt box, then Plugins, Add marketplace with `zade-afk/agent-board`, then Add plugin.

## Credit

The look of the bar and the pane follows JohnnyVizz's [savvy-progress](https://github.com/JohnnyVizz/claude-kit/tree/main/plugins/savvy-progress) mod; the code here is separate.

## License

MIT
