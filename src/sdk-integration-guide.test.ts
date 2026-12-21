import { readFileSync } from "node:fs";

import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { describe, expect, it } from "vitest";
import { z } from "zod";

import { createServer, type McpConfig } from "./index";
import { ANDROID_SDK_INTEGRATION_GUIDE, IOS_SDK_INTEGRATION_GUIDE, sdkIntegrationGuide } from "./sdk-integration-guide";
import { TOOL_GUIDE } from "./tool-guide";

const EVENT_FAMILIES = ["install", "session", "trial", "subscription", "purchase", "refund", "paywall", "business"] as const;
const DELIVERY_OWNERS = ["attrkit", "revenuecat", "customer"] as const;

const config: McpConfig = { apiKey: "sk_test_key_for_guide", apiUrl: "https://attrikit.io" };

async function connect(fetchImpl: typeof fetch) {
  const server = createServer(config, fetchImpl);
  const client = new Client({ name: "sdk-guide-test", version: "1.0.0" });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);
  return { client, close: async () => { await client.close(); await server.close(); } };
}

const guideEnvelope = z.object({ data: z.object({
  platform: z.string(),
  rules: z.array(z.object({ id: z.string(), rule: z.string(), why: z.string(), basis: z.string() })),
  events: z.array(z.object({ event: z.string(), web_connection_name: z.string(), app_connection_name: z.string(), properties: z.string() })),
}).passthrough() });

const BEFORE_START_CALLS = ["configureConversionValues", "setFunnelIdentity", "setTCFDataCollectionEnabled", "setSessionTrackingEnabled"] as const;

const entryOf = (id: string) => {
  const found = IOS_SDK_INTEGRATION_GUIDE.rules.find((candidate) => candidate.id === id);
  if (!found) throw new Error(`no rule ${id}`);
  return found;
};
/** The rule and its reason, for facts that may sit in either. */
const rule = (id: string): string => `${entryOf(id).rule} ${entryOf(id).why}`;
/** The rule alone: what the agent must do is held to this, so moving a directive into `why` fails. */
const directive = (id: string): string => entryOf(id).rule;

/** Swift code with every comment removed, so a check on code never passes on a comment. */
const swiftCode = (swift: string): string => swift
  .replaceAll(/\/\*[\s\S]*?\*\//g, "")
  .split("\n").map((line) => line.replace(/\/\/.*$/, "")).join("\n");
const collapse = (text: string): string => text.replaceAll(/\s+/g, " ").trim();
/** The argument list of the first call to `callee`, balanced on parentheses. */
function callArguments(code: string, callee: string): string {
  const start = code.indexOf(`${callee}(`);
  if (start < 0) throw new Error(`no call to ${callee}`);
  let depth = 0;
  for (let index = start + callee.length; index < code.length; index += 1) {
    if (code[index] === "(") depth += 1;
    if (code[index] === ")" && --depth === 0) return code.slice(start + callee.length + 1, index);
  }
  throw new Error(`unbalanced call to ${callee}`);
}
/** The launch consent of the guide's start snippet, as the setup prompt must repeat it. */
const GUIDE_START_CONSENT = "userRefusedMeasurement ? .revoked : ATTrackingManager.trackingAuthorizationStatus == .authorized ? .trackingGranted : .measurementGranted";
/** The index of `marker` in `text`, failing the test when it is absent rather than comparing -1. */
function at(text: string, marker: string): number {
  const index = text.indexOf(marker);
  expect(index, `"${marker}" is present`).toBeGreaterThanOrEqual(0);
  return index;
}

describe("get_sdk_integration_guide over the wire", () => {
  it("answers with the iOS and Android guides as structuredContent and calls no API", async () => {
    const calls: string[] = [];
    const { client, close } = await connect(async (input) => {
      calls.push(String(input));
      return new Response("{}", { status: 200 });
    });
    try {
      for (const [args, expected] of [
        [{ platform: "ios" }, IOS_SDK_INTEGRATION_GUIDE],
        [{ platform: "iOS" }, IOS_SDK_INTEGRATION_GUIDE],
        [{ platform: "android" }, ANDROID_SDK_INTEGRATION_GUIDE],
        [{ platform: "Android" }, ANDROID_SDK_INTEGRATION_GUIDE],
      ] as const) {
        const result = await client.callTool({ name: "get_sdk_integration_guide", arguments: args });
        expect(result.isError).not.toBe(true);
        const parsed = guideEnvelope.parse(result.structuredContent);
        expect(parsed.data.platform).toBe(expected.platform);
        expect(result.structuredContent).toEqual({ data: expected });
        const text = z.array(z.object({ type: z.literal("text"), text: z.string() })).parse(result.content);
        expect(text).toHaveLength(1);
        expect(JSON.parse(text[0]!.text)).toEqual({ data: expected });
      }
      expect(calls).toEqual([]);
    } finally {
      await close();
    }
  });

  it("refuses a platform it has no guide for, and a call that names none, instead of answering the iOS one", async () => {
    const calls: string[] = [];
    const { client, close } = await connect(async (input) => {
      calls.push(String(input));
      return new Response("{}", { status: 200 });
    });
    try {
      for (const args of [{ platform: "web" }, {}]) {
        const result = z.object({ isError: z.boolean().optional(), content: z.array(z.object({ text: z.string() })) })
          .parse(await client.callTool({ name: "get_sdk_integration_guide", arguments: args }));
        expect(result.isError, JSON.stringify(args)).toBe(true);
        expect(result.content[0]?.text, JSON.stringify(args)).toContain("platform");
      }
      expect(calls).toEqual([]);
    } finally {
      await close();
    }
  });

  it("is listed read-only and local", async () => {
    const { client, close } = await connect(async () => new Response("{}", { status: 200 }));
    try {
      const { tools } = await client.listTools();
      const tool = tools.find((candidate) => candidate.name === "get_sdk_integration_guide");
      expect(tool?.annotations).toMatchObject({ readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false });
    } finally {
      await close();
    }
  });

  it("advertises both iOS and Android wherever a setup flow is sent to it", async () => {
    const { client, close } = await connect(async () => new Response("{}", { status: 200 }));
    try {
      expect(client.getInstructions()).toContain("get_sdk_integration_guide (ios or android) before wiring");
      const { tools } = await client.listTools();
      expect(tools.find((candidate) => candidate.name === "get_sdk_integration_guide")?.description).toContain("iOS or Android");
    } finally {
      await close();
    }
    const readme = readFileSync(new URL("../README.md", import.meta.url), "utf8");
    expect(readme).toContain("`get_sdk_integration_guide` (iOS and Android)");
    expect(ANDROID_SDK_INTEGRATION_GUIDE.kotlin?.start_sdk).toContain("AttriKit.start(");
    expect(ANDROID_SDK_INTEGRATION_GUIDE.kotlin?.report_play_purchase).toContain("purchaseToken");
  });
});

describe("the guide's rules", () => {
  it("each state a rule, a reason and a basis, under one id", () => {
    const ids = IOS_SDK_INTEGRATION_GUIDE.rules.map((entry) => entry.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const entry of IOS_SDK_INTEGRATION_GUIDE.rules) {
      for (const field of ["rule", "why", "basis"] as const) {
        expect(entry[field].trim().length, `${entry.id}.${field}`).toBeGreaterThan(20);
      }
    }
    expect(ids).toEqual([
      "sdk-install",
      "consent-start-at-launch",
      "consent-att-after-onboarding",
      "consent-tracking-yes",
      "purchase-events",
      "sdk-purchase-not-revenue",
      "event-properties",
      "storekit-consumables",
      "storekit-filters",
      "storekit-ledger",
      "paywall-viewed",
      "identity",
      "destination-owners",
      "mixed-platform-destination-owners",
      "google-eu-consent",
      "meta-objective-and-event",
      "meta-spend-and-api-ops",
      "apple-server-notifications",
      "silence-test-launches",
    ]);
  });

  it("returns the same guide for the default platform and for ios", () => {
    expect(sdkIntegrationGuide()).toBe(sdkIntegrationGuide("ios"));
  });

  it("starts at launch, never on the ATT answer, and never maps an ATT denial to .denied", () => {
    const launch = directive("consent-start-at-launch");
    for (const consent of [".measurementGranted", ".trackingGranted", ".revoked"]) expect(launch, consent).toContain(consent);
    expect(launch).toMatch(/once at launch, before any track or setConsent call/);
    const later = directive("consent-att-after-onboarding");
    expect(later).toContain("AttriKit.setConsent(.trackingGranted)");
    expect(later).toMatch(/never call setConsent\(\.denied\)/);
    const code = swiftCode(IOS_SDK_INTEGRATION_GUIDE.swift.start_with_consent);
    // The whole launch consent, inside the start call itself.
    const start = collapse(callArguments(code, "AttriKit.start"));
    expect(start).toBe(`apiKey: "pk_...", consent: ${GUIDE_START_CONSENT}`);
    // The prompt only raises consent, after start, only on an allow, and never for an in-app opt-out.
    expect(code.indexOf("AttriKit.start(")).toBeLessThan(code.indexOf("requestConsent()"));
    expect(code.match(/setConsent\(/g)).toHaveLength(1);
    expect(collapse(code)).toMatch(/if !userRefusedMeasurement \{ Task \{ if await AttriKitTracking\.requestConsent\(\) == \.trackingGranted \{ AttriKit\.setConsent\(\.trackingGranted\) \} \} \}$/);
    expect(code).not.toContain(".denied");
  });

  it("puts before start the calls the SDK documents as set before it, and never says start precedes every call", () => {
    // configureConversionValues, setTCFDataCollectionEnabled and setSessionTrackingEnabled are documented
    // as set before start, and a funnel identity set before start rides the first open.
    // Two of them also work later, so the guide never says "only before".
    expect(JSON.stringify(IOS_SDK_INTEGRATION_GUIDE)).not.toMatch(/only before/i);
    expect(JSON.stringify(IOS_SDK_INTEGRATION_GUIDE)).not.toMatch(/before (any|every|all) other AttriKit calls?/i);
    const launch = rule("consent-start-at-launch");
    const swift = IOS_SDK_INTEGRATION_GUIDE.swift.start_with_consent;
    for (const call of BEFORE_START_CALLS) {
      expect(launch, call).toContain(call);
      expect(swift.slice(0, swift.indexOf("AttriKit.start(")), call).toContain(call);
    }
  });

  it("installs AttriKitTracking's IDFV and IDFA provider before start, since AttriKitCore reads them only through it", () => {
    // AttriKitTracking registers the provider on its first use only (AttriKitTracking.swift registerEvidenceProvider);
    // a start before that use sends the first open with no IDFV and, on a launch already authorized, no IDFA.
    const code = swiftCode(IOS_SDK_INTEGRATION_GUIDE.swift.start_with_consent);
    const touch = code.indexOf("_ = AttriKitTracking.vendorIdentifier");
    expect(touch).toBeGreaterThan(-1);
    expect(touch).toBeLessThan(code.indexOf("AttriKit.start("));
    expect(rule("consent-start-at-launch")).toContain("_ = AttriKitTracking.vendorIdentifier");
  });

  it("offers the Meta events the adapters send and states the measured Sales refusal of Lead", () => {
    const meta = rule("meta-objective-and-event");
    for (const [event, network] of [["paywall_viewed", "ViewContent"], ["trial_started", "StartTrial"], ["subscription_started", "Subscribe"], ["purchase", "Purchase"], ["first_open", "Lead"]]) {
      expect(meta, event).toContain(`${network} (${event})`);
    }
    expect(meta).toContain("never Lead (first_open)");
    expect(meta).toContain("2446814");
    expect(meta).toContain("2026-11-30");
    expect(meta).toContain("Sales objective");
  });

  it("reports purchases through one persisted, serialised ledger that never takes a renewal for a new subscription", () => {
    const code = swiftCode(IOS_SDK_INTEGRATION_GUIDE.swift.report_a_purchase);
    expect(code).toMatch(/^actor PurchaseReporter \{/m);
    const report = code.slice(at(code, "func report(_ transaction: Transaction) {"), at(code, "private func eventName("));
    // Check, track and record in one actor method with no suspension point, so two callers cannot both report.
    expect(report).not.toMatch(/\bawait\b/);
    const order = ["guard transaction.ownershipType == .purchased, transaction.revocationDate == nil,", "transaction.environment == .production else { return }",
      "guard let event = eventName(for: transaction) else { return }", "!ledger.contains(key)", "AttriKit.track(attriKitEvent, properties: properties)",
      "ledger.insert(key)", "UserDefaults.standard.set(Array(ledger), forKey: Self.ledgerKey)"].map((marker) => at(collapse(report), marker));
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    // Keys: a purchase by its transaction id, a subscription start by its originalID.
    expect(report).toContain('let key = event == "purchase" ? "purchase:\\(transaction.id)" : "\\(event):\\(transaction.originalID)"');
    // What each property is: never a computed or invented amount.
    expect(collapse(report)).toContain('var properties: [String: AttriKitValue] = ["product_id": .string(transaction.productID)] if let price = transaction.price, let currency = transaction.currency?.identifier { properties["value"] = .number(Double(price.description) ?? NSDecimalNumber(decimal: price).doubleValue) properties["currency"] = .string(currency) properties["currency_code"] = .string(currency) }');
    // The first-run time is written once, and the grace only reaches back a few minutes.
    expect(collapse(code)).toContain("nonisolated static func recordFirstRun() { if UserDefaults.standard.object(forKey: firstRunKey) == nil { UserDefaults.standard.set(Date(), forKey: firstRunKey) } }");
    // A missed recordFirstRun() at launch never drops every purchase: the reporter records the first run on first use.
    expect(code).toMatch(/private let grace: TimeInterval = 300\s*$/m);
    // Which event a transaction is, by product type, and when an old one is not reported at all.
    const naming = collapse(code.slice(at(code, "private func eventName("), at(code, "private func isFreeTrial(")));
    expect(naming).toContain("Self.recordFirstRun() guard let firstRun = UserDefaults.standard.object(forKey: Self.firstRunKey) as? Date else { return nil } let since = firstRun.addingTimeInterval(-grace) guard transaction.purchaseDate > since else { return nil }");
    expect(naming).toContain('case .autoRenewable: let ledger = Set(UserDefaults.standard.stringArray(forKey: Self.ledgerKey) ?? []) let trialReported = ledger.contains("trial_started:\\(transaction.originalID)") guard transaction.originalPurchaseDate > since || trialReported else { return nil } return isFreeTrial(transaction) ? "trial_started" : "subscription_started"');
    expect(naming).toContain('case .consumable, .nonConsumable, .nonRenewable: return "purchase" default: return nil');
    // The reporter never finishes a transaction and runs no listener of its own: the app delivers, reports, then finishes.
    expect(code).not.toMatch(/\.finish\(\)|Transaction\.updates/);
    const usage = IOS_SDK_INTEGRATION_GUIDE.swift.report_a_purchase;
    expect(at(usage, "once the app has delivered the entitlement or credited the consumable")).toBeLessThan(at(usage, "before its own transaction.finish()"));
    const ledger = directive("storekit-ledger");
    for (const fact of ["Call PurchaseReporter.recordFirstRun() at launch", "the reporter also stores it on first use", "persistent storage", "one actor", "no await in between", "the transaction id for purchase", "the subscription's originalID for trial_started and subscription_started",
      "purchaseDate is after the first run", "originalPurchaseDate is also after the first run", "app's own Transaction.updates listener",
      "once the app has delivered the entitlement or credited the consumable and before the app's own transaction.finish()", "never finishes a transaction itself"]) {
      expect(ledger, fact).toContain(fact);
    }
    for (const event of ["trial_started", "subscription_started"]) {
      expect(IOS_SDK_INTEGRATION_GUIDE.events.find((entry) => entry.event === event)?.send_when, event).toContain("Once per originalID");
    }
  });

  it("filters out sandbox, revoked and family-shared transactions and reports consumables that complete later", () => {
    const filters = directive("storekit-filters");
    for (const filter of ["ownershipType == .purchased", "revocationDate == nil", "environment == .production"]) expect(filters, filter).toContain(filter);
    // One rule everywhere: the filters are never relaxed to test, and delivery is checked with paywall_viewed.
    expect(filters).toContain("Never relax these filters to test: check delivery with paywall_viewed instead.");
    expect(filters).not.toMatch(/except while testing/);
    expect(swiftCode(IOS_SDK_INTEGRATION_GUIDE.swift.report_a_purchase)).toContain("transaction.environment == .production else { return }");
    expect(IOS_SDK_INTEGRATION_GUIDE.swift.report_a_purchase).not.toMatch(/drop the environment check/);
    const owners = directive("destination-owners");
    expect(owners).toContain("open a paywall (paywall_viewed) and read list_event_deliveries");
    expect(owners).toContain("add a testEventCode only to a Meta integration this setup created");
    expect(owners).toContain("Never rotate an existing live integration's credential");
    expect(owners).toContain("through the SDK when they go to revenuecat, through RevenueCat when they go to attrkit");
    const consumables = directive("storekit-consumables");
    expect(consumables).toContain("Transaction.updates listener");
    expect(consumables).toContain("transaction.finish() only after the report");
  });

  it("keeps the ATT prompt out of UI-test and screenshot launches too", () => {
    expect(rule("silence-test-launches")).toContain("Do not call AttriKit.start, AttriKit.track or AttriKitTracking.requestConsent()");
  });

});

describe("the guidance given to MCP clients", () => {
  it("starts a user who refused AttriKit measurement under .revoked, since start replaces the stored consent", () => {
    const swift = IOS_SDK_INTEGRATION_GUIDE.swift.start_with_consent;
    const start = swift.slice(swift.indexOf("AttriKit.start("));
    expect(start.slice(0, start.indexOf(")\n"))).toMatch(/consent: userRefusedMeasurement \? \.revoked\s/);
    expect(rule("consent-start-at-launch")).toContain("is started with .revoked instead, on every launch");
    // An ATT allow must not lift that opt-out: setConsent(.trackingGranted) from .revoked begins measurement.
    const later = swift.slice(swift.indexOf("// Later, after onboarding."));
    expect(later).toMatch(/\nif !userRefusedMeasurement \{\n[\s\S]*AttriKit\.setConsent\(\.trackingGranted\)[\s\S]*\n\}$/);
    expect(rule("consent-att-after-onboarding")).toContain("Never call setConsent(.trackingGranted) for a user who refused AttriKit measurement");
  });

  it("never reports an auto-renewal as subscription_started, except the trial-to-paid conversion", () => {
    const purchase = directive("purchase-events");
    expect(purchase).toContain("never an auto-renewal");
    // StoreKit gives the conversion reason .renewal: the ban names it as the exception, or an agent drops every conversion.
    expect(purchase).toContain("The one renewal that is reported is the first paid renewal after a free trial you reported as trial_started");
    expect(IOS_SDK_INTEGRATION_GUIDE.events.find((entry) => entry.event === "subscription_started")?.send_when).toMatch(/^The first paid transaction[\s\S]*after a free trial you reported[\s\S]*never on a renewal/);
  });

  it("gives create_integration all eight families, and moves the four a RevenueCat app reports", () => {
    const { sdk_owns_everything: sdk, revenuecat_reports_subscriptions: revenuecat } = IOS_SDK_INTEGRATION_GUIDE.create_integration_owners;
    for (const owners of [sdk, revenuecat]) {
      expect(Object.keys(owners).sort()).toEqual([...EVENT_FAMILIES].sort());
      for (const owner of Object.values(owners)) expect(DELIVERY_OWNERS).toContain(owner);
    }
    expect(Object.values(sdk).every((owner) => owner === "attrkit")).toBe(true);
    const moved = EVENT_FAMILIES.filter((family) => revenuecat[family] !== sdk[family]);
    expect([...moved].sort()).toEqual(["purchase", "refund", "subscription", "trial"]);
    expect(moved.every((family) => revenuecat[family] === "revenuecat")).toBe(true);
    expect(rule("destination-owners")).toMatch(/delivery_scope at its default, all/);
  });

  it("names only inputs create_integration has, with the delivery_scope default it states", async () => {
    const { client, close } = await connect(async () => new Response("{}", { status: 200 }));
    try {
      const { tools } = await client.listTools();
      const schema = z.object({ properties: z.record(z.string(), z.object({ enum: z.array(z.string()).optional(), description: z.string().optional() }).passthrough()) })
        .parse(tools.find((candidate) => candidate.name === "create_integration")?.inputSchema);
      expect(Object.keys(schema.properties)).toEqual(expect.arrayContaining(["owners", "enable", "delivery_scope"]));
      expect(schema.properties.delivery_scope?.enum).toEqual(["all", "attributed"]);
      expect(schema.properties.delivery_scope?.description).toContain("all (the API's default)");
      expect(schema.properties.enable?.description).toContain("needs all eight families");
    } finally {
      await close();
    }
    const owners = rule("destination-owners");
    expect(owners).toContain("enable: true, which needs all eight families");
    expect(owners).toContain("delivery_scope at its default, all");
  });

  it("never invents a purchase value or currency in the Swift snippet, and warns about the tracking-domain block", () => {
    const swift = IOS_SDK_INTEGRATION_GUIDE.swift.report_a_purchase;
    expect(swift).not.toMatch(/\?\? 0|\?\? ""/);
    expect(swiftCode(swift)).toContain("if let price = transaction.price, let currency = transaction.currency?.identifier {");
    expect(rule("consent-tracking-yes")).toContain("iOS blocks requests to any domain listed in NSPrivacyTrackingDomains until the user allows tracking");
  });

  it("writes no bare try on the throwing event init, which a non-throwing StoreKit listener would not compile", () => {
    for (const [name, swift] of Object.entries(IOS_SDK_INTEGRATION_GUIDE.swift)) {
      expect(swift, name).not.toMatch(/(^|[^\w.])try(?![?!])\b/m);
    }
    expect(swiftCode(IOS_SDK_INTEGRATION_GUIDE.swift.report_a_purchase)).toContain("let attriKitEvent = try? AttriKitEvent(event) else { return }");
  });

  it("identifies the user for RevenueCat, server events and lookups, and keeps sending the funnel identity", () => {
    const identity = rule("identity");
    expect(identity).toContain("AttriKit.setUserID(Purchases.shared.appUserID)");
    expect(identity).toContain("each time the app learns the user's email or phone");
    expect(identity).toContain("404 customer_user_not_found");
  });

  it("says a renewal or refund from RevenueCat or a server is dropped while attrkit owns its family", () => {
    expect(IOS_SDK_INTEGRATION_GUIDE.create_integration_owners.sdk_owns_everything).toMatchObject({ subscription: "attrkit", refund: "attrkit" });
    const renewals = IOS_SDK_INTEGRATION_GUIDE.not_covered.find((line) => line.startsWith("Renewals and refunds:")) ?? "";
    expect(renewals).toContain("with subscription and refund owned by attrkit a copy from RevenueCat or your server is dropped");
    expect(IOS_SDK_INTEGRATION_GUIDE.not_covered.join(" ")).not.toContain("subscription_renewed is sent by RevenueCat or your server");
  });

  it("warns in the purchase snippet that a dated product_id refuses the event", () => {
    expect(IOS_SDK_INTEGRATION_GUIDE.swift.report_a_purchase).toMatch(/"product_id": \.string\(transaction\.productID\)\] \/\/ a run of 8 or more digits refuses the event: rule event-properties/);
  });

  it("starts from the ATT status, as AttriKitTracking maps it, not from advertisingIdentifier, which an all-zero IDFA leaves nil", () => {
    const code = swiftCode(IOS_SDK_INTEGRATION_GUIDE.swift.start_with_consent);
    expect(code).toMatch(/^import AppTrackingTransparency$/m);
    expect(code).not.toContain("advertisingIdentifier");
    expect(directive("consent-start-at-launch")).toContain("ATTrackingManager.trackingAuthorizationStatus == .authorized");
    expect(rule("consent-start-at-launch")).toContain("an authorized device reporting an all-zero IDFA would start under .measurementGranted and withdraw its tracking consent");
  });
});

describe("the privacy-manifest decision of 2026-12-01: attrikit.io stays out of NSPrivacyTrackingDomains", () => {
  const surfaces: [string, string][] = [
    ["get_sdk_integration_guide", JSON.stringify(sdkIntegrationGuide("ios"))],
    ["MCP README", readFileSync(new URL("../README.md", import.meta.url), "utf8")],
  ];
  /** Advice to list AttriKit's ingest host as a tracking domain, unless the sentence says not to. */
  function listsIngestHost(text: string): string[] {
    // Code-comment markers and Markdown backticks removed, so a sentence wrapped over comment lines reads whole.
    const flat = text.replaceAll(/\\n|\s+/g, " ").replaceAll(/ \/{2,3} /g, " ").replaceAll("`", "");
    const advice = [
      /(?:ingest (?:domain|host)|attrikit\.io|AttriKitEndpoint)[^.]{0,40}\b(?:in|to)\b[^.]{0,30}NSPrivacyTrackingDomains/gi,
      /NSPrivacyTrackingDomains[^.]{0,30}\b(?:names|lists|includes?)\b[^.]{0,40}(?:ingest|attrikit\.io|AttriKitEndpoint)/gi,
      /NSPrivacyTrackingDomains<\/key>\s*<array>\s*<string>attrikit\.io/gi,
    ];
    return advice.flatMap((pattern) => [...flat.matchAll(pattern)])
      // A negation just before the host or inside the advice itself ("do not add attrikit.io to", "is never listed in", "keep ... out of").
      .filter((match) => !/\b(?:not|never|out of)\b|don't/i.test(flat.slice(Math.max(0, match.index - 15), match.index + match[0].length)))
      .map((match) => match[0]);
  }

  it("refuses, on every surface, advice to list the ingest host", () => {
    for (const [name, text] of surfaces) expect(listsIngestHost(text), name).toEqual([]);
  });

  it("refuses the advice it was written against", () => {
    // The wording these surfaces carried before the decision: each must be caught.
    for (const old of [
      "the host app's own privacy manifest needs NSPrivacyTracking and the AttriKit ingest domain in NSPrivacyTrackingDomains when it sends the IDFA",
      "the **host app must declare `NSPrivacyTracking` and the actual ingest domain in\nits own privacy manifest's `NSPrivacyTrackingDomains`**",
      "your app's own manifest sets `NSPrivacyTracking=true` and its `NSPrivacyTrackingDomains`\nnames the host you set in `AttriKitEndpoint`",
      "<key>NSPrivacyTrackingDomains</key>\\n<array>\\n  <string>attrikit.io</string>\\n</array>",
    ]) expect(listsIngestHost(old), old).not.toEqual([]);
    expect(listsIngestHost("Do not add attrikit.io to NSPrivacyTrackingDomains.")).toEqual([]);
  });

  it("gives the decision's instruction where a customer reads it", () => {
    const consent = directive("consent-tracking-yes");
    for (const fact of ["Do not add attrikit.io to NSPrivacyTrackingDomains", "omit NSPrivacyTracking and NSPrivacyTrackingDomains",
      "set NSPrivacyTracking to false with an empty NSPrivacyTrackingDomains", "if it declares other SDKs' domains, list only theirs",
      "Keep NSUserTrackingUsageDescription", "gate the IDFA on ATT authorization", "Tracking: Yes for the IDFA and ad-linked data in App Store Connect"]) {
      expect(consent, fact).toContain(fact);
    }
  });

  it("carries a saved Android measurement refusal through Application.onCreate so start() never restarts measurement", () => {
    const androidGuide = sdkIntegrationGuide("android");
    expect(androidGuide.platform).toBe("android");
    if (androidGuide.platform !== "android") return;
    const startRule = androidGuide.rules.find((entry) => entry.id === "android-start");
    expect(startRule?.rule).toContain("ConsentState.REVOKED");
    expect(startRule?.rule).toContain("ConsentState.DENIED");
    expect(startRule?.why).toContain("restarts measurement");
    expect(androidGuide.kotlin.start_sdk).toContain("userRevokedMeasurement -> ConsentState.REVOKED");
    expect(androidGuide.kotlin.start_sdk).toContain("userDeclinedMeasurement -> ConsentState.DENIED");
  });
});

describe("operational Meta Ads, Apple ASSN v2 and release gotchas", () => {
  it("documents Meta creative url_tags macros matching linkTemplate and forbids direct store URLs", () => {
    const expectedQuery = "campaign_id={{campaign.id}}&adset_id={{adset.id}}&ad_id={{ad.id}}&placement={{placement}}&source={{site_source_name}}";
    const meta = rule("meta-objective-and-event");
    for (const fact of ["link_data.link", "video_data.call_to_action.value.link", "url_tags", expectedQuery, "apps.apple.com", "pixel_id", "custom_event_type"]) {
      expect(meta, fact).toContain(fact);
    }
    expect(meta).toMatch(/cold Sales campaign optimizing on Purchase/i);
    // linkTemplate already appends the macros to tracking_url, so url_tags must not repeat them.
    expect(meta).toContain("url_tags must not repeat them");
    expect(TOOL_GUIDE.create_campaign_link.use).toContain("do not repeat them in url_tags");
    expect(TOOL_GUIDE.create_campaign_link.use).toContain(expectedQuery);
    expect(TOOL_GUIDE.create_campaign_link.avoid).toContain("apps.apple.com");
  });

  it("documents Meta account_currency and Graph Batch API rate limits on both platforms", () => {
    const ops = rule("meta-spend-and-api-ops");
    for (const fact of ["account_currency", "CHF", "FX", "Graph Batch API", "POST /", "batch=[...]", "code 17", "2446079"]) {
      expect(ops, fact).toContain(fact);
    }
    expect(ANDROID_SDK_INTEGRATION_GUIDE.rules.some((entry) => entry.id === "meta-spend-and-api-ops")).toBe(true);
    expect(TOOL_GUIDE.pull_network_spend.use).toContain("account_currency");
    expect(TOOL_GUIDE.import_spend.use).toContain("account_currency");
    expect(TOOL_GUIDE.create_integration.use).toContain("2446079");
    // Meta counts each call inside a batch toward rate limits: batching is never sold as a quota fix.
    expect(ops).toContain("X-Business-Use-Case-Usage");
    expect(ops).not.toMatch(/stay within quota/);
    expect(TOOL_GUIDE.create_integration.use).not.toMatch(/to avoid code 17/);
  });

  it("warns that PrivacyInfo.xcprivacy Device ID tracking also requires publishing App Store Connect App Privacy", () => {
    const privacy = rule("consent-tracking-yes");
    for (const fact of ["NSPrivacyCollectedDataTypeDeviceID", "NSPrivacyCollectedDataTypeTracking = true", "Device ID -> Used to Track You", "Guideline 5.1.2"]) {
      expect(privacy, fact).toContain(fact);
    }
  });

  it("documents launch-time SDK start before paywalls and post-value ATT", () => {
    expect(directive("consent-start-at-launch")).toContain("before any paywall or first-run flow");
    expect(directive("consent-att-after-onboarding")).toContain("before the first paywall or purchase");
    expect(directive("consent-att-after-onboarding")).not.toContain("post-purchase");
  });

  it("documents Apple App Store Server Notifications v2 for pre-SDK cohorts and background renewals", () => {
    const assn = rule("apple-server-notifications");
    for (const fact of ["https://attrikit.io/v1/webhooks/apple-notifications", "appAccountToken", "revenuecat", "background", "unmatched store revenue"]) {
      expect(assn, fact).toContain(fact);
    }
    expect(IOS_SDK_INTEGRATION_GUIDE.not_covered.join(" ")).toContain("https://attrikit.io/v1/webhooks/apple-notifications");
    expect(TOOL_GUIDE.configure_revenuecat.use).toContain("https://attrikit.io/v1/webhooks/apple-notifications");
    // Owners move to revenuecat only once Apple's notifications arrive, and destination-owners agrees.
    expect(assn).toContain("until then keep them on attrkit");
    expect(rule("destination-owners")).toContain("App Store Server Notifications v2 that already reach AttriKit");
  });

  it("documents Debug/Simulator gating, Release archive checks and platform_verified verification", () => {
    const testLaunches = rule("silence-test-launches");
    for (const fact of ["Debug/Simulator", "Release archive", "AttriKitEndpoint", "platform_verified"]) {
      expect(testLaunches, fact).toContain(fact);
    }
    expect(TOOL_GUIDE.list_recent_events.use).toContain("platform_verified");
  });

  it("keeps guides and tool guides free of em-dashes", () => {
    for (const [name, value] of [
      ["IOS_SDK_INTEGRATION_GUIDE", JSON.stringify(IOS_SDK_INTEGRATION_GUIDE)],
      ["ANDROID_SDK_INTEGRATION_GUIDE", JSON.stringify(ANDROID_SDK_INTEGRATION_GUIDE)],
      ["TOOL_GUIDE", JSON.stringify(TOOL_GUIDE)],
    ] as const) {
      expect(value, name).not.toContain("—");
    }
  });
});
