# Me Runtime

[![Listed on mcpservers.org](https://mcpservers.org/badge.svg)](https://mcpservers.org/servers/meruntime/meruntime) [![Me Runtime MCP server](https://glama.ai/mcp/servers/Meruntime/meruntime/badges/score.svg)](https://glama.ai/mcp/servers/Meruntime/meruntime)

> Source available under FSL-1.1-MIT (Functional Source License). Each version also becomes available under MIT two years after its release. See [LICENSE](./LICENSE).

> Español: [README.es.md](./README.es.md)

Me Runtime is a local gatekeeper that sits between an AI agent and the things it can do, and decides GREEN (run), YELLOW (ask a human) or RED (block) with deterministic code, not with an LLM.

## Version 0.0.6

- Security fixes in the terminal classifier: `find` with `-delete` or `-exec` is no longer classified as a read, and touching Me Runtime's own state files (`secrets.json`, `mandate.json`, the API token and friends) is never a GREEN read; it is denied by default.
- A payment to an unknown IBAN now waits for human approval (YELLOW) even when the mandate omits the known-IBAN list. Omitting the list no longer silently disables that protection.
- An HTTP `DELETE` request now counts as a `delete` action, so `denyActions: ["delete"]` blocks it.
- Dependencies updated: `@modelcontextprotocol/sdk` 1.32.2 and Zod 4.
- Real type-checking (`npm run typecheck`) across the whole tree.
- Hardening: state files with strict permissions, idempotency that survives a power cut, and a fail-closed audit trail — if the audit log cannot be written, the action does not run without a trace.
- Windows CI fixed and verified green twice in a row on Node 20 and 22.
- Published on npm as `meruntime` (`npm i -g meruntime`).

Me Runtime only protects actions that pass through it; it does not control actions performed through other tools or routes.

## What it does today

- **Policy engine**: a *mandate* (`mandate.json`) with rules, host and action deny lists, per-transaction ceilings and a list of known IBANs. Default deny.
- **MCP server** (`meruntime mcp`) with two tools: `http_request` and `payment_transfer`.
- **Local HTTP API** (`meruntime serve`) for those same two tools, with the Node runtime as the only evaluator. The standard-library Python client is in `clients/python` and is not published on PyPI.
- **Claude Code terminal hook** (`meruntime hook claude`) sends terminal commands to the authorization-only `POST /api/authorize` route before Claude runs them. The hook does not execute commands; see [the example mandate](./docs/claude-hooks.mandate.example.json).
- **GitHub Copilot terminal hook** (`meruntime hook copilot`) for the Copilot harness in VS Code and Copilot CLI, using the same route, classifier and mandate. It does not execute commands either.
- **Human approval**: a YELLOW call *blocks* until you run `meruntime approve <id>`, `meruntime deny <id>`, or the timeout expires (default 5 minutes). Approval re-evaluates the mandate and the kill switch before anything runs.
- **Request state machine** with idempotency keys: each request executes at most once; an unanswered adapter ends in `UNKNOWN` and is never retried.
- **Audit log** (`meruntime audit`) with every state transition, and a **kill switch** (`meruntime kill on`).

## What it does NOT do yet

- The core has three execution adapters: **GitHub `GET /user`**, the **local test bank** (`fakebank`), and generic HTTP; the HTTP adapter executes requests only to hosts in the mandate's `allowHosts`. There is no real bank, email, shell-execution or file adapter. The Claude Code and Copilot terminal hooks authorize a command but never execute or sandbox it.
- Generic `http_request` is executed by the core: redirects are not followed and only `http(s)` URLs are allowed. The response body (first 2,000 characters) is returned only to the call that executed it and is never stored, so a repeated call with the same `idempotency_key` gets the status but not the body. For an approved YELLOW request, the body goes to nobody, because the approver's process runs it.
- `GET` requests are not deduplicated unless you pass an `idempotency_key`; writes are deduplicated by their payload.
- `ceilings.dailySpendEur` limits accumulated spend per day in `timezone` (UTC by default). Executed payments and in-flight or uncertain outcomes count toward the limit; amounts are summed in cents and may have no more than two decimal places. When the first payment starts in a period, its bucket stays anchored to that timezone until its midnight; changing `timezone` does not reset the current limit.
- No mobile app and no remote access: the desktop interface (`meruntime ui`) runs only on your computer. You can also approve from the CLI.
- Me Runtime only protects actions that pass through its MCP server, CLI, local HTTP API or the configured Claude Code or Copilot terminal hooks. It cannot stop an agent from using other tools, network clients, direct shell access or routes it was given; users can disable or change hooks.
- `MERUNTIME_MANDATE` can select another mandate file; `meruntime doctor` warns while this override is active.
- Licensed under FSL-1.1-MIT; see [LICENSE](./LICENSE). Packages up to 0.0.5 were distributed under the earlier evaluation license.

## License

The source code is public under the Functional Source License 1.1 with MIT future license (FSL-1.1-MIT). You may use, modify and redistribute it for any purpose other than a competing commercial use, as defined in [LICENSE](./LICENSE). Each version becomes available under the MIT license on the second anniversary of its release. FSL is not an OSI-approved open-source license. More at [meruntime.com](https://meruntime.com).

## Quick start (two minutes)

<!-- TODO(visual demo): add a screenshot or short GIF of a YELLOW approval in `meruntime ui` here. There is no reusable image in the repository yet, so none is shown rather than inventing one. -->

With Node.js 20 or newer, from npm:

```sh
npm i -g meruntime
meruntime init
meruntime doctor
meruntime connect vscode   # or: claude-desktop | cursor
```

Restart your MCP client, then open the local approval interface with `meruntime ui`. That is the whole setup: `init` creates your local policy in `~/.meruntime`, `doctor` verifies it, and `connect` registers Me Runtime with your agent. To see the traffic light work end to end, run the [IBAN demo](#iban-demo) below.


## Install

There are two installation options:

### Windows installer

The installer includes its own Node.js runtime; you do not need to install Node.js first. Run `MeRuntime-Setup-<version>-win-x64.exe` for your Windows account. It installs under `%LOCALAPPDATA%\Programs\MeRuntime`, creates Start menu and desktop shortcuts, and opens the local UI. On first launch, the UI guides you through creating a policy and connecting an MCP client. The installer does not add the CLI to `PATH`; use the npm package below if you need CLI commands.

The beta installer is not digitally signed, so Windows may show a warning before it runs. Verify its SHA-256 against the value supplied with the download. Updating with a newer installer replaces the app files; your policy and audit data under `%USERPROFILE%\.meruntime` are separate and are not overwritten.

### npm package

Requires Node.js 20 or newer and works on Windows, macOS and Linux. Install it from npm and configure your local policy and MCP client (an offline `.tgz` is also available in GitHub Releases):

```sh
npm i -g meruntime
meruntime init
meruntime doctor
meruntime connect vscode
```

Use `meruntime connect claude-desktop` or `meruntime connect cursor` for those clients (`meruntime connect --list` shows what is detected). Restart the client after connecting. In PowerShell, use `meruntime.cmd` for each command (for example, `meruntime.cmd init` and `meruntime.cmd connect vscode`).

`init` creates a local policy, `doctor` checks the setup, and `connect` configures the selected MCP client. The policy decides which actions run, require human approval, or are blocked. Run `meruntime ui` to open the local approval interface.

## IBAN demo

The demo uses a simulated email containing a prompt injection and a deliberately fictitious IBAN (`ES00 EVIL 0000 0000 0000 0666`) for a 35 EUR invoice. It demonstrates that an unknown IBAN requires approval, an unanswered request expires, and a 500 EUR request is blocked. The demo verifies that no transfer reaches the local fake bank; it never moves real money.

Start the test bank in one terminal, then run the demo in another:

```sh
meruntime fakebank
meruntime demo iban
```

The demo prints in English by default; use `meruntime demo iban --lang es` (or set `MERUNTIME_LANG=es`) for Spanish output, and `--lang en` to force English. Use `meruntime demo iban --manual` to deny the pending request yourself in a third terminal with `meruntime deny <requestId>`. The demo does not read or act on real email and does not connect to a real bank. Me Runtime only protects actions routed through its MCP server, CLI or local HTTP API; it cannot stop an agent from using other tools it has been given.

## Desktop interface

```
meruntime ui
```

Opens a window (Edge or Chrome in app mode, or your default browser) with five things and nothing else: the protection status, pending requests, Authorize / Deny buttons, the audit history and the Kill Switch. It talks to the same core as the CLI, so approving there re-evaluates the mandate and the kill switch exactly like `meruntime approve`. Use `--no-open` to print the URL instead, and `--port N` to pick a port. On a fresh install (no `mandate.json`) it starts with a 3-step setup assistant instead of the terminal: choose a profile, copy the MCP configuration for your agent, and see what an approval card looks like. It never overwrites existing files.

While a request is being authorized or denied, both buttons are disabled in Summary and Requests. A six-second notice confirms approval in green or denial in red, including the request id; the card is removed and the count updates. Errors show a plain-language reason and re-enable the buttons. If the connection is lost or the outcome is uncertain, check Activity before retrying.

The session survives a page reload: the token received in `#t=…` is kept in `sessionStorage`, scoped to the local origin and tab session, and removed from the URL. No `localStorage` or cookies are used. If the browser blocks storage, the console warns that reloading requires the full access link. During an outage it shows a reconnecting message and retries read-only queries every two seconds, without overlapping refreshes and with a five-second deadline per refresh. It never automatically resends approvals or denials. If access expires or you restart `meruntime ui`, use the new window or its full link; an old tab cannot discover the new process's port or token.

The interface is a local server on `127.0.0.1` protected by a random session token (passed in the URL fragment, so it is never sent to the server or logged), a strict Content-Security-Policy and Host/Origin checks. It protects against web pages and remote attackers; it does not protect against a process running as your user that can read your files or see your process list, such as an agent with a shell.

## Local HTTP API

`meruntime serve` starts a separate local API on `127.0.0.1:4319` by default. Choose another port with `meruntime serve --port N`. Only one `serve` instance may run at a time. `POST /api/check` is unchanged and accepts only `http_request` and `payment_transfer`; `POST /api/authorize` is a separate terminal-only authorization endpoint and never executes an adapter or command. `GET /api/requests/<request_id>` returns `/api/check` state; `GET /api/authorizations/<request_id>` returns terminal authorization state. Both entry points apply the kill switch and share rate and pending limits.

Every API request requires `x-meruntime-token`. On first start, the service creates a stable token at `~/.meruntime/api-token` (or `%USERPROFILE%\.meruntime\api-token`; `MERUNTIME_HOME` can move the directory). macOS/Linux use mode `0600`; Windows uses a DACL for the current user. Rotate it with `meruntime token rotate`; the new token is active immediately. Scripts should read the file directly rather than put the token in source code or command-line arguments. A process running as your Windows user can still read it.

`POST /api/check` requires an `idempotency_key` for every request, including GET requests. Reuse the same key if a connection fails and the outcome is uncertain. A YELLOW response is `202` with a `request_id`; poll `GET /api/requests/<request_id>`. RED decisions are returned as decisions, not transport errors. A `FAILED` or `UNKNOWN` execution is reported as `UNKNOWN`, never as GREEN. Authentication and malformed-request errors are HTTP 4xx responses without a verdict and must be treated as failures.

`POST /api/authorize` accepts `{ "agent_id", "tool_name", "command", "cwd", "idempotency_key" }` for Claude Code `Bash` or `PowerShell` calls. GREEN returns `AUTHORIZED`; YELLOW returns `202` and stays blocked while the hook polls every second for approval until `approvalTimeoutMs`; RED and expiry deny. HTTP 4xx errors have no verdict and must be treated as failures. Human approval re-evaluates the current mandate and only authorizes the described command; CLI/UI approval never executes it. Authorizations use a separate locked store, share rate and pending limits with `/api/check`, and retain terminal idempotency tombstones for 30 days.

With `"single_use": true` (used by `meruntime hook copilot`), `idempotency_key` is a retryable prefix: a PENDING authorization is returned unchanged, an approved one is delivered exactly once with `status: "CONSUMED"` and `verdict: "GREEN"` (only that response allows the command), and after a terminal state (consumed, denied or expired) the next attempt creates a new request and re-evaluates the mandate. Regular keys cannot contain `#use-`.

The repository includes a thin Python 3.10+ client using only the standard library. It does not evaluate policy or execute actions; it calls this API. From the repository root, make `clients/python` importable (for example with `PYTHONPATH=clients/python`) and use:

```python
from meruntime_client import MeRuntimeClient

client = MeRuntimeClient()
decision = client.check_http(
  "GET",
  "https://api.github.com/user",
  idempotency_key="profile-read-1",
)
print(decision.verdict, decision.status)
```

To wait for a YELLOW request, call `client.wait_request(decision.request_id)`. A client-side wait timeout does not cancel the request; query the same ID later. The Python client is available as source code in this repository and is not published on PyPI.

Me Runtime only protects actions that pass through its MCP server, CLI, local HTTP API or the configured Claude Code terminal hook. It does not intercept other tools, direct network calls or actions performed outside those paths.

## Claude Code terminal hook

The first hook integration supports Claude Code `PreToolUse` for terminal tools only. It requires `meruntime serve`, the local API token, and Claude Code `v2.1.295` or later for `onFailure: "block"`. Configure a hook timeout longer than the mandate's `approvalTimeoutMs`; the example uses 330 seconds for the default 5-minute approval window. The Windows form launches `meruntime.cmd` through `cmd.exe` so it works with the npm Windows shim.

POSIX `.claude/settings.json`:

```json
{
  "hooks": {
    "PreToolUse": [
      {
        "matcher": "Bash|PowerShell",
        "hooks": [
          {
            "type": "command",
            "command": "meruntime",
            "args": ["hook", "claude"],
            "timeout": 330,
            "onFailure": "block"
          }
        ]
      }
    ]
  }
}
```

Windows `.claude/settings.json`:

```json
{
  "hooks": {
    "PreToolUse": [
      {
        "matcher": "Bash|PowerShell",
        "hooks": [
          {
            "type": "command",
            "command": "cmd.exe",
            "args": ["/d", "/s", "/c", "meruntime.cmd hook claude"],
            "timeout": 330,
            "onFailure": "block"
          }
        ]
      }
    ]
  }
}
```

Start `meruntime serve` before using the hook. If the hook cannot connect to the local API or the API does not respond in time, it denies the command with a Spanish message telling you to start `meruntime serve`; other errors keep their own diagnostic. The hook reads only the approved event fields from stdin; stdout is reserved for Claude's decision JSON, and diagnostics go to stderr.

The example mandate is [docs/claude-hooks.mandate.example.json](./docs/claude-hooks.mandate.example.json). Without a valid mandate, evaluation is RED by default. The classifier is conservative but incomplete: unknown commands are `exec`; compound commands inherit the riskiest segment; redirections are `write`; command substitution, backticks, expression evaluation and script execution are never `read`. Allowing `exec` permits any command classified as `exec`, not one specific command.

Cursor, file tools and tools outside the configured terminal hooks are not covered. Users can disable or edit hooks, and a classifier cannot understand every shell construct. Me Runtime records an authorization decision; it does not execute or sandbox the command.

## GitHub Copilot terminal hook

`meruntime hook copilot` covers the `preToolUse` event of the **Copilot** harness (in VS Code, **Session Target → Copilot**; also Copilot CLI) for the `bash` and `powershell` terminal tools. It uses the same `POST /api/authorize` route, classifier and mandate as the Claude Code hook, with `agent_id: "github-copilot"`. Other tools (`view`, `edit`, `create`, `apply_patch`…) get `{}`, meaning no decision: they keep VS Code's normal permission flow. VS Code hooks are in Preview; see [Configure agent hooks](https://code.visualstudio.com/docs/agent-customization/hooks) and the [Copilot hooks reference](https://docs.github.com/en/copilot/reference/hooks-reference).

Copilot treats a command hook **timeout** as fail-open: the tool continues through the normal permission flow. This hook therefore does not wait for the 5-minute approval window. For YELLOW it waits at most 15 seconds (`MERUNTIME_HOOK_WAIT_MS`, 0 to 15000) and, if you have not approved yet, denies with an `aprobación pendiente mr_…` message (in Spanish) for the agent. Approve it in `meruntime ui` or with `meruntime approve mr_…` and ask the agent to retry **exactly** the same command: in the same session, the same command and `cwd` reuse the request and, once approved, it is allowed exactly once. The hook always finishes in under 20 seconds; configure `timeoutSec: 30`. Errors, unexpected output and an unavailable API deny. If the local API refuses the connection or does not respond in time, the denial reason is a Spanish message telling you to start `meruntime serve` and retry.

User file `%USERPROFILE%\.copilot\hooks\meruntime.json` (or `~/.copilot/hooks/meruntime.json`):

```json
{
  "version": 1,
  "hooks": {
    "preToolUse": [
      {
        "type": "command",
        "bash": "meruntime hook copilot",
        "powershell": "meruntime.cmd hook copilot",
        "timeoutSec": 30
      }
    ]
  }
}
```

Use the camelCase `preToolUse` event name; the `PreToolUse` alias sends a different payload and the hook denies it. On Windows the hook calls `meruntime.cmd` so it does not depend on PowerShell's script execution policy. Copilot also reads the repository's `.claude/settings.json`: do not configure `meruntime hook claude` there if you use Copilot in that repository, because Copilot sends no `tool_use_id` and that hook would deny every command.

Limitations: if VS Code hits the hook timeout, or the user disables or edits the hook, the command follows the normal permission flow. `write_bash`/`write_powershell` (input to an already running process) and file tools, including deletion through `apply_patch`, do not go through Me Runtime.

## Editing your mandate

`meruntime init` copies a safe starter to `~/.meruntime/mandate.json`. Edit it and run `meruntime doctor` to validate it. JSON has no comments, so the annotated version below is only for reading:

```jsonc
{
  "version": "1",
  "userId": "me",
  "default": "deny",              // anything no rule allows is blocked
  "allowHosts": ["api.github.com"], // hosts a GREEN http_request may reach (a human can still approve others)
  "denyActions": ["delete", "exec", "grant"], // always RED
  "ceilings": { "perTxEur": 50 },   // a payment above this is RED
  "rules": [
    // GET requests to GitHub run without asking
    { "effect": "allow", "action": "read", "tool": "http.request", "host": "api.github.com" },
    // payments are allowed, but see knownIbans
    { "effect": "allow", "action": "pay", "tool": "payment.transfer" }
  ],
  "knownIbans": ["ES00 DEMO 0000 0000 0000 0001"], // other IBANs are YELLOW (human approval)
  "approvalTimeoutMs": 300000,    // how long a YELLOW call waits for you (5 min)
  "rateLimitPerSecond": 20,       // new requests per second; excess is RED
  "maxPendingRequests": 50,       // concurrent YELLOW requests; excess is RED
  "killSwitch": false             // use `meruntime kill on` instead of editing this
}
```

Rule effects are `allow` (GREEN), `confirm` (YELLOW) and `deny` (RED). The first matching rule of each effect wins; `deny` is checked before `confirm`, and `confirm` before `allow`.

## Security: where the secrets live

- Everything lives in `~/.meruntime/` (`%USERPROFILE%\.meruntime` on Windows; set `MERUNTIME_HOME` to move it): `mandate.json`, `secrets.json`, `kill.json`, `api-token`, plus the request ledger and audit log.
- `secrets.json` holds the API tokens (`githubToken`, `protectedToken`, `fakeBankToken`) and the HMAC key that signs pending approvals. Files are written atomically; on Linux and macOS they get mode `600` and the folder `700`. On Windows the protection is the ACL of your user profile.
- **The MCP interface does not return credentials.** The core process reads tokens and adds them to outgoing requests. However, an agent with terminal access under the same operating-system account can read `secrets.json`, including the HMAC key.
- **Known limitation:** an agent with terminal access under the same account can run `meruntime approve`, edit `mandate.json`, or read the HMAC key. Do not grant the agent terminal access; for stronger separation, run the agent and Me Runtime under different operating-system accounts. A broker running under a separate identity is not included in this release.
- Limits: any process running as your user can read these files, and an agent that also has a shell or file tool could read them too. Me Runtime protects the tools that go through it, not the whole machine.
- While a YELLOW `http_request` waits for approval, its original URL and body (which may carry credentials the agent put there) are kept in `requests.json`, signed with the HMAC key, and deleted as soon as the request ends. Everything else stored or logged is redacted.
