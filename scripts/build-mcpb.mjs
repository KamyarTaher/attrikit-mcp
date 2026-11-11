#!/usr/bin/env node
// Builds attrikit.mcpb, the MCP Bundle (Claude Desktop extension format, formerly DXT) of the stdio server.
//
//   bun run mcp:bundle                                    from the repo root; writes packages/mcp/attrikit.mcpb
//   node packages/mcp/scripts/build-mcpb.mjs --out <file>
//
// The bundle runs the file npm ships. It builds dist/cli.js with the package's own `build` script, stages it as
// server/cli.js beside a package.json naming the package's runtime dependencies, installs those with Bun
// (production only, no lifecycle scripts, hoisted so the zip holds no symlinks), and starts the staged server over
// stdio to read its tools/list. Those tools go into the staged copy of manifest.json, so the tools a client shows
// before install are the ones the bundle serves. The official CLI then validates the staged manifest and packs it.
//
// Nothing here changes what npm publishes: package.json's `files` names dist, README.md and CHANGELOG.md, so
// manifest.json, icon.png, this script and the .mcpb stay out of the npm tarball. Transitive dependencies resolve
// from the registry within the ranges the dependencies declare, which is what `npx -y @attrkit/mcp` installs too.
// Needs network access (the install and the pinned CLI) and Node 22 or newer for the tools probe.
import { spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const MCPB_CLI = "@anthropic-ai/mcpb@2.1.2";
const PROBE_TIMEOUT_MS = 30_000;

const packageDir = resolve(dirname(fileURLToPath(import.meta.url)), "..");

// Throws, so the staging directory is still removed by the finally below.
function fail(message) {
  throw new Error(message);
}

function run(command, args, cwd) {
  const result = spawnSync(command, args, { cwd, stdio: ["ignore", "inherit", "inherit"] });
  if (result.error) fail(`${command} ${args.join(" ")} could not start: ${result.error.message}`);
  if (result.status !== 0) fail(`${command} ${args.join(" ")} exited ${result.status ?? result.signal}`);
}

function outputPath(argv) {
  const index = argv.indexOf("--out");
  if (index === -1) return join(packageDir, "attrikit.mcpb");
  const value = argv[index + 1];
  if (!value || value.startsWith("--")) fail("--out needs a file path");
  return resolve(value);
}

/** Start the staged server over stdio and return the tools it lists. A dummy key: tools/list calls no API. */
function probeTools(stagingDir) {
  return new Promise((resolvePromise, reject) => {
    const child = spawn(process.execPath, [join(stagingDir, "server", "cli.js")], {
      cwd: stagingDir,
      env: { PATH: process.env.PATH ?? "", ATTRKIT_API_KEY: "sk_mcpb_build_probe" },
      stdio: ["pipe", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    let settled = false;
    const finish = (error, tools) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      child.kill();
      if (error) reject(error);
      else resolvePromise(tools);
    };
    const timer = setTimeout(() => finish(new Error(`no tools/list answer within ${PROBE_TIMEOUT_MS} ms; stderr: ${stderr.trim()}`)), PROBE_TIMEOUT_MS);
    child.on("error", (error) => finish(error));
    // A server that dies right after spawn makes the next stdin write fail with EPIPE. Leave that case to
    // the exit handler, which reports the exit code and the server's stderr; route any other write error
    // here so it is reported and the staging directory is still removed.
    child.stdin.on("error", (error) => {
      if (error.code !== "EPIPE") finish(new Error(`writing to the staged server failed (${error.message}); stderr: ${stderr.trim()}`));
    });
    // "close", not "exit": it fires once stdout and stderr have drained, so the stderr quoted below is complete.
    child.on("close", (code, signal) => finish(new Error(`the staged server exited (${code ?? signal}) before answering; stderr: ${stderr.trim()}`)));
    // Decode as streams: a tools/list answer spans several pipe chunks, and appending each Buffer on its own
    // would turn a multi-byte character cut at a chunk boundary (the descriptions carry "—") into U+FFFD.
    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stderr.on("data", (chunk) => { stderr += chunk; });
    child.stdout.on("data", (chunk) => {
      stdout += chunk;
      let newline;
      while ((newline = stdout.indexOf("\n")) !== -1) {
        const line = stdout.slice(0, newline).trim();
        stdout = stdout.slice(newline + 1);
        if (line === "") continue;
        let message;
        try {
          message = JSON.parse(line);
        } catch {
          finish(new Error(`the staged server wrote a non-JSON line to stdout: ${line.slice(0, 200)}`));
          return;
        }
        if (message.id === 1 && message.error) finish(new Error(`initialize failed: ${JSON.stringify(message.error)}`));
        if (message.id !== 2) continue;
        if (message.error) finish(new Error(`tools/list failed: ${JSON.stringify(message.error)}`));
        else if (message.result?.nextCursor) finish(new Error("tools/list is paginated; this script reads one page only"));
        else finish(null, message.result?.tools ?? []);
      }
    });
    const send = (message) => child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", ...message })}\n`);
    send({ id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "attrikit-mcpb-build", version: "1.0.0" } } });
    send({ method: "notifications/initialized" });
    send({ id: 2, method: "tools/list", params: {} });
  });
}

async function main() {
  const out = outputPath(process.argv.slice(2));
  const pkg = JSON.parse(readFileSync(join(packageDir, "package.json"), "utf8"));
  const manifest = JSON.parse(readFileSync(join(packageDir, "manifest.json"), "utf8"));
  if (manifest.version !== pkg.version) fail(`manifest.json version ${manifest.version} differs from package.json ${pkg.version}`);
  if ("tools" in manifest) fail("manifest.json lists tools by hand; this script writes them from the server's own tools/list");
  if (manifest.server?.entry_point !== "server/cli.js") fail(`manifest.json entry_point is ${manifest.server?.entry_point}, but this script stages server/cli.js`);

  run("bun", ["run", "build"], packageDir);

  const stagingDir = mkdtempSync(join(tmpdir(), "attrikit-mcpb-"));
  try {
    mkdirSync(join(stagingDir, "server"));
    copyFileSync(join(packageDir, "dist", "cli.js"), join(stagingDir, "server", "cli.js"));
    copyFileSync(join(packageDir, "icon.png"), join(stagingDir, "icon.png"));
    copyFileSync(join(packageDir, "LICENSE"), join(stagingDir, "LICENSE"));
    // dist/cli.js is ESM in a .js file, so the staged package must say "type": "module".
    const stagedPackage = {
      name: pkg.name,
      version: pkg.version,
      private: true,
      license: pkg.license,
      type: pkg.type,
      engines: pkg.engines,
      dependencies: pkg.dependencies,
    };
    writeFileSync(join(stagingDir, "package.json"), `${JSON.stringify(stagedPackage, null, 2)}\n`);
    run("bun", ["install", "--production", "--ignore-scripts", "--linker=hoisted", "--no-save"], stagingDir);

    const tools = await probeTools(stagingDir);
    if (tools.length === 0) fail("the staged server listed no tools");
    const stagedManifest = {
      ...manifest,
      tools: tools.map(({ name, description }) => (description ? { name, description } : { name })),
    };
    writeFileSync(join(stagingDir, "manifest.json"), `${JSON.stringify(stagedManifest, null, 2)}\n`);

    run("bunx", [MCPB_CLI, "validate", join(stagingDir, "manifest.json")], stagingDir);
    if (existsSync(out)) rmSync(out);
    run("bunx", [MCPB_CLI, "pack", stagingDir, out], stagingDir);
    const sha256 = createHash("sha256").update(readFileSync(out)).digest("hex");
    console.log(`build-mcpb: ${out} (${statSync(out).size} bytes, ${tools.length} tools, sha256 ${sha256})`);
  } finally {
    rmSync(stagingDir, { recursive: true, force: true });
  }
}

try {
  await main();
} catch (error) {
  console.error(`build-mcpb: ${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
}
