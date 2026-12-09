# agent-board

A Claude Code mod that shows what your subagents are doing, beside the chat.

- **Progress bar above the prompt**: the task list's title, a pill with tasks done out of planned (or subagents finished out of started when there is no task list), the percent, and a `×N` button that opens the Agents pane. `✕` hides the bar until the next task list.
- **Agents pane** (`/agent-board`): cost, tokens and time tiles for the session, then a card for each running and finished subagent with its model, effort, context fill, tokens, estimated cost and time. A subagent waiting on others says so.
- **A Clawd for each tier**, Claude Code's own mascot dressed for the job:

  | Tier | Model | Clawd | While running |
  | --- | --- | --- | --- |
  | heavy | Opus at xhigh or max effort | detective, fedora and magnifier | sweeps the magnifier |
  | careful | other Opus | engineer, hard hat and wrench | turns the wrench |
  | medium | Sonnet | racer, red cap and checkered flag | waves the flag |
  | light | Haiku | astronaut, glass helmet | floats, antenna blinks |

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
