import { existsSync, readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";
import { z } from "zod";

import { readConfig, SERVER_VERSION, TOOL_NAMES } from "./index";

// manifest.json is the MCP Bundle manifest (Claude Desktop extension format) that
// scripts/build-mcpb.mjs packs with the built server. No build reads the version, the key mapping or
// the stated tool count from the server, so each is pinned here against the source it copies.
const manifest = z.object({
  version: z.string(),
  icon: z.string(),
  long_description: z.string(),
  server: z.object({
    type: z.string(),
    entry_point: z.string(),
    mcp_config: z.object({ args: z.array(z.string()), env: z.record(z.string(), z.string()) }),
  }),
  user_config: z.record(z.string(), z.object({
    type: z.string(),
    sensitive: z.boolean().optional(),
    required: z.boolean().optional(),
    default: z.string().optional(),
  })),
  compatibility: z.object({ runtimes: z.object({ node: z.string() }) }),
}).passthrough().parse(JSON.parse(readFileSync(new URL("../manifest.json", import.meta.url), "utf8")));

describe("the MCP Bundle manifest", () => {
  it("runs the bundled server under Node and ships the icon it names", () => {
    expect(manifest.server.type).toBe("node");
    expect(existsSync(new URL(`../${manifest.icon}`, import.meta.url))).toBe(true);
  });

  it("names the server version", () => {
    expect(manifest.version).toBe(SERVER_VERSION);
  });

  it("asks for the key as a required, masked value and passes it as ATTRKIT_API_KEY", () => {
    expect(manifest.user_config.api_key).toMatchObject({ type: "string", sensitive: true, required: true });
    expect(manifest.server.mcp_config.env.ATTRKIT_API_KEY).toBe("${user_config.api_key}");
  });

  it("defaults the API URL to the one the server uses when none is set", () => {
    expect(manifest.server.mcp_config.env.ATTRKIT_API_URL).toBe("${user_config.api_url}");
    expect(manifest.user_config.api_url?.default).toBe(readConfig({ ATTRKIT_API_KEY: "sk_test" }).apiUrl);
  });

  it("starts the entry point it names", () => {
    expect(manifest.server.mcp_config.args).toEqual([`\${__dirname}/${manifest.server.entry_point}`]);
  });

  it("states the tool count the server lists, and leaves the tool list to the build", () => {
    expect(manifest.long_description).toContain(`exposes ${TOOL_NAMES.length} tools`);
    // get_sdk_integration_guide returns fixed text and calls no API, so not every tool goes over it.
    expect(manifest.long_description).toContain(`${TOOL_NAMES.length - 1} of them over the public Management API`);
    // Every network create_integration connects is named among the connections it manages.
    expect(manifest.long_description).toContain("manage Meta, TikTok, Google and RevenueCat connections");
    expect(manifest).not.toHaveProperty("tools");
  });

  it("requires the Node.js major package.json requires", () => {
    const pkg = z.object({ engines: z.object({ node: z.string() }) }).parse(
      JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")),
    );
    const major = /^>=(\d+)$/.exec(pkg.engines.node)?.[1];
    expect(major, pkg.engines.node).toBeDefined();
    expect(manifest.compatibility.runtimes.node).toBe(`>=${major}.0.0`);
  });
});
