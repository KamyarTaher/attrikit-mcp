# AttriKit MCP server (`@attrkit/mcp`)

[![KamyarTaher/attrikit-mcp MCP server](https://glama.ai/mcp/servers/KamyarTaher/attrikit-mcp/badges/score.svg)](https://glama.ai/mcp/servers/KamyarTaher/attrikit-mcp)

[![Indexed on TensorBlock MCP Index](https://mcp-index.tensorblock.co/v1/servers/github-kamyartaher-attrikit-mcp-d6a43648/badge.svg)](https://www.tensorblock.co/mcp/servers/github-kamyartaher-attrikit-mcp-d6a43648)

Run [AttriKit](https://attrikit.io) from your AI agent: create iOS and Android apps and campaign links, import
or pull ad spend, read each campaign's scale, cut or hold call, and export installs and events. AttriKit is
web-to-app attribution for apps that buy ads, and this stdio [MCP](https://modelcontextprotocol.io) server is a
thin client over its public Management API. It holds no database access, and what it can reach is set by your
management key (read-only, read/write, or limited to one app).

Works with Claude Code, Claude Desktop, Codex, Cursor, Gemini CLI, VS Code and Windsurf. Full guide:
[attrikit.io/en/docs](https://attrikit.io/en/docs) ([MCP setup](https://attrikit.io/en/docs/mcp)).
Source: [KamyarTaher/attrikit-mcp](https://github.com/KamyarTaher/attrikit-mcp). Issues there or at
contact@clashware.com. MIT licensed.

## Quick start

1. Install Node.js 22 or newer. `npx -y @attrkit/mcp` downloads and starts the server; no global install.
   (1.x accepted Node.js 18: if you cannot upgrade Node, pin `@attrkit/mcp@1`.)
2. Create a management key in
   [Dashboard → Settings → API keys & MCP](https://attrikit.io/en/dashboard/settings/api-keys).
3. Add the server to your client (below) with `ATTRKIT_API_KEY` set, then ask your agent to call `whoami`.

On first setup an agent normally calls `whoami`, `list_apps`, `create_app`, `get_publishable_key`,
`get_sdk_integration_guide` (iOS and Android), `list_recent_events`, `create_campaign_link`, `configure_revenuecat` if the app
uses RevenueCat, then `create_integration` with `enable: true` and all eight owners, and, after a fresh event in the app,
`list_event_deliveries` to confirm live delivery (for a Meta integration this setup created, with `testEventCode` in the
credential, removed with `update_integration` `rotate` once a delivery is sent; an existing live integration's credential is
never rotated for a test).
Before enabling Meta or TikTok, inspect dependencies for AppsFlyerLib, AppsFlyer, AppStack, Adjust, Branch, Singular and Tenjin. Ask the founder whether another tool still sends conversions to that network. If yes or unsure, pass outbound_mode: "observe_only" and verify with list_integrations. Only after the previous sender is off, call update_integration with action: "set_delivery_options" and outbound_mode: "live".
The server sends the same order to the client as its initialize instructions.

## What it exposes

The server provides 43 tools.

| Area | Tools |
|---|---|
| Key scope | `whoami` |
| Workspace usage | `get_usage_cap`, `set_usage_cap` |
| Apps | `list_apps`, `create_app`, `get_app`, `update_app`, `archive_app`, `get_apple_notifications` |
| SDK keys and wiring | `get_publishable_key`, `get_sdk_integration_guide`, `rotate_publishable_key` |
| Management keys | `list_api_keys`, `create_api_key`, `revoke_api_key` |
| Campaign links | `list_links`, `create_campaign_link`, `update_link_status` |
| Decisions and reporting | `list_campaigns`, `list_ads`, `list_recent_events`, `list_event_deliveries`, `get_campaign_decision`, `record_campaign_decision`, `get_attribution_rollup`, `lookup_customer_attribution`, `get_traffic_integrity` |
| Spend and costs | `get_spend`, `import_spend`, `set_cost_model`, `pull_network_spend` |
| Ad integrations | `list_integrations`, `create_integration`, `update_integration`, `delete_integration`, `get_meta_dataset_quality` |
| RevenueCat | `get_revenuecat`, `configure_revenuecat` |
| Outbound webhooks | `list_webhooks`, `create_webhook`, `delete_webhook` |
| Data export | `export_events` |
| Server events | `send_server_event` |

Each tool lists a title, when to use it and when not to, an example, behaviour hints (read-only, destructive,
idempotent) and an output schema.

`get_campaign_decision` returns the engine's call verbatim. The model reports it;
it does not recompute it.

`get_sdk_integration_guide` is the one tool that makes no API call: it returns fixed text, for iOS and Android, on how to
wire the SDK for the most signal to the ad networks (consent, purchase events with their value and currency,
StoreKit and Play Billing filters, paywall views, campaign link placement, destination settings), each rule with its reason and where it comes from.

A Meta or TikTok integration has two delivery options. `delivery_scope` is `all`
(the default: every install with measurement consent, organic ones included) or
`attributed` (only installs AttriKit attributes to that network: a click ID, a link
token, or a Matched install at or above the delivery floor). A Matched install
below the floor is sent as an unattributed one under `all`, without the ad or
click it was matched to, and is not sent under `attributed`. Under both, a
Matched install at or above the floor that is tied to another network's click is
not sent, and an app whose `device_matching_mode` is `strict` sends no Matched
install at all. `renewal_event`
is `purchase` (the default: a renewal is sent as Purchase) or `custom` (it is
sent as the custom event `subscription_renewed`, with its value). Set them on
`create_integration`, or later with `update_integration` and the action
`set_delivery_options`, which leaves the credential and status as they are. A
Google integration refuses `attributed` and `custom`.

`delivery_scope_overrides` sets the scope per country: an object of upper-case
country code to `all` or `attributed`, for example `{"MX": "all"}` to send every
install made in Mexico while `delivery_scope` stays `attributed` elsewhere. The
country is the install's own, taken from the request IP at its first open; an
install whose country has no entry, or has none, takes `delivery_scope`. On
`set_delivery_options` the object replaces the whole map, and `{}` clears it.

`app_ids` restricts an integration (Meta, TikTok, or Google) to specific apps
in the workspace: pass a non-empty array of app UUIDs on `create_integration`
or `update_integration` with `set_delivery_options`, or pass `null` to route
events from every app in the workspace (the default).

## Key and environment

| Variable | Required | Meaning |
|---|---|---|
| `ATTRKIT_API_KEY` | yes | Management key (`sk_...`). On macOS it may live in the Keychain instead. |
| `ATTRKIT_API_URL` | no | API base URL, default `https://attrikit.io`. HTTPS only (plain HTTP for localhost), no credentials, query or fragment. Empty means unset. |

The first workspace management key comes from the dashboard (the one-time bootstrap). After that, a
workspace-scoped read/write key can manage every customer operation the Management API offers: apps,
delegated keys, usage caps, integrations and exports. Use a read-only or app-scoped key when the client
needs less. App-scoped keys cannot read or change the workspace usage cap, create sibling apps, or manage
workspace-wide integrations.

On macOS, store the key once in the Keychain:

```bash
npx -y @attrkit/mcp login
```

It asks for the key with echo off, checks it against AttriKit (and prints the plan and scopes), then stores
it in the Keychain item `attrkit-mcp`. `npx -y @attrkit/mcp logout` removes the item.

At start the server resolves the key in this order:

1. `ATTRKIT_API_KEY`, when it holds a real value.
2. On macOS, the Keychain item `attrkit-mcp`. An empty `ATTRKIT_API_KEY`, or one a client left
   unexpanded (`$ATTRKIT_API_KEY`, `${ATTRKIT_API_KEY}`, `${ATTRKIT_API_KEY:-}`,
   `${env:ATTRKIT_API_KEY}`, `${input:attrkit-key}`), counts as unset.
3. Otherwise it exits with an error that says where to create a key.

## Connect your client

Each block registers the server under the name `attrkit`. None contains a key.

### Claude Code

`.mcp.json` in your project (Claude Code expands `${ATTRKIT_API_KEY:-}` from its environment):

```json
{
  "mcpServers": {
    "attrkit": {
      "command": "npx",
      "args": ["-y", "@attrkit/mcp"],
      "env": { "ATTRKIT_API_KEY": "${ATTRKIT_API_KEY:-}" }
    }
  }
}
```

Check with `claude mcp list`.

### Claude Desktop

`claude_desktop_config.json` (macOS). Claude Desktop expands no environment references, so run
`npx -y @attrkit/mcp login` first and the server reads the key from the Keychain:

```json
{
  "mcpServers": {
    "attrkit": {
      "command": "sh",
      "args": ["-c", "PATH=\"/opt/homebrew/bin:/usr/local/bin:$PATH\" exec npx -y @attrkit/mcp"]
    }
  }
}
```

### Codex

`~/.codex/config.toml`:

```toml
[mcp_servers.attrkit]
command = "npx"
args = ["-y", "@attrkit/mcp"]
env = { ATTRKIT_API_URL = "https://attrikit.io" }
env_vars = ["ATTRKIT_API_KEY"]
```

Check with `codex mcp list`.

### Cursor

`.cursor/mcp.json` for one project or `~/.cursor/mcp.json` for all:

```json
{
  "mcpServers": {
    "attrkit": {
      "command": "npx",
      "args": ["-y", "@attrkit/mcp"],
      "env": {
        "ATTRKIT_API_KEY": "${env:ATTRKIT_API_KEY}",
        "ATTRKIT_API_URL": "https://attrikit.io"
      }
    }
  }
}
```

Check with `agent mcp list-tools attrkit` (`cursor-agent` on older installs).

### Gemini CLI

`~/.gemini/settings.json`:

```json
{
  "mcpServers": {
    "attrkit": {
      "command": "npx",
      "args": ["-y", "@attrkit/mcp"],
      "env": {
        "ATTRKIT_API_KEY": "$ATTRKIT_API_KEY",
        "ATTRKIT_API_URL": "https://attrikit.io"
      }
    }
  }
}
```

Check with `gemini mcp list`.

### VS Code

`.vscode/mcp.json` (the top-level key is `servers`; VS Code asks for the key once and keeps it in its own
secret storage):

```json
{
  "inputs": [
    { "type": "promptString", "id": "attrkit-key", "description": "AttriKit management key", "password": true }
  ],
  "servers": {
    "attrkit": {
      "type": "stdio",
      "command": "npx",
      "args": ["-y", "@attrkit/mcp"],
      "env": {
        "ATTRKIT_API_KEY": "${input:attrkit-key}",
        "ATTRKIT_API_URL": "https://attrikit.io"
      }
    }
  }
}
```

### Windsurf

`mcp_config.json` (Cascade, MCPs, Open MCP config file):

```json
{
  "mcpServers": {
    "attrkit": {
      "command": "npx",
      "args": ["-y", "@attrkit/mcp"],
      "env": {
        "ATTRKIT_API_KEY": "${env:ATTRKIT_API_KEY}",
        "ATTRKIT_API_URL": "https://attrikit.io"
      }
    }
  }
}
```

### Other MCP clients

Configure a stdio server with command `npx`, arguments `["-y", "@attrkit/mcp"]` and the `ATTRKIT_API_KEY`
environment variable. Interpolation differs between clients, so follow the client's secret-handling
documentation. More detail per client: [attrikit.io/en/docs/mcp](https://attrikit.io/en/docs/mcp).

## Field naming

Tool input schemas are snake_case (`bundle_id`, `store_url`, `campaign_id`) and
double as REST documentation: the Management API accepts the same snake_case
field names in query strings and JSON request bodies (camelCase also works),
and responses are always snake_case. Field-level detail is returned under
`error.fields` when a validation failure can be attributed to specific fields.
Malformed JSON has no field to name. Self-identifying rejections such as
`invalid_cursor`, `invalid_url`, and `ssrf_blocked` return the code alone.

## Test it locally

```bash
ATTRKIT_API_KEY=sk_... npx @modelcontextprotocol/inspector npx -y @attrkit/mcp
```

The Inspector lists the tools and lets you invoke them against your live
workspace.

## Access boundaries

| Control | Management API and MCP |
|---|---|
| Customer operations after the first key | Available with a workspace-scoped read/write key |
| First workspace management key | Dashboard bootstrap only |
| Billing and subscription | Not available |
| Sign-in and organization membership | Not available |
| Workspace deletion | Not available |
| Internal administration | Not available |

See the [Management API guide](https://attrikit.io/en/docs/management-api) and
[OpenAPI contract](https://attrikit.io/openapi.json) for the complete HTTP
surface.

## Notes

- stdio only. The package does not open a network port.
- Key scopes gate reads vs writes. A read-only key gets `403 forbidden_scope` on
  every mutation.
- App-scoped keys cannot create other apps, reach sibling apps, or manage
  workspace-wide integrations.
- App creation, management-key creation, and webhook creation return secret
  values once. Capture them from the tool result; list tools only return masked
  metadata.
- Non-removal mutation tools accept an optional `idempotency_key`. Reuse the
  same value only for an exact retry. One-time secret responses are encrypted at
  rest and safely replayed. Removal tools do not accept this parameter because
  their DELETE operations cannot apply the removal more than once.
- Management keys are protected by distributed per-key global, mutation, and
  expensive-operation limits. A `429` response includes `Retry-After`; wait at
  least that many seconds before retrying.
- All diagnostics go to stderr. stdout is reserved for the MCP transport.
- MCP clients store environment values in local configuration. Never commit a
  configuration containing a key. Restrict access to the file and revoke any
  key that is exposed.

## Errors

A failed call returns `isError: true` with the API's code and message, the fields it rejected, and the
next step for the common cases: a `401` names `ATTRKIT_API_KEY` and where to create a key, an unknown id
(`404 not_found`) names the list tool that returns it, such as `list_apps`, and a scope or app refusal points
to `whoami`. Secrets echoed by a proxy are redacted.

See [CHANGELOG.md](./CHANGELOG.md) for release details.

## License

MIT. See [LICENSE](./LICENSE).

