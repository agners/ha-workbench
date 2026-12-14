# HA Workbench

A web based editor for your Home Assistant configuration files, with the look
and feel of the Home Assistant frontend. It is a from-scratch take on
[hass-configurator](https://github.com/danielperna84/hass-configurator): the
same idea and feature set, a current editor, and a tighter security model.

![Editor with entity completion](docs/editor-light.png)
![Dark theme with the template tester](docs/editor-dark.png)

## Features

**Editing**

- CodeMirror 6 editor with tabs, code folding, indentation guides, search and
  replace, multiple cursors, optional Vim and Emacs key bindings
- YAML checking that knows the Home Assistant tags (`!include`, `!secret`,
  `!input`, ...) and reads YAML 1.1 like Home Assistant does; JSON checking
- Completion for entity IDs, actions, `!secret` names, `!include` paths,
  `mdi:` icons and snippets for triggers, conditions and actions
- Jinja highlighting inside YAML, syntax highlighting for the usual languages
- Compare with the saved file or the last commit in a side by side diff
- Conflict detection: a file changed on disk is never silently overwritten
- Atomic saves that keep file mode and line endings

**Files**

- File tree with create, rename, move (drag and drop), duplicate, delete
- Upload of files and whole folders, also by drag and drop; download of
  files and of folders as zip
- Hidden files stay out of the way until you switch them on
- Quick open (`Ctrl+P`), command palette (`F1`), search in all files
  (`Ctrl+Shift+F`) with regular expressions
- Image preview; SVG files can also be edited as text

**Home Assistant**

- Configuration check by Home Assistant itself, after saving and on demand:
  its findings are listed with file and line and marked in the editor
- Restart, and reload of individual YAML domains
- Insert entities, actions, events, icons, UUIDs
- Template tester rendered by Home Assistant
- Event observer
- Works without Home Assistant too (`--standalone`)

**Git**

- Status in the file tree, stage, unstage, discard, commit, diff, history
- Branches, push, pull, stash

**More**

- Terminal: a real shell in the base folder (`` Ctrl+` ``)
- Light and dark theme, usable on a phone
- Everything is bundled: no CDN, works offline
- Runs behind a reverse proxy or Home Assistant ingress at any path

## Installation

The frontend is built into the Python package, so a build needs Node.js once.

```sh
cd frontend && npm ci && npm run build && cd ..
pip install .
ha-workbench --basepath /path/to/config
```

Then open <http://localhost:3218>.

### Container

```sh
docker build -t ha-workbench .
docker run -p 3218:3218 -v /path/to/config:/config \
  -e HC_HASS_API=http://homeassistant.local:8123/api/ \
  -e HC_HASS_TOKEN=... \
  ha-workbench
```

The image contains `bash`, `git`, `nano` and an SSH client. The process runs as root unless
you pass `--user`; pick the user that owns the configuration.

### systemd

See [`contrib/ha-workbench.service`](contrib/ha-workbench.service).

### Home Assistant app

The repository root is an app folder (`config.yaml`, `Dockerfile`). Copy it
into the local apps folder and install it; the editor then opens from the
sidebar through ingress, with the Home Assistant connection set up
automatically:

```sh
dev/deploy-local-app.sh /path/to/apps/local
ha apps install local_ha_workbench && ha apps start local_ha_workbench
```

## Configuration

Settings come from, in increasing priority: a JSON settings file given as the
first argument, environment variables with the `HC_` prefix, and command line
options (`ha-workbench --help`). A `settings.conf` of hass-configurator
keeps working. See [`contrib/settings.conf.example`](contrib/settings.conf.example).

| Setting | Default | Description |
| --- | --- | --- |
| `LISTEN_IP` | `0.0.0.0` | Address to listen on |
| `PORT` | `3218` | Port to listen on |
| `BASEPATH` | current directory | Directory to edit |
| `ENFORCE_BASEPATH` | `true` | Refuse access outside of `BASEPATH` |
| `SSL_CERTIFICATE`, `SSL_KEY` | | Serve HTTPS with this certificate and key |
| `HASS_API` | `http://127.0.0.1:8123/api/` | Home Assistant REST API; empty for standalone mode |
| `HASS_WS_API` | derived from `HASS_API` | Home Assistant WebSocket API |
| `HASS_TOKEN` | | Long-lived access token |
| `HASS_API_SOCKET` | | Reach `HASS_API` over this Unix socket; only the path of `HASS_API` is used then |
| `IGNORE_SSL` | `false` | Do not verify the certificate of Home Assistant |
| `USERNAME`, `PASSWORD` | | Require a login. `PASSWORD` may be a hash, see below |
| `ALLOWED_NETWORKS` | | Only these networks or addresses may connect |
| `ALLOWED_DOMAINS` | | Also allow the addresses these names resolve to |
| `BANNED_IPS` | | Addresses that may never connect |
| `BANLIMIT` | `0` | Ban an address after this many failed logins; `0` disables |
| `TRUSTED_PROXIES` | | Proxies whose `X-Forwarded-For` header is trusted |
| `SESAME` | | Secret path segment that adds the caller to the allowed addresses |
| `SESAME_TOTP_SECRET` | | Like `SESAME`, with a time based one-time code |
| `VERIFY_HOSTNAME` | | Only answer requests for this host name |
| `GIT` | `true` | Enable the Git integration |
| `EXEC_ENABLED` | `true` | Allow the terminal and running commands |
| `SHELL` | `$SHELL`, else `bash` or `sh` | Shell started in the terminal |
| `IGNORE_PATTERN` | | File name patterns to hide, such as `__pycache__` |
| `DIRS_FIRST` | `true` | List folders before files |
| `HIDE_HIDDEN` | `false` | Never list files starting with a dot. By default the file tree hides them and has a switch to show them |
| `NOTIFY_SERVICE` | `persistent_notification.create` | Action used to report bans and sesame use |
| `MAX_FILE_SIZE` | `10485760` | Largest file the editor opens, in bytes |
| `ENV_PREFIX` | `HC_` | Prefix of the environment variables |
| `LOGLEVEL` | `info` | Log level |

List settings take a JSON list in the file and a comma separated string in the
environment. The old names `LISTENIP`, `LISTENPORT`, `HASS_API_PASSWORD`,
`DIRSFIRST` and `HIDEHIDDEN` are accepted.

Under the Home Assistant Supervisor the Home Assistant connection is
configured automatically: over the app's API socket (`SUPERVISOR_SOCKET`) when
there is one, with `SUPERVISOR_TOKEN` otherwise.

A settings file that cannot be read or parsed stops the start, rather than
running without the `PASSWORD` or certificate it was meant to set.

`GET /api/health` answers `ok` without a login, for health checks.

### Password hashes

```sh
ha-workbench --hash-password
```

prints a salted `{scrypt}` hash to use as `PASSWORD`. The unsalted `{sha256}`
format of hass-configurator is still accepted.

## Security

This tool edits files and runs commands on the machine it runs on. Do not
expose it to the internet without a login and TLS.

- The Home Assistant token never reaches the browser. The server relays the
  REST calls and the event stream.
- Requests that change something are rejected unless they come from the page
  itself (`Origin` and `Sec-Fetch-Site` are checked), for HTTP and WebSockets.
- Logins use a session cookie (`HttpOnly`, `SameSite=Lax`); HTTP basic
  authentication is accepted for scripts.
- Paths are resolved before they are checked, so symlinks and `..` cannot
  leave `BASEPATH`.
- Files are served for preview with a sandboxing content security policy, so
  an uploaded HTML or SVG file cannot script the editor.
- `EXEC_ENABLED=false` and `GIT=false` remove the terminal and Git.

## Differences from hass-configurator

- `ENFORCE_BASEPATH` defaults to `true`. Set it to `false` to browse the whole
  file system as before.
- Actions that change something are `POST` requests under `/api/`. The
  endpoints `/api/netstat`, `/api/allowed_networks` and `/api/banned_ips`
  still exist, but the latter two take a JSON `POST` body
  (`{"network": "...", "method": "remove"}`, `{"ip": "...", "method": "unban"}`).
- `?loadfile=/path/to/file` links still open the file.
- The HTTP API is otherwise new and not compatible.

## Architecture

- **Backend**: Python 3.12+, [aiohttp](https://docs.aiohttp.org) and nothing
  else. `src/ha_workbench/`: `app.py` (routes), `files.py` (file
  operations), `git.py` (wrapper around the `git` command), `hass.py` (Home
  Assistant client and event relay), `terminal.py` (shell on a
  pseudo-terminal), `security.py` (access control), `settings.py`.
- **Frontend**: TypeScript, [Lit](https://lit.dev) and
  [CodeMirror 6](https://codemirror.net), with [xterm.js](https://xtermjs.org)
  for the terminal, built with Vite into
  `src/ha_workbench/static/`. All URLs are relative.

## Development

```sh
python -m venv .venv && .venv/bin/pip install -e ".[dev]"
.venv/bin/python dev/fake_hass.py &          # a stand-in for Home Assistant on :8124
.venv/bin/ha-workbench -b /path/to/config -a http://127.0.0.1:8124/api/ -t dev

cd frontend
npm ci
npm run dev                                  # Vite dev server, proxies /api to :3218
```

Checks:

```sh
ruff check src tests && ruff format --check src tests && pytest -q
cd frontend && npm run typecheck && npm test && npm run build
```

## Not done yet

- A published app repository with prebuilt images, and app options (the app
  is configured through `environment` in `config.yaml`).
- Translations.

## License

[Apache-2.0](LICENSE)
