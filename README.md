# claude-code-session-sharing

**Share in-progress Claude Code sessions across multiple machines.**

If you use Claude Code on more than one computer, you've probably hit this:
you start a long task on your Linux desktop, walk to your Windows laptop,
and now the context is stranded. The terminal is still open on the other
machine but you can't see what you were doing.

This repo is a working implementation of a simple fix: **auto-snapshot every
open session to a shared git repo, keyed by hostname**. From any machine,
you can list the snapshots and pick up where any of your other machines
left off.

## Demo

```
# Monday on Linux 鈥?you're deep in a project, close the laptop, go to bed
# Tuesday on Windows 鈥?open a new Claude Code terminal

you:    鏈畬鎴愪换鍔￠噷鏈変粈涔?
claude: I see 2 active sessions:
        1. [linux-desktop]   "fixing the auth middleware bug"
           last updated 14h ago
        2. [windows-laptop]  "refactoring the billing module"
           last updated yesterday

you:    缁х画 1
claude: [reads the handoff prompt from linux-desktop's snapshot,
         resumes the auth middleware work]
```

## How it works

Each machine's Claude Code fires a `Stop` hook after every response. The
hook (`snapshot-session.sh` on Linux, `snapshot-session.mjs` on Windows)
does this:

1. Reads the current session transcript from `~/.claude/projects/`
2. Calls `claude -p --model haiku` to generate a structured summary in
   six sections (task, done, in-progress, next steps, files, handoff prompt)
3. Writes the summary to `<sync-repo>/tasks/<hostname>-<session-id>.md`
4. `git pull --rebase && git add && git commit && git push` to the shared repo

Debounced so it only runs at most every 30 minutes per session (no spam
from chatty conversations). User can force an immediate snapshot by asking
Claude to "璁颁竴涓嬭繖涓? / "add to unfinished tasks" 鈥?this runs the script
with `--force` which bypasses both the snapshot debounce AND a separate
5-minute push debounce, so the state reaches the other machine within
seconds.

On normal terminal exit, a `SessionEnd` hook deletes the snapshot (the
terminal closing is the "task done" signal). On abnormal exit (power loss,
crash, closed laptop), the snapshot stays in the repo 鈥?so next time you
open Claude Code anywhere, you can see the unfinished work.

### Why git + hostname-keyed files

- **Git handles sync for free.** No custom server, no auth dance, no
  coordination protocol. Every machine pushes/pulls from the same remote.
- **Different hostnames 鈫?different filenames 鈫?no write conflicts.** Even
  if two machines push at the same second, they touch different files.
- **`git pull --rebase` before push** handles the race cleanly; in practice
  collisions are rare.

### Why Haiku for summarization

Stop hook fires potentially every minute of active work. Running Sonnet or
Opus would be expensive and slow. Haiku is fast, cheap, and the structured
6-section prompt keeps output quality consistent. Cost is negligible on a
Claude Max subscription; see the script for the exact prompt.

## Setup

### Requirements

- Claude Code installed on each machine
- A shared git repo you have push access to (e.g. a private GitHub repo)
- `git`, `bash`, and `claude` CLI on each machine
- `jq` on Linux (Windows version is pure Node.js, no dependency)

### 1. Create your sync repo

```bash
gh repo create your-username/my-claude-sessions --private --clone
```

Or any repo that will hold a `tasks/` directory.

### 2. Clone it to each machine

```bash
# Linux
git clone git@github.com:your-username/my-claude-sessions.git ~/claude-context

# Windows (Git Bash)
git clone git@github.com:your-username/my-claude-sessions.git ~/claude-context
```

The path `~/claude-context` is hardcoded in the scripts 鈥?adjust to taste,
or make it an env var. For the rest of this guide we assume `~/claude-context`.

### 3. Install the scripts

Copy `scripts/*.sh` and `scripts/*.mjs` into `~/claude-context/scripts/` on
each machine:

```bash
cp scripts/*.sh scripts/*.mjs ~/claude-context/scripts/
chmod +x ~/claude-context/scripts/*
```

Commit + push so the scripts live in your sync repo.

### 4. Register the hooks in `~/.claude/settings.json`

**Linux** (bash):

```json
{
  "hooks": {
    "Stop": [{
      "hooks": [{
        "type": "command",
        "command": "$HOME/claude-context/scripts/snapshot-session.sh"
      }]
    }],
    "SessionEnd": [{
      "hooks": [{
        "type": "command",
        "command": "$HOME/claude-context/scripts/cleanup-session.sh"
      }]
    }]
  }
}
```

**Windows** (Node.js 鈥?the `.sh` version won't work due to Windows hook
bugs; see [claude-code-windows-hook](https://github.com/yvoolab/claude-code-windows-hook)
for the underlying pattern):

```json
{
  "hooks": {
    "Stop": [{
      "hooks": [{
        "type": "command",
        "command": "node C:/Users/YOU/claude-context/scripts/snapshot-session.mjs"
      }]
    }],
    "SessionEnd": [{
      "hooks": [{
        "type": "command",
        "command": "node C:/Users/YOU/claude-context/scripts/cleanup-session.mjs"
      }]
    }]
  }
}
```

### 5. Add trigger phrases to your Claude Code rules

In your global `CLAUDE.md` (or per-project), add instructions so Claude knows
what to do when you ask about unfinished tasks:

```markdown
## Unfinished tasks (cross-machine)

Every Claude Code session is auto-snapshotted to `~/claude-context/tasks/
<hostname>-<session-id>.md` and synced via git.

**Trigger phrases**:
- "what's in my unfinished tasks?" / "鏈畬鎴愪换鍔￠噷鏈変粈涔?
  鈫?read `~/claude-context/tasks/*.md`, sort by frontmatter `updated`
    descending, list title/machine/time
- user picks one 鈫?read the "## Handoff prompt" section, resume from there
- "add this to unfinished tasks" / "璁颁竴涓嬭繖涓?
  鈫?run `~/claude-context/scripts/snapshot-session.sh --force`
    (or `.mjs` on Windows) + confirm push

**Task complete = close the terminal.** The system does not support
"mark done but keep terminal open" 鈥?the next Stop hook would just
re-snapshot the session. To archive, /exit or close the terminal;
SessionEnd hook will clean up the snapshot automatically.
```

That's it. Open a new Claude Code session on either machine and the
snapshots start flowing.

## Design notes

### The terminal-as-task contract

The mental model that makes this system clean:

- **One task = one terminal window**
- **Manually closing the terminal = task completed** 鈫?cleanup deletes the snapshot
- **Terminal still open when shutting down / crashing = task unfinished** 鈫?snapshot stays
- **Everything else is irrelevant** (screen locking, laptop closing, switching windows, etc.)

If you violate this contract (e.g. use one terminal for multiple tasks back
to back), the snapshots may misrepresent your current state. Works great
if you adopt the contract.

### What this does NOT cover

- **Cloud Claude sessions** (claude.ai web, mobile app, API calls) 鈥?those
  don't have local transcript files or hook events, so they're outside the
  scope. They're already accessible from any device so they don't need this
  system anyway.
- **Non-Claude-Code workflows** 鈥?this is specifically for Claude Code CLI
  sessions. Not applicable to IDE plugins, VSCode extensions, etc.

## Related

- [claude-code-windows-hook](https://github.com/yvoolab/claude-code-windows-hook)
  鈥?The underlying Node.js hook template that makes the Windows side work.
  Claude Code's bash hooks have documented bugs on Windows; the Node.js
  pattern bypasses them. Extracted as a standalone utility.

## License

MIT 鈥?use freely, modify, redistribute.

## Contributing

Found a design limitation or have an improvement? Open an issue or PR.

## Author

[@yvoolab](https://github.com/yvoolab)
