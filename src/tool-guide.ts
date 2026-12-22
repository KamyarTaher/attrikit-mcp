import { z } from "zod";

/**
 * What a model needs beyond each tool's own description: when to reach for the tool, when not to,
 * and one argument example. index.ts appends these to the description at registration, so a client
 * (and a directory listing the tools) shows one self-contained text per tool.
 *
 * Every example is a real call: directory-metadata.test.ts sends each one through the server and refuses
 * an example key its input schema does not declare, so a renamed argument fails a test instead of misleading a model.
 */

/** A JSON value, which is what a tool call's arguments are made of. */
type ExampleValue = string | number | boolean | null | readonly ExampleValue[] | { readonly [name: string]: ExampleValue };

export interface ToolGuide {
  /** When this is the right tool. */
  use: string;
  /** When it is not, naming the tool to use instead where there is one. */
  avoid: string;
  /** One argument object a model can copy. */
  example: { readonly [argument: string]: ExampleValue };
}

const APP = "3f2b8c1e-9a4d-4e6b-8c57-2d1f0a9b7e44";
const CAMPAIGN = "a1c4d7e2-5b36-4f08-9e1a-6c2d8b0f3a57";
const LINK = "c9e0b2a4-7d15-4a3c-b6f8-1e5d2a7c9b30";
const KEY = "5d8a1f6c-2e47-4b93-8a0d-9c3e7b1f4a62";
const WEBHOOK = "e7b3c5d9-1a28-4f60-9d4b-0a6c8e2f5b17";
const CONNECTION = "b4d2f6a8-3c19-4e75-a0b8-5f7e1c9d2a36";

export const MIGRATION_GUIDANCE = "Before connecting Meta or TikTok, confirm create_integration exposes outbound_mode (if missing, stop and upgrade @attrkit/mcp to 2.3.0+). Inspect dependencies for AppsFlyerLib, AppsFlyer, AppStack, Adjust, Branch, Singular and Tenjin, and ask the founder whether another tool still sends conversions to that network. If yes or unsure, create with enable: false and outbound_mode: \"observe_only\", verify outbound_mode: \"observe_only\" via list_integrations, then enable via update_integration (action: \"enable\"). For an existing draft, call action: \"set_delivery_options\" with outbound_mode: \"observe_only\" before action: \"enable\". Only after the previous sender is off, call update_integration with action: \"set_delivery_options\" and outbound_mode: \"live\".";

export const TOOL_GUIDE = {
  whoami: {
    use: "first call of a session, to confirm the key works and see its plan, app restriction and read or write scope.",
    avoid: "listing apps (list_apps) or key inventory (list_api_keys).",
    example: {},
  },
  get_usage_cap: {
    use: "to see how close the workspace is to its monthly attributed-install cap.",
    avoid: "changing the cap (set_usage_cap); an app-scoped key cannot read it.",
    example: {},
  },
  set_usage_cap: {
    use: "to set the monthly cap and its alert address, or to clear both with null.",
    avoid: "reading the cap (get_usage_cap); a read-only or app-scoped key is refused. Ask the user for the cap and the alert address; never send the example's values.",
    example: { monthly_qualified_install_cap: 50_000, alert_email: "ops@example.com" },
  },
  list_apps: {
    use: "to find an app_id, which most other tools need. Call it before any app-scoped tool.",
    avoid: "reading one app's configuration (get_app).",
    example: { limit: 20 },
  },
  create_app: {
    use: "at first setup, when the app is not in list_apps yet.",
    avoid: "an app list_apps already shows; use update_app to change it. Send the user's own app name, bundle id and store URL when available, never the example's. For a pre-launch app, omit store_url and add it in Settings (or via update_app) before creating campaign links or launching live Meta ads.",
    example: { name: "Example", bundle_id: "com.example.app", platform: "iOS", store_url: "https://apps.apple.com/app/id1234567890" },
  },
  get_app: {
    use: "to read one app's configuration before changing it.",
    avoid: "finding an app id (list_apps).",
    example: { app_id: APP },
  },
  update_app: {
    use: "to change an app's name, bundle id, store URL, timezone or coverage mode. Send only what changes.",
    avoid: "retiring an app (archive_app) or disabling a link (update_link_status).",
    example: { app_id: APP, timezone: "Europe/Paris" },
  },
  archive_app: {
    use: "only when an app is retired for good and the owner asked for it.",
    avoid: "pausing one campaign (update_link_status) or replacing a leaked SDK key (rotate_publishable_key).",
    example: { app_id: APP },
  },
  get_publishable_key: {
    use: "when writing the SDK start call for an app.",
    avoid: "a management key (create_api_key); this is the SDK key an app ships with.",
    example: { app_id: APP },
  },
  get_sdk_integration_guide: {
    use: "before wiring or changing the SDK start call, purchase reporting, campaign link placement, Meta Ads setup (url_tags, CAPI events, account_currency, Graph Batch API), Apple App Store Server Notifications v2, App Privacy submission, or ad-network settings of an iOS or Android app.",
    avoid: "the app's own key (get_publishable_key) or what is arriving now (list_recent_events); it is fixed text and reads no app data.",
    example: { platform: "ios" },
  },
  rotate_publishable_key: {
    use: "only when the SDK key leaked or must be replaced.",
    avoid: "reading the current key (get_publishable_key); shipped apps keep the old key only until the grace deadline.",
    example: { app_id: APP },
  },
  list_api_keys: {
    use: "to see which management keys exist, their scopes and the app each is limited to.",
    avoid: "learning what the current key may do (whoami); secrets are never listed.",
    example: {},
  },
  create_api_key: {
    use: "to give a script or teammate a narrower key than your own, for example read-only or one app.",
    avoid: "an SDK key (get_publishable_key); the secret is shown once, so store it at once.",
    example: { label: "reporting agent", scopes: ["read"], app_id: APP },
  },
  revoke_api_key: {
    use: "to cut off a key that leaked or is no longer needed.",
    avoid: "a key you are still using to call this server; it stops working at once.",
    example: { key_id: KEY },
  },
  list_links: {
    use: "to find the tracking_url of existing campaign links, or a link id for update_link_status.",
    avoid: "campaign performance (list_campaigns).",
    example: { app_id: APP, limit: 50 },
  },
  create_campaign_link: {
    use: "to get the tracking_url an ad should point to, after the ad network's own campaign exists. For Meta creatives, point link_data.link or video_data.call_to_action.value.link to the whole tracking_url (https://attrikit.io/c/<slug>?campaign_id={{campaign.id}}&adset_id={{adset.id}}&ad_id={{ad.id}}&placement={{placement}}&source={{site_source_name}}): it already carries the Meta macros, so Meta populates click-level IDs on redirect; do not repeat them in url_tags.",
    avoid: "a link that already exists (list_links); never put apps.apple.com, play.google.com or hardcoded static IDs in a Meta ad (direct store URLs strip attribution). Pass network_campaign_id only as the network's real campaign id: once set, a different one is refused.",
    example: { app_id: APP, network: "meta", destination_url: "https://apps.apple.com/app/id1234567890", campaign_name: "Spring launch", network_campaign_id: "120210000000000000" },
  },
  update_link_status: {
    use: "to disable or re-enable a link, or to attach the network's campaign id to a link made without one.",
    avoid: "creating a link (create_campaign_link). Send status only to change it: disabled stops the link sending people to the store.",
    example: { link_id: LINK, status: "active" },
  },
  list_campaigns: {
    use: "to review campaign profit, spend and payback, with the engine's recommended_call per campaign.",
    avoid: "the single call to act on (get_campaign_decision) or ad-level detail (list_ads).",
    example: { app_id: APP, period: "30d" },
  },
  list_ads: {
    use: "to compare creatives: ROAS, CPA and CPC per ad and ad set.",
    avoid: "campaign-level decisions (get_campaign_decision).",
    example: { app_id: APP, from: "2026-11-01", to: "2026-11-07" },
  },
  list_recent_events: {
    use: "to check that installs and events are arriving, for example after wiring the SDK or verifying platform_verified on live App Store Release installs.",
    avoid: "bulk data (export_events) or why an event did not reach a network (list_event_deliveries).",
    example: { app_id: APP, limit: 10 },
  },
  list_event_deliveries: {
    use: "to explain why an event did or did not reach Meta, TikTok or Google.",
    avoid: "browsing events themselves (list_recent_events).",
    example: { app_id: APP, state: "suppressed", limit: 20 },
  },
  get_campaign_decision: {
    use: "to know whether to scale, cut or hold each campaign before changing a budget.",
    avoid: "your own recomputation; quote the call as returned.",
    example: { app_id: APP, period: "30d" },
  },
  record_campaign_decision: {
    use: "after acting on a get_campaign_decision call, to log that decision for the same period.",
    avoid: "forming a decision of your own, or recording one you did not review.",
    example: { app_id: APP, campaign_id: CAMPAIGN, call: "hold", period: "30d" },
  },
  get_apple_notifications: {
    use: "Read the webhook URL, production receipt status and last Apple server notification.",
    avoid: "changing subscription event owners (update_integration).",
    example: { app_id: APP },
  },
  get_traffic_integrity: {
    use: "Read traffic integrity signals for an app, campaign or reporting window.",
    avoid: "reading campaign decisions (get_campaign_decision).",
    example: { period: "30d" },
  },
  get_meta_dataset_quality: {
    use: "Read dataset quality for a Meta connection with a workspace key.",
    avoid: "checking individual event deliveries (list_event_deliveries).",
    example: { connection_id: CONNECTION },
  },
  get_attribution_rollup: {
    use: "for the account-level picture: installs by evidence class, MER, revenue and data freshness.",
    avoid: "per-campaign detail (list_campaigns).",
    example: { app_id: APP, period: "7d" },
  },
  get_spend: {
    use: "to check what spend AttriKit holds and how fresh it is, before or after an import.",
    avoid: "loading spend (import_spend, pull_network_spend).",
    example: { app_id: APP, from: "2026-11-01", to: "2026-11-07" },
  },
  import_spend: {
    use: "to load spend from a CSV or another source when no ad network connection can supply it. Verify the ad account's real currency (Meta account_currency can be CHF, EUR, GBP or JPY, not USD) before setting currency.",
    avoid: "a connected network (pull_network_spend); campaign_id is the AttriKit uuid from list_campaigns, not the network's.",
    example: {
      app_id: APP,
      network: "meta",
      currency: "USD",
      covers_from: "2026-11-01",
      covers_to: "2026-11-01",
      rows: [{ campaign_id: CAMPAIGN, metric_date: "2026-11-01", spend_minor_units: 12_500 }],
    },
  },
  set_cost_model: {
    use: "to tell AttriKit the store commission, payment fees and variable costs that profit decisions use.",
    avoid: "loading ad spend (import_spend). Ask the user for the effective date, commission, fees and costs, never send the example's: each call adds a version that moves profit from that date on.",
    example: { app_id: APP, effective_at: "2026-11-01", store_commission_bps: 1500, payment_fee_bps: 0, variable_cogs_kind: "bps", variable_cogs_value: 0 },
  },
  pull_network_spend: {
    use: "for an immediate or longer spend pull from a connected Meta, Google or TikTok account. Meta Insights returns raw spend in account_currency (not necessarily USD); AttriKit reads account_currency and reconciles currencies via daily FX rates when a workspace reporting currency is set.",
    avoid: "a network with no active integration (create_integration first) or CSV data (import_spend).",
    example: { app_id: APP, network: "meta", covers_from: "2026-11-01", covers_to: "2026-11-07" },
  },
  list_integrations: {
    use: "to find a connection_id, or to check which ad networks are connected and ready.",
    avoid: "changing one (update_integration).",
    example: {},
  },
  create_integration: {
    use: "to connect an ad network so AttriKit can send it events and pull its spend, after configure_revenuecat when the app uses RevenueCat (or once Apple App Store Server Notifications v2 already reach AttriKit), with enable true. For Meta web-redirect campaigns, keep ad set pixel_id and custom_event_type aligned with AttriKit's forwarded web events, and avoid cold Sales campaigns on Purchase with zero prior purchases (start on ViewContent on Sales, or Lead on Leads). When iOS apps (Apple Server Notifications v2 or RevenueCat) and Android apps (direct Play Billing SDK) share a workspace, split them into separate connections with disjoint app_ids so revenuecat ownership never suppresses Android SDK purchases and attrkit ownership never suppresses iOS server renewals/refunds. When managing many Meta objects via the Graph API, batching (POST / with batch=[...]) saves round trips but each call still counts toward rate limits; on code 17 / subcode 2446079, back off per the X-Business-Use-Case-Usage header. " + MIGRATION_GUIDANCE,
    avoid: "an existing connection (update_integration); ask the user for the credential, never invent one. Choose owners per family as the description says, never the example's: an app that reports subscriptions only through RevenueCat, or through Apple App Store Server Notifications v2 that already reach AttriKit, needs revenuecat for trial, subscription, purchase and refund. Only for an app relying on Apple App Store Server Notifications v2 without RevenueCat, keep them on attrkit until those notifications arrive.",
    example: {
      network: "meta",
      account_ref: "act_1234567890",
      credential: "{\"pixelId\":\"...\",\"accessToken\":\"...\"}",
      owners: { install: "attrkit", session: "attrkit", trial: "attrkit", subscription: "attrkit", purchase: "attrkit", refund: "attrkit", paywall: "attrkit", business: "attrkit" },
      enable: true,
      outbound_mode: "observe_only",
    },
  },
  update_integration: {
    use: "to rotate a credential, enable or disable delivery, change the owners of an integration (enable with owners), or change delivery_scope and renewal_event. " + MIGRATION_GUIDANCE,
    avoid: "a new connection (create_integration) or removing one (delete_integration).",
    example: { connection_id: CONNECTION, action: "enable" },
  },
  delete_integration: {
    use: "only to remove a connection the owner no longer wants.",
    avoid: "pausing delivery (update_integration with action disable); an enabled connection is refused.",
    example: { connection_id: CONNECTION },
  },
  get_revenuecat: {
    use: "to check whether RevenueCat is connected and to read the webhook URL to paste into RevenueCat.",
    avoid: "changing the setup (configure_revenuecat).",
    example: { app_id: APP },
  },
  configure_revenuecat: {
    use: "to connect an app to RevenueCat so subscription purchases, background renewals and refunds reach AttriKit. For StoreKit 2 apps without RevenueCat, connect Apple App Store Server Notifications v2 (https://attrikit.io/v1/webhooks/apple-notifications) instead so pre-SDK cohorts and background renewals are captured.",
    avoid: "reading status (get_revenuecat); ask the user for both secrets, never send the example's: a published secret lets anyone forge webhooks.",
    example: { app_id: APP, provider_app_id: "app1a2b3c4d5e", authorization_secret: "a-shared-secret-of-16-or-more-characters" },
  },
  list_webhooks: {
    use: "to see which outbound webhook subscriptions exist and their ids.",
    avoid: "creating one (create_webhook); signing secrets are never listed.",
    example: {},
  },
  create_webhook: {
    use: "to have AttriKit post installs, events, decisions or fraud notices to your HTTPS endpoint.",
    avoid: "a private, local or non-HTTPS URL; those are refused. Use the user's own endpoint, never the example's. The signing secret is shown once.",
    example: { url: "https://example.com/hooks/attrikit", event_types: ["install", "decision"] },
  },
  delete_webhook: {
    use: "to stop notifications to an endpoint.",
    avoid: "finding the id (list_webhooks).",
    example: { subscription_id: WEBHOOK },
  },
  export_events: {
    use: "for a bulk dump of one app's installs and events over a date range, to analyse elsewhere.",
    avoid: "a quick look (list_recent_events); page version 2 with next_cursor rather than widening the range.",
    example: { app_id: APP, from: "2026-11-01", to: "2026-11-07", version: 2, format: "ndjson", limit: 1000 },
  },
  send_server_event: {
    use: "from a backend, to report an analytics or ad-network delivery event for a user your app identified with AttriKit.setUserID (reaches destinations whose family sender is customer).",
    avoid: "events the SDK already sends, financial ledger revenue (Overview revenue and ROAS come only from RevenueCat or Apple App Store Server Notifications v2, never from send_server_event), or a user with no install (a 404 customer_user_not_found). Give each event a new event_id, never the example's: a repeated id is dropped as a duplicate. Set occurred_at to when the event happened, never the example's. Set consent to what the user actually gave, never the example's.",
    example: {
      app_id: APP,
      customer_user_id: "user_8841",
      event_id: "0b6f3d1e-4c2a-4e87-9f15-7a1d5c3e9b02",
      event_name: "purchase",
      event_version: 1,
      occurred_at: "2026-11-05T14:30:00Z",
      consent: { measurement: "granted", tracking: "granted", policy_version: 1 },
      properties: { value: 9.99, currency: "USD", currency_code: "USD" },
    },
  },
  lookup_customer_attribution: {
    use: "to answer which campaign or ad brought one of your users, by the id your app passed to AttriKit.setUserID.",
    avoid: "aggregate questions (get_attribution_rollup); it reads only and changes nothing.",
    example: { app_id: APP, customer_user_id: "user_8841" },
  },
} as const satisfies Record<string, ToolGuide>;

/** The description a client lists: the tool's own text, then when to use it, when not, and an example. */
export function guidedDescription(base: string, guide: ToolGuide): string {
  return `${base} Use when: ${guide.use} Not for: ${guide.avoid} Example arguments: ${JSON.stringify(guide.example)}`;
}

/**
 * The shape every successful result carries in structuredContent, beside the text content. The API
 * answers `{ data, ...paging }`; an empty 204 is `{ value: null }`; a CSV or NDJSON export is
 * `{ value: "<text>" }`; a paged call adds `next_cursor`. Anything else the API adds to the envelope
 * passes through, so the schema describes the stable parts without refusing a new field.
 */
export const RESULT_SCHEMA = z.object({
  data: z.unknown().optional().describe("The API's answer: an object, or an array for a list. Absent on an export or an empty success."),
  value: z.unknown().optional().describe("Set instead of data when the answer is not a JSON envelope: the export text (CSV or NDJSON), or null for an empty success."),
  next_cursor: z.string().nullable().optional().describe("Send this back as cursor to read the next page. Null or absent on the last page."),
}).passthrough();
