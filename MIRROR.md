# AttriKit MCP source mirror

This repository mirrors the source of `@attrkit/mcp@2.5.0` from `packages/mcp` at monorepo commit `f1c80f552a2ceebebf8fdd7b96fedca06b1ae5e6`. The published package and the Docker image use the same release. To run it, follow the [client setup instructions](README.md).

To check the source locally with Bun and Node.js 22 or newer, run:

```sh
bun install --frozen-lockfile
bun run typecheck
bun run test
bun run build
```

The mirror includes the RevenueCat app ID validator used by the server from `packages/shared`. Tests here cover the package, protocol, SDK guides and manifests. Comparisons with the dashboard, ad network adapters and native SDK implementations also run in the monorepo.

Questions and issues are welcome here or at contact@clashware.com.
