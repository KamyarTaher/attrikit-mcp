# AttriKit MCP source mirror

This repository mirrors the source of `@attrkit/mcp@2.5.1` from `packages/mcp` at monorepo commit `24fdfe3dfd17440ce7a3384ae5e3fb986d376cb5`. The published package and the Docker image use the same release. To run it, follow the [client setup instructions](README.md).

To check the source locally with Bun and Node.js 22 or newer, run:

```sh
bun install --frozen-lockfile
bun run typecheck
bun run test
bun run build
```

The mirror includes the RevenueCat app ID validator used by the server from `packages/shared`. Tests here cover the package, protocol, SDK guides and manifests. Comparisons with the dashboard, ad network adapters and native SDK implementations also run in the monorepo.

Questions and issues are welcome here or at contact@clashware.com.
