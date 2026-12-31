# classroom-mcp

Read-only **Google Classroom** MCP server for students (Claude Desktop, Claude Code, Cursor, VS Code). Lists active classes, assignments with your submission status/grades, and announcements—cannot submit, post, or modify anything.

## Install

**Windows** (Command Prompt or PowerShell):
```powershell
powershell -NoProfile -ExecutionPolicy ByPass -c "irm https://raw.githubusercontent.com/OmarNiazi/classroom-mcp/main/install.ps1 | iex"
```

**macOS / Linux** (Terminal):
```sh
curl -LsSf https://raw.githubusercontent.com/OmarNiazi/classroom-mcp/main/install.sh | sh
```

The installer adds [uv](https://docs.astral.sh/uv/) if missing, registers `classroom-mcp` in detected AI apps (backing up existing configs), and opens Google sign-in:
1. Pick your Classroom Google account.
2. On **"Google hasn't verified this app"**, click **Advanced -> Go to classroom-mcp (unsafe)**.
3. Leave all read-only permission boxes ticked, then quit and reopen your AI app (Windows: tray icon -> Quit; macOS: `Cmd+Q`).

## Commands & Manual Setup
```sh
uvx --managed-python classroom-mcp@latest setup   # install or update (refreshes uv cache)
uvx --managed-python classroom-mcp remove         # unregister from AI apps
uvx --managed-python classroom-mcp login          # sign in now (otherwise starts on first use)
uvx --managed-python classroom-mcp logout         # revoke Google access and delete local token
uvx --managed-python classroom-mcp status         # check sign-in status and token path
```
For other MCP hosts (e.g. VS Code `.vscode/mcp.json`):
```json
{ "servers": { "google-classroom": { "command": "uvx", "args": ["--managed-python", "classroom-mcp"] } } }
```

## Tools & Privacy
- `get_all_courses` — active enrolled classes.
- `get_assessment_items` — coursework, due dates, grades, attachment names, and your submission status (`only_pending` filter).
- `read_stream_announcements` — course announcements, newest first.

Everything runs locally with no project servers or analytics. Your OAuth token stays in `%LOCALAPPDATA%\classroom-mcp\` (Windows), `~/Library/Application Support/classroom-mcp/` (macOS), or `~/.config/classroom-mcp/` (Linux). See [PRIVACY.md](https://github.com/OmarNiazi/classroom-mcp/blob/main/PRIVACY.md) and [SECURITY.md](https://github.com/OmarNiazi/classroom-mcp/blob/main/SECURITY.md).

## Troubleshooting
- **"Access blocked" / school account:** School-managed Workspace accounts often block unverified third-party apps; only your school IT admin can allow it (personal Google accounts work).
- **Missing in Claude Desktop:** Quit Claude Desktop completely from the system tray / `Cmd+Q`, re-run `setup`, then reopen it.
- **`uvx` not found:** Restart your computer or use the full path (`~/.local/bin/uvx` or `C:\\Users\\<you>\\.local\\bin\\uvx.exe`).
- **Limits:** Active classes only; attachment downloads need Drive scope (not enabled); unverified app has a 100-user cap; desktop-only for now.

## Development
```sh
git clone https://github.com/OmarNiazi/classroom-mcp && cd classroom-mcp
uv sync && uv run pytest
uv run classroom-mcp
```
Env overrides: `CLASSROOM_MCP_CLIENT_SECRETS` (custom Desktop OAuth JSON), `CLASSROOM_MCP_CONFIG_DIR` (alternate token dir). Architecture notes: [docs/DECISIONS.md](https://github.com/OmarNiazi/classroom-mcp/blob/main/docs/DECISIONS.md). License: [MIT](https://github.com/OmarNiazi/classroom-mcp/blob/main/LICENSE).
