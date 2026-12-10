import { readFileSync } from "node:fs";

import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { describe, expect, it } from "vitest";
import { z } from "zod";

import {
  createServer,
  readConfig,
  SERVER_DESCRIPTION,
  SERVER_NAME,
  SERVER_TITLE,
  SERVER_VERSION,
  SERVER_WEBSITE_URL,
  TOOL_NAMES,
  toToolResult,
  type McpConfig,
  type ToolName,
} from "./index";
import { TOOL_GUIDE, type ToolGuide } from "./tool-guide";

// What a model and an MCP directory read from the server: who it is, what it says at initialize, and
// how each tool presents itself. Each assertion fails on the 2.1.0 server, which had no title,
// description or instructions on the server, no outputSchema and no usage text on its tools.

const config: McpConfig = { apiKey: "sk_test_key_for_metadata", apiUrl: "https://attrikit.io" };

const readText = (path: string): string => readFileSync(new URL(path, import.meta.url), "utf8");
const toolNames: readonly string[] = TOOL_NAMES;
const guides: ReadonlyMap<string, ToolGuide> = new Map(Object.entries(TOOL_GUIDE));
/** Tools that return fixed text and never call the API. */
const LOCAL_TOOLS: readonly string[] = ["get_sdk_integration_guide"];

const packageJson = z.object({ name: z.string(), version: z.string(), mcpName: z.string(), homepage: z.string() })
  .parse(JSON.parse(readText("../package.json")));
const serverJson = z.object({
  name: z.string(),
  title: z.string(),
  description: z.string(),
  version: z.string(),
  websiteUrl: z.string(),
  repository: z.object({ url: z.string(), source: z.string() }),
  icons: z.array(z.object({ src: z.string(), mimeType: z.string() })).min(1),
  packages: z.array(z.object({
    registryType: z.string(),
    identifier: z.string(),
    version: z.string(),
    transport: z.object({ type: z.string() }),
    environmentVariables: z.array(z.object({ name: z.string(), isRequired: z.boolean(), isSecret: z.boolean() })),
  })).length(1),
}).parse(JSON.parse(readText("../server.json")));
const manifest = z.object({
  name: z.string(),
  display_name: z.string(),
  version: z.string(),
  description: z.string(),
  documentation: z.string(),
  repository: z.object({ url: z.string() }),
}).parse(JSON.parse(readText("../manifest.json")));

interface Recorded { method: string; path: string }

/** A fetch that records each call and answers what the API answers for that path. */
function recordingFetch(calls: Recorded[]): typeof fetch {
  return async (input, init) => {
    const url = new URL(String(input));
    calls.push({ method: init?.method ?? "GET", path: url.pathname });
    if (url.pathname === "/api/v1/export") {
      const ndjson = url.searchParams.get("format") === "ndjson";
      return new Response(ndjson ? "{\"type\":\"install\",\"id\":\"i1\"}\n" : "\"type\",\"id\"\n", {
        status: 200,
        headers: { "content-type": ndjson ? "application/x-ndjson" : "text/csv" },
      });
    }
    return new Response(JSON.stringify({ data: { ok: true } }), { status: 200, headers: { "content-type": "application/json" } });
  };
}

async function connect(fetchImpl: typeof fetch) {
  const server = createServer(config, fetchImpl);
  const client = new Client({ name: "directory-metadata-test", version: "1.0.0" });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);
  return { client, close: async () => { await client.close(); await server.close(); } };
}

function textOf(result: Awaited<ReturnType<Client["callTool"]>>): string {
  const parsed = z.object({ content: z.array(z.object({ type: z.string(), text: z.string().optional() })) }).parse(result);
  return parsed.content.map((block) => block.text ?? "").join("\n");
}

describe("server identity", () => {
  it("answers initialize with a name, title, description, version, website and icons", async () => {
    const { client, close } = await connect(recordingFetch([]));
    try {
      const info = client.getServerVersion();
      expect(info).toMatchObject({
        name: SERVER_NAME,
        title: SERVER_TITLE,
        version: SERVER_VERSION,
        description: SERVER_DESCRIPTION,
        websiteUrl: SERVER_WEBSITE_URL,
      });
      expect(info?.icons?.length).toBeGreaterThan(0);
    } finally {
      await close();
    }
  });

  it("is the same server in package.json, server.json and manifest.json", () => {
    expect(packageJson.version).toBe(SERVER_VERSION);
    expect(serverJson.version).toBe(SERVER_VERSION);
    expect(serverJson.packages[0]?.version).toBe(SERVER_VERSION);
    expect(manifest.version).toBe(SERVER_VERSION);
    expect(serverJson.title).toBe(SERVER_TITLE);
    expect(manifest.display_name).toBe(SERVER_TITLE);
    expect(serverJson.description).toBe(SERVER_DESCRIPTION);
    expect(manifest.description).toBe(SERVER_DESCRIPTION);
    expect(serverJson.websiteUrl).toBe(SERVER_WEBSITE_URL);
    expect(manifest.documentation).toBe(SERVER_WEBSITE_URL);
    expect(packageJson.homepage).toBe(SERVER_WEBSITE_URL);
    expect(serverJson.name).toBe(packageJson.mcpName);
    expect(serverJson.packages[0]?.identifier).toBe(packageJson.name);
    expect(serverJson.repository.url).toBe(manifest.repository.url.replace(/\.git$/, ""));
    expect(serverJson.packages[0]).toMatchObject({ registryType: "npm", transport: { type: "stdio" } });
  });

  it("lists the environment variables readConfig reads, the key as a secret", () => {
    const variables = new Map((serverJson.packages[0]?.environmentVariables ?? []).map((variable) => [variable.name, variable]));
    expect([...variables.keys()].sort()).toEqual(["ATTRKIT_API_KEY", "ATTRKIT_API_URL"]);
    expect(variables.get("ATTRKIT_API_KEY")).toMatchObject({ isRequired: true, isSecret: true });
    expect(variables.get("ATTRKIT_API_URL")).toMatchObject({ isRequired: false, isSecret: false });
  });
});

describe("initialize instructions", () => {
  it("are short, name the first-setup order and the main limits, and cite only real tools", async () => {
    const { client, close } = await connect(recordingFetch([]));
    try {
      const instructions = client.getInstructions() ?? "";
      expect(instructions.split(/\s+/).length).toBeLessThanOrEqual(120);
      expect(instructions).toMatch(/^AttriKit is /);
      const cited = [...new Set(instructions.match(/\b(?:whoami|[a-z]+(?:_[a-z]+)+)\b/g) ?? [])]
        .filter((word) => toolNames.includes(word));
      expect(cited.length).toBeGreaterThanOrEqual(6);
      for (const word of instructions.match(/\b[a-z]+(?:_[a-z]+)+\b/g) ?? []) {
        if (["idempotency_key", "outbound_mode", "observe_only", "set_delivery_options"].includes(word)) continue;
        expect(toolNames, `${word} is cited but is not a tool`).toContain(word);
      }
      const order = ["whoami", "list_apps", "create_app", "get_publishable_key", "get_sdk_integration_guide", "list_recent_events", "create_campaign_link"]
        .map((name) => instructions.indexOf(name));
      expect(order.every((index) => index >= 0)).toBe(true);
      expect([...order].sort((a, b) => a - b)).toEqual(order);
      expect(instructions).toMatch(/read-only or limited to one app/);
    } finally {
      await close();
    }
  });
});

describe("every tool presents itself", () => {
  it("has a title, a use-when and not-for description with an example, four annotations and an output schema", async () => {
    const { client, close } = await connect(recordingFetch([]));
    try {
      const { tools } = await client.listTools();
      expect(tools.map((tool) => tool.name).sort()).toEqual([...TOOL_NAMES].sort());
      expect(Object.keys(TOOL_GUIDE).sort()).toEqual([...TOOL_NAMES].sort());
      for (const tool of tools) {
        expect((tool.title ?? "").trim(), `${tool.name} title`).not.toBe("");
        const description = tool.description ?? "";
        expect(description, `${tool.name} use`).toContain(" Use when: ");
        expect(description, `${tool.name} avoid`).toContain(" Not for: ");
        expect(description, `${tool.name} example`).toContain(" Example arguments: {");
        const annotations = tool.annotations ?? {};
        for (const hint of ["readOnlyHint", "destructiveHint", "idempotentHint", "openWorldHint"] as const) {
          expect(annotations[hint], `${tool.name}.${hint}`).toBeTypeOf("boolean");
        }
        expect(tool.outputSchema, `${tool.name} outputSchema`).toMatchObject({ type: "object" });
      }
    } finally {
      await close();
    }
  });

  it("declares what each write does to existing state, and no read as a write", async () => {
    const { client, close } = await connect(recordingFetch([]));
    try {
      const { tools } = await client.listTools();
      const hints = new Map(tools.map((tool) => [tool.name, tool.annotations ?? {}]));
      const additive: ToolName[] = [
        "create_app", "create_api_key", "create_campaign_link", "record_campaign_decision", "set_cost_model",
        "create_integration", "create_webhook", "send_server_event",
      ];
      const overwriting: ToolName[] = [
        "set_usage_cap", "update_app", "archive_app", "rotate_publishable_key", "revoke_api_key", "update_link_status",
        "import_spend", "pull_network_spend", "update_integration", "delete_integration", "configure_revenuecat", "delete_webhook",
      ];
      for (const name of additive) expect(hints.get(name), name).toMatchObject({ readOnlyHint: false, destructiveHint: false });
      for (const name of overwriting) expect(hints.get(name), name).toMatchObject({ readOnlyHint: false, destructiveHint: true });
      // Repeating the same call leaves the same state for these; for creates and rotations it does not.
      for (const name of ["set_usage_cap", "update_app", "update_link_status", "import_spend", "configure_revenuecat", "send_server_event"] as const) {
        expect(hints.get(name)?.idempotentHint, name).toBe(true);
      }
      for (const name of ["create_app", "create_api_key", "rotate_publishable_key", "set_cost_model", "create_webhook"] as const) {
        expect(hints.get(name)?.idempotentHint, name).toBe(false);
      }
    } finally {
      await close();
    }
  });

  it("warns against copying a write's example when no placeholder id would make the API refuse it", async () => {
    const { client, close } = await connect(recordingFetch([]));
    try {
      const { tools } = await client.listTools();
      const placeholderId = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/;
      for (const tool of tools) {
        if (tool.annotations?.readOnlyHint === true) continue;
        const guide = guides.get(tool.name);
        if (placeholderId.test(JSON.stringify(guide?.example ?? {}))) continue;
        expect(guide?.avoid, `${tool.name} would change the live workspace if its example were sent as written`).toMatch(/never (send )?the example/i);
      }
    } finally {
      await close();
    }
  });

  it("accepts its own example, answers with structuredContent, and sends a read as a read", async () => {
    const calls: Recorded[] = [];
    const { client, close } = await connect(recordingFetch(calls));
    try {
      const { tools } = await client.listTools();
      for (const tool of tools) {
        const before = calls.length;
        // The SDK strips an argument the input schema does not declare, so a misnamed key would still
        // succeed below; each example key must be one of the tool's declared arguments.
        const declared = Object.keys(tool.inputSchema.properties ?? {});
        for (const key of Object.keys(guides.get(tool.name)?.example ?? {})) {
          expect(declared, `${tool.name} example argument ${key}`).toContain(key);
        }
        const result = await client.callTool({ name: tool.name, arguments: { ...guides.get(tool.name)?.example } });
        expect(result.isError, `${tool.name}: ${textOf(result)}`).not.toBe(true);
        expect(result.structuredContent, `${tool.name} structuredContent`).toBeDefined();
        if (LOCAL_TOOLS.includes(tool.name)) {
          // Fixed text: answered without the API, and it must say so by being read-only.
          expect(calls.length, `${tool.name} makes no API call`).toBe(before);
          expect(tool.annotations?.readOnlyHint, `${tool.name} is local and read-only`).toBe(true);
          continue;
        }
        expect(calls.length, `${tool.name} makes one API call`).toBe(before + 1);
        const call = calls.at(-1)!;
        if (tool.annotations?.readOnlyHint === true) {
          // lookup_customer_attribution reads over POST so the user id stays out of the URL.
          const readsOverPost = tool.name === "lookup_customer_attribution" && call.method === "POST";
          expect(call.method === "GET" || readsOverPost, `${tool.name} claims read-only but sent ${call.method}`).toBe(true);
        } else {
          expect(call.method, `${tool.name} claims to write but sent GET`).not.toBe("GET");
        }
      }
    } finally {
      await close();
    }
  });
});

describe("errors a model can act on", () => {
  const failing = (status: number, error: { code: string; message?: string; fields?: { [field: string]: string[] } }): typeof fetch => async () =>
    new Response(JSON.stringify({ error }), { status, headers: { "content-type": "application/json" } });

  // The API answers an unknown id with 404 not_found (apps/web/app/api/v1/apps/[appId]/route.ts), never
  // app_not_found: a hint keyed on that code would fire in this file only.
  it("sends an unknown app id to list_apps", async () => {
    const { client, close } = await connect(failing(404, { code: "not_found" }));
    try {
      const result = await client.callTool({ name: "get_app", arguments: { app_id: "3f2b8c1e-9a4d-4e6b-8c57-2d1f0a9b7e44" } });
      expect(result.isError).toBe(true);
      expect(textOf(result)).toContain("(404): not_found");
      expect(textOf(result)).toContain("list_apps (app_id)");
    } finally {
      await close();
    }
  });

  it("sends an unknown link id to list_links, and gives a 404 with no envelope no id hint", async () => {
    const { client, close } = await connect(failing(404, { code: "not_found" }));
    try {
      const result = await client.callTool({ name: "update_link_status", arguments: { ...TOOL_GUIDE.update_link_status.example } });
      expect(result.isError).toBe(true);
      expect(textOf(result)).toContain("list_links (link_id)");
    } finally {
      await close();
    }
    // A mistyped ATTRKIT_API_URL: the host answers 404 with its own page, and no id is at fault.
    const wrongHost = toToolResult({ ok: false, status: 404, json: null, rawBody: "Not Found" });
    expect(wrongHost.content[0]?.text).toContain("http_404");
    expect(wrongHost.content[0]?.text).not.toContain("list_apps");
  });

  it("names the rejected field of a validation error from the API", async () => {
    const { client, close } = await connect(failing(400, { code: "invalid_request", fields: { destination_url: ["must be an App Store or Google Play URL"] } }));
    try {
      const result = await client.callTool({ name: "create_campaign_link", arguments: { ...TOOL_GUIDE.create_campaign_link.example } });
      expect(result.isError).toBe(true);
      expect(textOf(result)).toContain("destination_url: must be an App Store or Google Play URL");
    } finally {
      await close();
    }
  });

  it("names the rejected rows when the API lists its fields, as import_spend's campaign-id refusal does", () => {
    const listed = toToolResult({ ok: false, status: 400, json: { error: { code: "invalid_request", fields: ["rows[17].campaign_id", "rows[912].campaign_id"] } } });
    expect(listed.content[0]?.text).toContain("Rejected fields: rows[17].campaign_id; rows[912].campaign_id.");
  });

  it("says where to create a key on a 401, and how to read a scope refusal", () => {
    const refused = (status: number, code: string) => toToolResult({ ok: false, status, json: { error: { code } } });
    expect(refused(401, "unauthorized").content[0]?.text).toContain("https://attrikit.io/en/dashboard/settings/api-keys");
    expect(refused(403, "forbidden_scope").content[0]?.text).toContain("whoami");
    for (const code of ["forbidden_app", "workspace_key_required"]) expect(refused(403, code).content[0]?.text).toContain("whoami");
  });

  it("names the missing argument when the call itself is malformed, with no stack trace", async () => {
    const { client, close } = await connect(recordingFetch([]));
    try {
      const result = await client.callTool({ name: "get_app", arguments: {} });
      expect(result.isError).toBe(true);
      expect(textOf(result)).toContain("app_id");
      expect(textOf(result)).not.toMatch(/\n\s+at /);
    } finally {
      await close();
    }
  });

  it("tells a missing-key start where to create one", () => {
    expect(() => readConfig({})).toThrow(/https:\/\/attrikit\.io\/en\/dashboard\/settings\/api-keys/);
  });
});

describe("argument descriptions match what the API accepts", () => {
  // /api/v1/export validates from and to with /^\d{4}-\d{2}-\d{2}$/ (apps/web/lib/dashboard.ts,
  // exportInput) for both versions, so a description that offers a timestamp sends a model into a 400.
  it("gives export_events from and to as YYYY-MM-DD dates only", async () => {
    const { client, close } = await connect(recordingFetch([]));
    try {
      const { tools } = await client.listTools();
      const exportTool = tools.find((tool) => tool.name === "export_events");
      const properties = z.record(z.string(), z.object({ description: z.string() }).passthrough())
        .parse(exportTool?.inputSchema.properties ?? {});
      for (const field of ["from", "to"]) {
        const description = properties[field]?.description ?? "";
        expect(description, field).toContain("YYYY-MM-DD only");
        expect(description, field).not.toMatch(/or an? (ISO 8601 )?timestamp/i);
      }
    } finally {
      await close();
    }
  });
});
