# Instant CLI

The command-line tool for [Instant Cloud](https://instant.rw). Deploy a folder, read logs, manage variables, databases, buckets and domains, and connect AI coding tools, from your terminal or from a script.

It works the same for people and for agents: every command accepts `--json`, nothing asks a question when there is no terminal, and exit codes are `0` (done), `1` (failed) and `2` (wrong usage).

## Install

macOS and Linux:

```sh
curl -fsSL https://instant.rw/install.sh | sh
```

Windows (PowerShell):

```powershell
irm https://instant.rw/install.ps1 | iex
```

With Node 20 or newer:

```sh
npm i -g instant-cloud
```

All three give you the `instant` command. Update with `instant upgrade`.

## Quick start

```sh
instant login      # opens your browser to approve this computer
cd my-project
instant deploy     # packs the folder, uploads it, follows the build, prints the URL
```

The first `instant deploy` in a folder offers to link an existing app or create a new one, and remembers the choice in `.instant/project.json`.

Files matched by `.gitignore` or `.instantignore` (any folder, same syntax) are not uploaded. `.git`, `node_modules`, `.instant`, `.env` and `.env.*` (except `.env.example`) never are. The archive can be at most 100 MB.

An app made from a GitHub repository still deploys on every push. `instant deploy` uploads your local files on top of that, and `instant deploy --git` redeploys the repository without uploading.

## Connect AI tools

```sh
instant mcp install            # pick a client
instant mcp install claude-code
```

Supported: `claude-code`, `codex`, `cursor`, `vscode`, `antigravity`, `zed` and `claude` (Claude desktop and claude.ai). Where a tool has a command or a config file, it is run or edited for you (config files are backed up as `.bak` first); otherwise the exact steps are printed. `--print` only prints. You sign in inside the client the first time it uses Instant.

For clients that can only start a local server, use `instant mcp` as the command. It forwards to Instant's MCP server with your stored sign-in.

Agents that run shell commands can use the CLI directly: `instant deploy --json --yes`, `instant logs --build <id> --json`.

## CI

Create an API token in the dashboard and set it as a secret:

```yaml
- run: npm i -g instant-cloud
- run: instant deploy --app my-site
  env:
    INSTANT_TOKEN: ${{ secrets.INSTANT_TOKEN }}
```

API tokens belong to one organization. `instant login --token inst_...` stores one on your own computer instead.

## Commands

| Command | What it does |
| --- | --- |
| `instant login [--token T] [--no-browser]` | Sign in with the browser, or store an API token |
| `instant logout` | Sign out and delete stored credentials |
| `instant whoami` | Show the signed-in person, organization and access |
| `instant orgs` | List your organizations |
| `instant switch [org]` | Choose the default organization |
| `instant link [app]` / `instant unlink` | Link this folder to an app |
| `instant apps` | List apps |
| `instant apps create [name] [--repo owner/repo] [--branch B] [--root-dir D] [--region R] [--upload]` | Create an app (an upload app without `--repo`) |
| `instant status [app]` | App and latest deployment |
| `instant open [app] [--live]` | Open the dashboard page or the live site |
| `instant deploy [path] [-m text] [--detach] [--git]` | Upload a folder and deploy it |
| `instant deployments [app]` | List deployments |
| `instant rollback <deployment>` | Redeploy an earlier deployment |
| `instant cancel <deployment>` | Cancel a running deployment |
| `instant logs [app] [-f] [-n N] [--build <deployment>]` | Runtime logs or a build log |
| `instant env [app] [--reveal]` | List variables |
| `instant env set KEY=VALUE... [--secret]` / `unset KEY` | Change variables |
| `instant env pull [file]` / `push [file]` | Write variables to a dotenv file, or set them from one |
| `instant db` | List databases |
| `instant db create <name> --engine postgres\|mysql\|redis [--connect app]` | Create a database |
| `instant db url <name> [--public]` | Print a connection string (`--public` only while public access is on) |
| `instant db public <name> [on\|off]` | Turn a database's public address on or off, or show its state |
| `instant db connect <name> [--app A]` | Put the connection string into an app's variables |
| `instant db query <name> "<sql>"` | Run a read-only query |
| `instant db shell <name>` | Open psql, mysql or redis-cli, with or without public access |
| `instant domains [app]` | List domains |
| `instant domains add <hostname>` / `check <hostname>` | Add a custom domain and show its DNS records, or check them now |
| `instant buckets` | List storage buckets |
| `instant buckets create <name> [--public] [--region code] [--connect app]` | Create a bucket |
| `instant buckets connect <bucket> [--app A]` | Give an app S3 variables |
| `instant metrics [app] [--window 1h\|6h\|24h\|7d\|30d]` | CPU, memory and network |
| `instant mcp` / `instant mcp install [client]` | Local MCP proxy, or connect an AI tool |
| `instant upgrade` | Update the CLI |

Global flags: `-a, --app`, `--org`, `--json`, `-y, --yes`, `--api-url`, `-v, --version`, `-h, --help`.

Deleting apps, databases, buckets and domains is done in the dashboard, on purpose.

## Settings and environment

| Variable | Meaning |
| --- | --- |
| `INSTANT_TOKEN` | API token; used instead of a stored sign-in |
| `INSTANT_API_URL` | API address (default `https://api.instant.rw`) |
| `INSTANT_ORG` | Organization for browser sign-ins |
| `INSTANT_APP` | App when none is given or linked |
| `INSTANT_DEBUG=1` | Print request lines (tokens are redacted) on stderr |
| `CI` | Never ask questions, never check for updates |

Sign-ins are stored in `~/.config/instant/auth.json` (`%APPDATA%\instant` on Windows, mode 0600), one entry per API address.

## Development

```sh
bun install
bun run dev -- whoami      # run from source
bun test
bun run typecheck
bun run build              # dist/instant.js, runs on Node 20+
bun run build:binaries     # standalone binaries and checksums in dist/bin
bun run gen:api [url]      # refresh src/api/openapi.json
```

## License

MIT
