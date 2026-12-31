import json
import subprocess
import sys

import pytest

from classroom_mcp import __main__ as cli
from classroom_mcp import hosts

CMD = r"C:\Users\Student\.local\bin\uvx.exe"
ARGS = ["--managed-python", "classroom-mcp"]
_REAL_CLAUDE_DESKTOP_RUNNING = hosts.claude_desktop_running


@pytest.fixture(autouse=True)
def claude_desktop_closed(monkeypatch):
    """Never look at the real process list: a developer's open Claude Desktop
    would make setup wait. Tests that need it running override this."""
    monkeypatch.setattr(hosts, "claude_desktop_running", lambda platform=None: False)


def host(tmp_path, name="claude_desktop_config.json"):
    return hosts.JsonHost(hosts.CLAUDE_DESKTOP, "Claude Desktop", tmp_path / name)


def read(path):
    return json.loads(path.read_text(encoding="utf-8"))


# --- finding apps ------------------------------------------------------------


def test_windows_finds_regular_and_store_claude_desktop(tmp_path):
    appdata, local = tmp_path / "Roaming", tmp_path / "Local"
    (appdata / "Claude").mkdir(parents=True)
    store = local / "Packages" / "Claude_abc123" / "LocalCache" / "Roaming" / "Claude"
    store.mkdir(parents=True)
    (local / "Packages" / "Claude_unused").mkdir()  # Store package with no config dir

    found = hosts.json_hosts("win32", {"APPDATA": str(appdata), "LOCALAPPDATA": str(local)}, tmp_path)
    assert [(h.label, h.path) for h in found] == [
        ("Claude Desktop", appdata / "Claude" / "claude_desktop_config.json"),
        ("Claude Desktop (Store)", store / "claude_desktop_config.json"),
    ]


def test_macos_and_linux_paths(tmp_path):
    (tmp_path / "Library" / "Application Support" / "Claude").mkdir(parents=True)
    (tmp_path / ".config" / "Claude").mkdir(parents=True)
    (tmp_path / ".cursor").mkdir()

    mac = hosts.json_hosts("darwin", {}, tmp_path)
    assert [h.path for h in mac] == [
        tmp_path / "Library" / "Application Support" / "Claude" / "claude_desktop_config.json",
        tmp_path / ".cursor" / "mcp.json",
    ]
    linux = hosts.json_hosts("linux", {}, tmp_path)
    assert linux[0].path == tmp_path / ".config" / "Claude" / "claude_desktop_config.json"


def test_apps_that_are_not_installed_are_skipped(tmp_path):
    assert hosts.json_hosts("win32", {"APPDATA": str(tmp_path)}, tmp_path) == []


# --- registering -------------------------------------------------------------


def test_creates_config_when_missing(tmp_path):
    h = host(tmp_path)
    result = hosts.register_json(h, CMD, ARGS)
    assert result.status == "added"
    assert read(h.path) == {"mcpServers": {"google-classroom": {"command": CMD, "args": ARGS}}}
    assert not h.path.with_name(h.path.name + hosts.BACKUP_SUFFIX).exists()


def test_merges_without_touching_other_servers_or_settings(tmp_path):
    h = host(tmp_path)
    original = {
        "mcpServers": {"other": {"command": "node", "args": ["x.js"], "env": {"KEY": "v"}}},
        "preferences": {"theme": "dark", "caf\u00e9": True},
    }
    h.path.write_text(json.dumps(original), encoding="utf-8")

    assert hosts.register_json(h, CMD, ARGS).status == "added"
    config = read(h.path)
    assert config["preferences"] == original["preferences"]
    assert config["mcpServers"]["other"] == original["mcpServers"]["other"]
    assert config["mcpServers"]["google-classroom"] == {"command": CMD, "args": ARGS}
    # The original was backed up byte for byte.
    assert read(h.path.with_name(h.path.name + hosts.BACKUP_SUFFIX)) == original


def test_replaces_an_old_registration(tmp_path):
    h = host(tmp_path)
    old = {"mcpServers": {"google-classroom": {"command": "C:\\Python313\\python.exe", "args": ["server.py"]}}}
    h.path.write_text(json.dumps(old), encoding="utf-8")
    assert hosts.register_json(h, CMD, ARGS).status == "updated"
    assert read(h.path)["mcpServers"]["google-classroom"] == {"command": CMD, "args": ARGS}


def test_running_twice_changes_nothing(tmp_path):
    h = host(tmp_path)
    hosts.register_json(h, CMD, ARGS)
    before = h.path.read_bytes()
    assert hosts.register_json(h, CMD, ARGS).status == "unchanged"
    assert h.path.read_bytes() == before


def test_tolerates_bom_and_empty_files(tmp_path):
    h = host(tmp_path)
    h.path.write_bytes(b"\xef\xbb\xbf" + json.dumps({"mcpServers": {}}).encode())
    assert hosts.register_json(h, CMD, ARGS).status == "added"
    assert not h.path.read_bytes().startswith(b"\xef\xbb\xbf")

    h2 = host(tmp_path, "empty.json")
    h2.path.write_text("   \n", encoding="utf-8")
    assert hosts.register_json(h2, CMD, ARGS).status == "added"


@pytest.mark.parametrize("content", ["{not json", "[1, 2]", '{"mcpServers": []}'])
def test_never_rewrites_a_file_it_does_not_understand(tmp_path, content):
    h = host(tmp_path)
    h.path.write_text(content, encoding="utf-8")
    result = hosts.register_json(h, CMD, ARGS)
    assert result.status == "skipped"
    assert h.path.read_text(encoding="utf-8") == content


def test_remove_takes_out_only_this_server(tmp_path):
    h = host(tmp_path)
    h.path.write_text(json.dumps({"mcpServers": {"other": {"command": "x"}}, "preferences": {}}), encoding="utf-8")
    hosts.register_json(h, CMD, ARGS)

    assert hosts.unregister_json(h).status == "removed"
    assert read(h.path) == {"mcpServers": {"other": {"command": "x"}}, "preferences": {}}
    assert hosts.unregister_json(h).status == "not-present"


def test_remove_when_config_missing(tmp_path):
    assert hosts.unregister_json(host(tmp_path)).status == "not-present"


# --- Claude Code ---------------------------------------------------------------


@pytest.fixture
def fake_claude(monkeypatch):
    calls = []
    outcome = {"add": 0}

    def run(cmd, **kwargs):
        calls.append(cmd[1:])
        code = outcome["add"] if cmd[2] == "add" else 0
        return subprocess.CompletedProcess(cmd, code, stdout="", stderr="boom" if code else "")

    monkeypatch.setattr(hosts.shutil, "which", lambda name: f"/bin/{name}")
    monkeypatch.setattr(hosts.subprocess, "run", run)
    return calls, outcome


def test_claude_code_registration_replaces_previous(fake_claude):
    calls, _ = fake_claude
    result = hosts.register_claude_code(CMD, ARGS)
    assert result.status == "added"
    assert calls == [
        ["mcp", "remove", "--scope", "user", "google-classroom"],
        ["mcp", "add", "--scope", "user", "google-classroom", "--", CMD, *ARGS],
    ]


def test_claude_code_failure_is_reported(fake_claude):
    _, outcome = fake_claude
    outcome["add"] = 1
    result = hosts.register_claude_code(CMD, ARGS)
    assert result.status == "failed" and result.detail == "boom"


# --- CLI -----------------------------------------------------------------------


def test_setup_with_no_apps_prints_manual_instructions(monkeypatch, capsys):
    monkeypatch.setattr(hosts, "json_hosts", lambda: [])
    monkeypatch.setattr(hosts, "claude_code_installed", lambda: False)
    assert cli.main(["setup"]) == 1
    out = capsys.readouterr().out
    assert "No supported apps found" in out
    assert "--managed-python classroom-mcp" in out


def test_setup_registers_then_signs_in(tmp_path, monkeypatch, capsys):
    h = host(tmp_path)
    monkeypatch.setattr(hosts, "json_hosts", lambda: [h])
    monkeypatch.setattr(hosts, "claude_code_installed", lambda: False)
    monkeypatch.setattr(cli, "_login", lambda: print("[sign-in ran]") or 0)

    assert cli.main(["setup"]) == 0
    out = capsys.readouterr().out
    assert "Claude Desktop  set up" in out
    assert "[sign-in ran]" in out
    assert "Now open Claude Desktop" in out
    assert "Waiting for Claude Desktop" not in out
    assert "google-classroom" in read(h.path)["mcpServers"]


# --- Claude Desktop must be closed before its config is edited ------------------


@pytest.mark.parametrize(
    "path, expected",
    [
        (r"C:\Program Files\WindowsApps\Claude_2.19675.1.0_x64__pzs8sxrjxfjjc\app\Claude.exe", True),
        (r"C:\Users\S\AppData\Local\AnthropicClaude\app-0.9.3\Claude.exe", True),
        (r"C:\Users\S\AppData\Roaming\Claude\claude-code\2.1.288\36aa8c97bf86\claude.exe", False),
        (r"C:\Users\S\.local\bin\claude.exe", False),
        (r"C:\Tools\notclaude.exe", False),
    ],
)
def test_tells_claude_desktop_apart_from_claude_code(path, expected):
    assert hosts.is_claude_desktop_exe(path) is expected


def test_waits_until_claude_desktop_closes(monkeypatch):
    states = iter([True, True, False])
    monkeypatch.setattr(hosts, "claude_desktop_running", lambda platform=None: next(states))
    slept = []
    assert hosts.wait_until_claude_desktop_closed(sleep=slept.append, clock=lambda: 0) is True
    assert len(slept) == 2


def test_gives_up_if_claude_desktop_stays_open(monkeypatch):
    monkeypatch.setattr(hosts, "claude_desktop_running", lambda platform=None: True)
    now = iter(range(0, 1000, 100))
    assert hosts.wait_until_claude_desktop_closed(timeout=300, sleep=lambda s: None, clock=lambda: next(now)) is False


def test_setup_waits_for_claude_desktop_then_writes(tmp_path, monkeypatch, capsys):
    h = host(tmp_path)
    monkeypatch.setattr(hosts, "json_hosts", lambda: [h])
    monkeypatch.setattr(hosts, "claude_code_installed", lambda: False)
    monkeypatch.setattr(hosts, "claude_desktop_running", lambda platform=None: True)

    def quit_desktop(**kwargs):
        assert not h.path.exists(), "config must not be written while Claude Desktop runs"
        return True

    monkeypatch.setattr(hosts, "wait_until_claude_desktop_closed", quit_desktop)
    monkeypatch.setattr(cli, "_login", lambda: 0)

    assert cli.main(["setup"]) == 0
    out = capsys.readouterr().out
    assert "Claude Desktop is open" in out
    assert "Claude Desktop closed" in out
    assert "google-classroom" in read(h.path)["mcpServers"]


def test_setup_skips_claude_desktop_left_open_but_does_the_rest(tmp_path, monkeypatch, capsys):
    desktop = host(tmp_path)
    cursor = hosts.JsonHost(hosts.CURSOR, "Cursor", tmp_path / "mcp.json")
    monkeypatch.setattr(hosts, "json_hosts", lambda: [desktop, cursor])
    monkeypatch.setattr(hosts, "claude_code_installed", lambda: False)
    monkeypatch.setattr(hosts, "claude_desktop_running", lambda platform=None: True)
    monkeypatch.setattr(hosts, "wait_until_claude_desktop_closed", lambda **kw: False)
    monkeypatch.setattr(cli, "_login", lambda: 0)

    cli.main(["setup"])
    out = capsys.readouterr().out
    assert "Claude Desktop  SKIPPED: it's still open" in out
    assert not desktop.path.exists()
    assert "google-classroom" in read(cursor.path)["mcpServers"]


@pytest.mark.skipif(sys.platform != "win32", reason="Windows process API")
def test_windows_process_listing_sees_this_python():
    paths = [p.lower() for p in hosts._windows_process_paths()]
    assert sys.executable.lower() in paths or any(p.endswith("python.exe") for p in paths)


@pytest.mark.parametrize(
    "matching_name, expected",
    [
        ("Claude", True),
        ("claude-desktop", True),
        ("claude", False),
        (None, False),
    ],
)
def test_linux_claude_desktop_detection(monkeypatch, matching_name, expected):
    calls = []

    def fake_run(cmd, **kwargs):
        calls.append((cmd, kwargs.get("timeout")))
        code = 0 if cmd[-1] == matching_name else 1
        return subprocess.CompletedProcess(cmd, code)

    monkeypatch.setattr(hosts.subprocess, "run", fake_run)
    assert _REAL_CLAUDE_DESKTOP_RUNNING("linux") is expected
    assert all(cmd[:2] == ["pgrep", "-x"] and cmd[2] != "claude" and timeout == 5 for cmd, timeout in calls)


def test_darwin_claude_desktop_detection(monkeypatch):
    seen = []

    def fake_run(cmd, **kwargs):
        seen.append((cmd, kwargs.get("timeout")))
        return subprocess.CompletedProcess(cmd, 0)

    monkeypatch.setattr(hosts.subprocess, "run", fake_run)
    assert _REAL_CLAUDE_DESKTOP_RUNNING("darwin") is True
    assert seen == [(["pgrep", "-x", "Claude"], 5)]


def test_client_filter(tmp_path, monkeypatch):
    desktop = host(tmp_path)
    cursor = hosts.JsonHost(hosts.CURSOR, "Cursor", tmp_path / "mcp.json")
    monkeypatch.setattr(hosts, "json_hosts", lambda: [desktop, cursor])
    monkeypatch.setattr(hosts, "claude_code_installed", lambda: pytest.fail("not requested"))

    results = hosts.setup((hosts.CURSOR,))
    assert [r.label for r in results] == ["Cursor"]
    assert not desktop.path.exists()
