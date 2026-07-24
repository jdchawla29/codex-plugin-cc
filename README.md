# codex-app: Codex daemon plugin for Claude Code

Fork of [openai/codex-plugin-cc](https://github.com/openai/codex-plugin-cc) that attaches to the
Codex app-server daemon instead of spawning private headless instances. Sessions created from
Claude Code are the same sessions the Codex desktop app shows: named, persistent, resumable from
either side.

## Divergences from upstream

- **Transport.** When the daemon's control socket (`$CODEX_HOME/app-server-control/app-server-control.sock`)
  is live, all commands speak WebSocket-over-unix to it directly (`CODEX_APP_ATTACH=auto|daemon|spawn`;
  `spawn` restores upstream behavior). The broker is bypassed in daemon mode; the daemon's own
  concurrency and `-32001` backpressure apply. `initialize` declares `experimentalApi`.
- **Sessions.** `sessions` lists the daemon's threads; `task --thread <id>` resumes any of them;
  `steer <job> <text>` injects guidance into a running job's turn.
- **Worktrees.** `task --worktree <name> [--worktree-ref <ref>]` creates or reuses a detached
  worktree under `~/.codex-app/worktrees/<name>/<repo>` (honoring `.worktreeinclude`) and scopes the
  thread's runtime workspace roots to it. Unlike `$CODEX_HOME/worktrees`, these are not GC'd.
- **Environments.** `task --env` runs the repo's `.codex/environments/environment.toml` setup script
  in the task cwd before dispatch (the protocol's `environments` field selects but does not
  provision) and selects the local environment on the thread.
- **Approvals.** `task --approvals <never|on-request|on-failure|untrusted>` sets the thread's
  approval policy and routes the approvals reviewer to the user (overriding a configured guardian
  for that thread only). Requests surface as pending records on the job; `approve <job> [--session]`
  / `deny <job>` answer them; unanswered requests decline after 15 minutes. Default remains `never`.
- **Lifecycle.** Session end never tears down a daemon the plugin did not spawn.

Command namespace is `/codex-app:*` so this can be installed alongside the upstream plugin.

---

Use Codex from inside Claude Code for code reviews or to delegate tasks to Codex.

This plugin is for Claude Code users who want an easy way to start using Codex from the workflow
they already have.

<video src="./docs/plugin-demo.webm" controls muted playsinline autoplay></video>

## What You Get

- `/codex-app:review` for a normal read-only Codex review
- `/codex-app:adversarial-review` for a steerable challenge review
- `/codex-app:rescue`, `/codex-app:transfer`, `/codex-app:status`, `/codex-app:result`, and `/codex-app:cancel` to delegate work, hand off sessions, and manage background jobs

## Requirements

- **ChatGPT subscription (incl. Free) or OpenAI API key.**
  - Usage will contribute to your Codex usage limits. [Learn more](https://developers.openai.com/codex/pricing).
- **Node.js 18.18 or later**

## Install

Add the marketplace in Claude Code:

```bash
/plugin marketplace add ~/dev/codex-plugin-cc
```

Install the plugin:

```bash
/plugin install codex-app@codex-app
```

Reload plugins:

```bash
/reload-plugins
```

Then run:

```bash
/codex-app:setup
```

`/codex-app:setup` will tell you whether Codex is ready. If Codex is missing and npm is available, it can offer to install Codex for you.

If you prefer to install Codex yourself, use:

```bash
npm install -g @openai/codex
```

If Codex is installed but not logged in yet, run:

```bash
!codex login
```

After install, you should see:

- the slash commands listed below
- the `codex-app:codex-rescue` subagent in `/agents`

One simple first run is:

```bash
/codex-app:review --background
/codex-app:status
/codex-app:result
```

## Usage

### `/codex-app:review`

Runs a normal Codex review on your current work. It gives you the same quality of code review as running `/review` inside Codex directly.

> [!NOTE]
> Code review especially for multi-file changes might take a while. It's generally recommended to run it in the background.

Use it when you want:

- a review of your current uncommitted changes
- a review of your branch compared to a base branch like `main`

Use `--base <ref>` for branch review. It also supports `--wait` and `--background`. It is not steerable and does not take custom focus text. Use [`/codex-app:adversarial-review`](#codex-appadversarial-review) when you want to challenge a specific decision or risk area.

Examples:

```bash
/codex-app:review
/codex-app:review --base main
/codex-app:review --background
```

This command is read-only and will not perform any changes. When run in the background you can use [`/codex-app:status`](#codex-appstatus) to check on the progress and [`/codex-app:cancel`](#codex-appcancel) to cancel the ongoing task.

### `/codex-app:adversarial-review`

Runs a **steerable** review that questions the chosen implementation and design.

It can be used to pressure-test assumptions, tradeoffs, failure modes, and whether a different approach would have been safer or simpler.

It uses the same review target selection as `/codex-app:review`, including `--base <ref>` for branch review.
It also supports `--wait` and `--background`. Unlike `/codex-app:review`, it can take extra focus text after the flags.

Use it when you want:

- a review before shipping that challenges the direction, not just the code details
- review focused on design choices, tradeoffs, hidden assumptions, and alternative approaches
- pressure-testing around specific risk areas like auth, data loss, rollback, race conditions, or reliability

Examples:

```bash
/codex-app:adversarial-review
/codex-app:adversarial-review --base main challenge whether this was the right caching and retry design
/codex-app:adversarial-review --background look for race conditions and question the chosen approach
```

This command is read-only. It does not fix code.

### `/codex-app:rescue`

Hands a task to Codex through the `codex-app:codex-rescue` subagent.

Use it when you want Codex to:

- investigate a bug
- try a fix
- continue a previous Codex task
- take a faster or cheaper pass with a smaller model

> [!NOTE]
> Depending on the task and the model you choose these tasks might take a long time and it's generally recommended to force the task to be in the background or move the agent to the background.

It supports `--background`, `--wait`, `--resume`, and `--fresh`. If you omit `--resume` and `--fresh`, the plugin can offer to continue the latest rescue thread for this repo.

Examples:

```bash
/codex-app:rescue investigate why the tests started failing
/codex-app:rescue fix the failing test with the smallest safe patch
/codex-app:rescue --resume apply the top fix from the last run
/codex-app:rescue --model gpt-5.4-mini --effort medium investigate the flaky integration test
/codex-app:rescue --model spark fix the issue quickly
/codex-app:rescue --background investigate the regression
```

You can also just ask for a task to be delegated to Codex:

```text
Ask Codex to redesign the database connection to be more resilient.
```

**Notes:**

- if you do not pass `--model` or `--effort`, Codex chooses its own defaults.
- if you say `spark`, the plugin maps that to `gpt-5.3-codex-spark`
- follow-up rescue requests can continue the latest Codex task in the repo

### `/codex-app:transfer`

Creates a persistent Codex thread from the current Claude Code session and prints a `codex resume <session-id>` command.

Use it when you started a debugging or implementation conversation in Claude Code and want to continue that same context directly in Codex.

Examples:

```bash
/codex-app:transfer
/codex-app:transfer --source ~/.claude/projects/-Users-me-repo/<session-id>.jsonl
```

The plugin's existing `SessionStart` hook supplies the current transcript path automatically; `--source` is available as a manual override. The transfer uses Codex's external-agent session importer, so it follows the same conversion rules as importing Claude history in the Codex App and creates visible turns that can be continued in the App or TUI. The source must be under `~/.claude/projects`, and older Codex versions that do not expose session import must be upgraded before using this command.

### `/codex-app:status`

Shows running and recent Codex jobs for the current repository.

Examples:

```bash
/codex-app:status
/codex-app:status task-abc123
```

Use it to:

- check progress on background work
- see the latest completed job
- confirm whether a task is still running

### `/codex-app:result`

Shows the final stored Codex output for a finished job.
When available, it also includes the Codex session ID so you can reopen that run directly in Codex with `codex resume <session-id>`.

Examples:

```bash
/codex-app:result
/codex-app:result task-abc123
```

### `/codex-app:cancel`

Cancels an active background Codex job.

Examples:

```bash
/codex-app:cancel
/codex-app:cancel task-abc123
```

### `/codex-app:setup`

Checks whether Codex is installed and authenticated.
If Codex is missing and npm is available, it can offer to install Codex for you.

You can also use `/codex-app:setup` to manage the optional review gate.

#### Enabling review gate

```bash
/codex-app:setup --enable-review-gate
/codex-app:setup --disable-review-gate
```

When the review gate is enabled, the plugin uses a `Stop` hook to run a targeted Codex review based on Claude's response. If that review finds issues, the stop is blocked so Claude can address them first.

> [!WARNING]
> The review gate can create a long-running Claude/Codex loop and may drain usage limits quickly. Only enable it when you plan to actively monitor the session.

## Typical Flows

### Review Before Shipping

```bash
/codex-app:review
```

### Hand A Problem To Codex

```bash
/codex-app:rescue investigate why the build is failing in CI
```

### Start Something Long-Running

```bash
/codex-app:adversarial-review --background
/codex-app:rescue --background investigate the flaky test
```

Then check in with:

```bash
/codex-app:status
/codex-app:result
```

## Codex Integration

The Codex plugin wraps the [Codex app server](https://developers.openai.com/codex/app-server). It uses the global `codex` binary installed in your environment and [applies the same configuration](https://developers.openai.com/codex/config-basic).

### Common Configurations

If you want to change the default reasoning effort or the default model that gets used by the plugin, you can define that inside your user-level or project-level `config.toml`. For example to always use `gpt-5.4-mini` on `high` for a specific project you can add the following to a `.codex/config.toml` file at the root of the directory you started Claude in:

```toml
model = "gpt-5.4-mini"
model_reasoning_effort = "high"
```

Your configuration will be picked up based on:

- user-level config in `~/.codex/config.toml`
- project-level overrides in `.codex/config.toml`
- project-level overrides only load when the [project is trusted](https://developers.openai.com/codex/config-advanced#project-config-files-codexconfigtoml)

Check out the Codex docs for more [configuration options](https://developers.openai.com/codex/config-reference).

### Moving The Work Over To Codex

Delegated tasks and any [stop gate](#what-does-the-review-gate-do) run can also be directly resumed inside Codex by running `codex resume` either with the specific session ID you received from running `/codex-app:result` or `/codex-app:status` or by selecting it from the list.

This way you can review the Codex work or continue the work there.

## FAQ

### Do I need a separate Codex account for this plugin?

If you are already signed into Codex on this machine, that account should work immediately here too. This plugin uses your local Codex CLI authentication.

If you only use Claude Code today and have not used Codex yet, you will also need to sign in to Codex with either a ChatGPT account or an API key. [Codex is available with your ChatGPT subscription](https://developers.openai.com/codex/pricing/), and [`codex login`](https://developers.openai.com/codex/cli/reference/#codex-app-login) supports both ChatGPT and API key sign-in. Run `/codex-app:setup` to check whether Codex is ready, and use `!codex login` if it is not.

### Does the plugin use a separate Codex runtime?

No. This plugin delegates through your local [Codex CLI](https://developers.openai.com/codex/cli/) and [Codex app server](https://developers.openai.com/codex/app-server/) on the same machine.

That means:

- it uses the same Codex install you would use directly
- it uses the same local authentication state
- it uses the same repository checkout and machine-local environment

### Will it use the same Codex config I already have?

Yes. If you already use Codex, the plugin picks up the same [configuration](#common-configurations).

### Can I keep using my current API key or base URL setup?

Yes. Because the plugin uses your local Codex CLI, your existing sign-in method and config still apply.

If you need to point the built-in OpenAI provider at a different endpoint, set `openai_base_url` in your [Codex config](https://developers.openai.com/codex/config-advanced/#config-and-state-locations).
