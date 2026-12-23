import { MIGRATION_GUIDANCE } from "./tool-guide";

/**
 * The guide `get_sdk_integration_guide` returns: how to wire the AttriKit iOS SDK so AttriKit has the
 * most signal to send to ad networks. Text only. The tool reads this constant and makes no API call,
 * and nothing here changes what a network receives: it tells the integrating agent to send MORE of
 * what the SDK and the server already accept.
 *
 * Every rule carries `basis`, the place that backs it, because an agent wiring an app should be able
 * to tell what AttriKit's own code enforces from what is Apple platform behaviour. sdk-integration-guide.test.ts
 * pins the facts it can check from this repository (the adapters' event names, the ISO 4217 exponents,
 * the SDK consent defaults it names); the iOS SDK itself lives in KamyarTaher/attrikit-ios.
 */

export const SDK_INTEGRATION_PLATFORMS = ["ios", "android"] as const;
type SdkIntegrationPlatform = (typeof SDK_INTEGRATION_PLATFORMS)[number];

type GuideRule = {
  /** Stable handle, so a client can refer to one rule. */
  id: string;
  rule: string;
  why: string;
  /** Where the claim comes from: AttriKit code, the SDK README, or Apple's StoreKit (not checked by AttriKit). */
  basis: string;
};

type GuideEvent = {
  event: string;
  send_when: string;
  /** What Meta and TikTok receive it as on a web connection (Meta actionSource website, TikTok eventSource web: the defaults). */
  web_connection_name: string;
  /** What they receive on an app connection (Meta actionSource app, TikTok eventSource app): the event's own name. */
  app_connection_name: string;
  properties: string;
};

type BaseSdkIntegrationGuide = {
  purpose: string;
  checked_against: string;
  /** The oldest OS version the rules and snippets compile for. */
  requires: string;
  docs: string[];
  rules: GuideRule[];
  events: GuideEvent[];
  create_integration_owners: {
    sdk_owns_everything: { [family: string]: string };
    revenuecat_reports_subscriptions: { [family: string]: string };
  };
  /** Explicit end-to-end checks to confirm before calling the integration done. */
  post_setup_checks: string[];
  not_covered: string[];
};

type IosSdkIntegrationGuide = BaseSdkIntegrationGuide & {
  platform: "ios";
  swift: { start_with_consent: string; report_a_purchase: string };
};

type AndroidSdkIntegrationGuide = BaseSdkIntegrationGuide & {
  platform: "android";
  kotlin: { start_sdk: string; report_play_purchase: string };
};

type SdkIntegrationGuide = IosSdkIntegrationGuide | AndroidSdkIntegrationGuide;

const START_WITH_CONSENT = `import AppTrackingTransparency
import AttriKitCore
import AttriKitTracking

// Settings the SDK reads before start go first, and only those the app uses:
// AttriKit.configureConversionValues(schema), AttriKit.setFunnelIdentity(email:phone:) when the app already
// holds the user's email or phone (its hashes then ride the first open), AttriKit.setTCFDataCollectionEnabled(_:)
// and AttriKit.setSessionTrackingEnabled(_:).
// Then start at launch, before any track or setConsent call: the first open of a user who quits during onboarding is measured.
// The ATT status itself decides: .trackingGranted on a launch after the user allowed tracking, .measurementGranted on
// every other launch. Not advertisingIdentifier: it is also nil for an authorized device that reports an all-zero IDFA,
// and starting that install under .measurementGranted would withdraw the tracking consent it gave.
// AttriKitCore reads the IDFV and the IDFA only once AttriKitTracking is first used, so touch it before start:
// without this line the first open carries no IDFV, and a launch already authorized sends no IDFA.
_ = AttriKitTracking.vendorIdentifier
// start replaces the consent the SDK stored, so a user who refused AttriKit measurement in the app's own
// settings (not an ATT answer) is started under .revoked on every launch, from the app's own stored choice.
AttriKit.start(
    apiKey: "pk_...",
    consent: userRefusedMeasurement ? .revoked
        : ATTrackingManager.trackingAuthorizationStatus == .authorized ? .trackingGranted : .measurementGranted
)

// Later, after onboarding. NSUserTrackingUsageDescription must be in Info.plist.
// Skipped for a user who refused AttriKit measurement: setConsent(.trackingGranted) would measure them again.
if !userRefusedMeasurement {
    Task {
        if await AttriKitTracking.requestConsent() == .trackingGranted {
            AttriKit.setConsent(.trackingGranted)
        } // any other answer: leave measurement as it is, never setConsent(.denied)
    }
}`;

const REPORT_A_PURCHASE = `import AttriKitCore
import Foundation
import StoreKit

// One reporter for the app. It never finishes a transaction: the app keeps its own Transaction.updates listener and
// its own purchase flow. Call PurchaseReporter.recordFirstRun() at launch; the reporter also records it on first use. In the app's
// Transaction.updates listener, and after a Product.purchase() success, call
//     await PurchaseReporter.shared.report(transaction)
// once the app has delivered the entitlement or credited the consumable, and before its own transaction.finish().
// report(_:) checks the ledger, tracks and records with no await in between, so both callers can never report one
// transaction twice.
actor PurchaseReporter {
    static let shared = PurchaseReporter()
    private static let firstRunKey = "attrikit.purchase-ledger.first-run"
    private static let ledgerKey = "attrikit.purchase-ledger"
    private let grace: TimeInterval = 300 // Apple's clock against the device's

    nonisolated static func recordFirstRun() {
        if UserDefaults.standard.object(forKey: firstRunKey) == nil {
            UserDefaults.standard.set(Date(), forKey: firstRunKey)
        }
    }

    func report(_ transaction: Transaction) {
        // Rule storekit-filters: never relaxed to test; a delivery check uses paywall_viewed.
        guard transaction.ownershipType == .purchased, transaction.revocationDate == nil,
              transaction.environment == .production else { return }
        guard let event = eventName(for: transaction) else { return }
        // Rule storekit-ledger: purchases by transaction id, subscription starts by originalID.
        let key = event == "purchase" ? "purchase:\\(transaction.id)" : "\\(event):\\(transaction.originalID)"
        var ledger = Set(UserDefaults.standard.stringArray(forKey: Self.ledgerKey) ?? [])
        guard !ledger.contains(key), let attriKitEvent = try? AttriKitEvent(event) else { return }
        var properties: [String: AttriKitValue] = ["product_id": .string(transaction.productID)] // a run of 8 or more digits refuses the event: rule event-properties
        if let price = transaction.price, let currency = transaction.currency?.identifier {
            properties["value"] = .number(Double(price.description) ?? NSDecimalNumber(decimal: price).doubleValue)
            properties["currency"] = .string(currency)
            properties["currency_code"] = .string(currency) // keep both keys for Meta, TikTok and Google compatibility
        } // a missing price or currency is left out, never sent as 0 or an empty code
        AttriKit.track(attriKitEvent, properties: properties)
        ledger.insert(key) // recorded only once the event is handed to track, and persisted
        UserDefaults.standard.set(Array(ledger), forKey: Self.ledgerKey)
    }

    private func eventName(for transaction: Transaction) -> String? {
        Self.recordFirstRun() // a launch that missed the call still gets a first run: a purchase before it is not replayed
        guard let firstRun = UserDefaults.standard.object(forKey: Self.firstRunKey) as? Date else { return nil }
        let since = firstRun.addingTimeInterval(-grace)
        guard transaction.purchaseDate > since else { return nil } // never replay an old transaction
        switch transaction.productType {
        case .autoRenewable:
            // A subscription bought before this install (a reinstall, a second device, an app update): its renewals are not new.
            let ledger = Set(UserDefaults.standard.stringArray(forKey: Self.ledgerKey) ?? [])
            let trialReported = ledger.contains("trial_started:\\(transaction.originalID)")
            guard transaction.originalPurchaseDate > since || trialReported else { return nil }
            return isFreeTrial(transaction) ? "trial_started" : "subscription_started"
        case .consumable, .nonConsumable, .nonRenewable:
            return "purchase"
        default:
            return nil
        }
    }

    private func isFreeTrial(_ transaction: Transaction) -> Bool {
        if #available(iOS 17.2, macOS 14.2, *) {
            return transaction.offer?.paymentMode == .freeTrial
        }
        return transaction.offerPaymentModeStringRepresentation == "FREE_TRIAL"
    }
}
`;

type OwnerMatrix = { [family: string]: string };

const OWNERS_ALL_SDK = {
  install: "attrkit",
  session: "attrkit",
  trial: "attrkit",
  subscription: "attrkit",
  purchase: "attrkit",
  refund: "attrkit",
  paywall: "attrkit",
  business: "attrkit",
} satisfies OwnerMatrix;

const OWNERS_REVENUECAT = { ...OWNERS_ALL_SDK, trial: "revenuecat", subscription: "revenuecat", purchase: "revenuecat", refund: "revenuecat" } satisfies OwnerMatrix;

export const IOS_SDK_INTEGRATION_GUIDE: IosSdkIntegrationGuide = {
  platform: "ios",
  purpose: "Wire the AttriKit iOS SDK so AttriKit has the most signal to send to Meta, TikTok and Google. Each rule is something to send or set, with its reason.",
  requires: "iOS 16 or later, the AttriKit SDK's own minimum (Package.swift), so Transaction.currency, environment and revocationDate need no availability check. Transaction.offer needs iOS 17.2: the trial_started event and the report_a_purchase snippet give the check to use before it.",
  checked_against: "AttriKit iOS SDK 2.9.0 (Sources/AttriKitCore, AttriKitTracking, AttriKitSuperwall) and the AttriKit server adapters, 2026-12-22. A rule whose basis says StoreKit is Apple platform behaviour that AttriKit does not check.",
  docs: [
    "https://attrikit.io/en/docs/sdk-ios",
    "https://github.com/KamyarTaher/attrikit-ios (README: App Tracking Transparency, What your app must declare)",
    "https://attrikit.io/en/docs/integrations/meta",
    "https://attrikit.io/en/docs/apple-signals#server-notifications",
  ],
  rules: [
    {
      id: "sdk-install",
      rule: "Add the Swift package https://github.com/KamyarTaher/attrikit-ios with the AttriKitCore and AttriKitTracking products to the app target. In the app's Info.plist set AttriKitEndpoint to https://attrikit.io, NSUserTrackingUsageDescription to a sentence the app owner approves, and BGTaskSchedulerPermittedIdentifiers to include io.attrikit.sdk.retry.",
      why: "The SDK ships no compiled-in host: without AttriKitEndpoint it traps in a DEBUG build and sends nothing in a release build. https://attrikit.io is the one ingest host of every workspace; the publishable key routes each event to its app. AttriKitTracking carries requestConsent() and the IDFA, which the ATT rules below need, and without the usage description the ATT prompt never appears. Without the background task identifier iOS refuses the SDK's background retry.",
      basis: "attrikit-ios README (Installation; Core setup) and Sources/AttriKitCore/CoreRuntime.swift liveEndpoint(); https://attrikit.io/en/docs/sdk-ios#host-declarations",
    },
    {
      id: "consent-start-at-launch",
      rule: "Call AttriKit.start(apiKey:consent:) once at launch, before any track or setConsent call and before any paywall or first-run flow, with .measurementGranted, or with .trackingGranted when ATT is already authorized (ATTrackingManager.trackingAuthorizationStatus == .authorized). Do not wait for the ATT answer before starting. Just before start, read AttriKitTracking.vendorIdentifier once (_ = AttriKitTracking.vendorIdentifier). The settings the SDK reads before start go just before it, for those the app uses: configureConversionValues, setFunnelIdentity when the app already holds the user's email or phone, setTCFDataCollectionEnabled and setSessionTrackingEnabled. A user who refused AttriKit measurement itself in the app (not an ATT answer) is started with .revoked instead, on every launch, from the app's own stored choice.",
      why: "The first open is sent at start, so calling start before any paywall or first-run flow captures both the install and early paywall_viewed events without gating SDK initialization on ATT. A user who quits during onboarding, before any prompt, is an install the ad network would never hear of if the app waited, and the SDK has no way to recover it. .measurementGranted measures the install and AttriKit's servers deliver its events to the connected destinations, without the IDFA. On a later launch for an install AttriKit holds as tracking-consented, start(.measurementGranted) is sent as a withdrawal once the app leaves the foreground, so pass .trackingGranted at launch when ATT is authorized. A conversion schema and the TCF and session-tracking switches are documented as set before start, and a funnel identity set before start is hashed into the first open itself, while one set after it reaches the server in a later identify. start replaces the consent the SDK stored with the one it is given, so starting an opted-out user under .measurementGranted measures them again. The launch check reads the ATT status, not AttriKitTracking.advertisingIdentifier: that is nil unless ATT is authorized and the IDFA is not the all-zero value, so an authorized device reporting an all-zero IDFA would start under .measurementGranted and withdraw its tracking consent. AttriKitCore gets the IDFV and the IDFA from a provider that AttriKitTracking installs on its first use (requestConsent, advertisingIdentifier or vendorIdentifier); a start before that use sends the first open with no IDFV, and a later launch already authorized, where the app does not ask ATT again, with no IDFA.",
      basis: "attrikit-ios README (App Tracking Transparency: 'If measurement already started under .measurementGranted'; first-party funnel identity; Engagement signals; SKAdNetwork conversion values; EU consent for Google); attrikit-ios Sources: AttriKit.swift configureConversionValues, setTCFDataCollectionEnabled and setSessionTrackingEnabled, CoreRuntime.swift start(), AttriKitTracking.swift advertisingIdentifier and its ATT status mapping (authorized is .trackingGranted); AttriKit's setup prompt (https://attrikit.io/en/docs/mcp)",
    },
    {
      id: "consent-att-after-onboarding",
      rule: "Ask for ATT after onboarding, once the user has seen the app's value and before the first paywall or purchase, with AttriKitTracking.requestConsent() (add the AttriKitTracking product and NSUserTrackingUsageDescription to Info.plist first), never blocking initial launch attribution. On .trackingGranted call AttriKit.setConsent(.trackingGranted). On any other answer do nothing: never call setConsent(.denied), and never start with .denied, for an ATT denial. Never call setConsent(.trackingGranted) for a user who refused AttriKit measurement in the app (started with .revoked), whatever the ATT answer.",
      why: "setConsent(.trackingGranted) makes the SDK send a tracking consent receipt and then the IDFA, in the same launch. Asking after the user sees app value avoids blocking first-open attribution or cutting onboarding conversion, and asking before the first paywall or purchase lets a user who allows tracking carry the IDFA on that purchase. requestConsent() returns .denied for an ATT denial or restriction, and .denied stops measurement, wipes queued data and sends nothing, so passing it through loses a user who declined ATT and could still be measured. It returns .unknown while ATT is undetermined, when NSUserTrackingUsageDescription is missing or empty, and on macOS: nothing changes, and a persistent .unknown after the prompt means the Info.plist key is missing. Only .denied and .revoked wipe queued data; use them for a user who refused AttriKit measurement itself. setConsent(.trackingGranted) on an install held at .revoked begins measurement again, so an ATT allow never overrides the app's own opt-out.",
      basis: "attrikit-ios README (App Tracking Transparency); attrikit-ios Sources: AttriKitTracking.swift requestConsent() and consent(for:), CoreRuntime.swift setConsent()",
    },
    {
      id: "consent-tracking-yes",
      rule: "Tell the user that once a Meta, TikTok or Google destination is connected, the app's App Store Connect App Privacy answers carry the worksheet's rows as Used for tracking: Yes (Purchase History too once purchase events are sent). Declaring NSPrivacyCollectedDataTypeDeviceID with NSPrivacyCollectedDataTypeTracking = true in PrivacyInfo.xcprivacy (which AttriKitTracking ships) is necessary but not sufficient: the app owner must also update and publish the App Store Connect App Privacy form (Device ID -> Used to Track You, plus the other worksheet rows) in the App Store Connect web UI before submission. For the host app's privacy manifest, tell them: Do not add attrikit.io to NSPrivacyTrackingDomains. Because attrikit.io carries non-tracking events, consent receipts and GDPR deletion (/v1/privacy/delete), listing it makes iOS block those requests without ATT authorization. If the app's PrivacyInfo.xcprivacy has no other tracking domains, omit NSPrivacyTracking and NSPrivacyTrackingDomains (or set NSPrivacyTracking to false with an empty NSPrivacyTrackingDomains); if it declares other SDKs' domains, list only theirs. Keep NSUserTrackingUsageDescription, gate the IDFA on ATT authorization, and declare Tracking: Yes for the IDFA and ad-linked data in App Store Connect. Point them to the worksheet in the SDK README (https://github.com/KamyarTaher/attrikit-ios#what-your-app-must-declare) and the docs (https://attrikit.io/en/docs/sdk-ios#host-declarations); do not fill the answers in for them.",
      why: "AttriKit's servers do not check ATT: they send each mapped event to a connected destination once the consent the app gave allows measurement, so the declaration is the app owner's to make. Submitting a binary whose embedded PrivacyInfo.xcprivacy declares Device ID tracking without updating and publishing the matching App Store Connect App Privacy answers triggers Apple Guideline 5.1.2 or inaccurate privacy-label rejection. iOS blocks requests to any domain listed in NSPrivacyTrackingDomains until the user allows tracking. attrikit.io is the one ingest host, serving first opens, events, consent receipts and deletion, so listing it stops measuring, and erasing, every user who has not allowed tracking: SDK 2.2.0 listed it in its own manifests and 2.2.1 reverted that for this reason. The IDFA stays gated on ATT authorization by the SDK itself, whatever the manifest says.",
      basis: "AttriKit's privacy-manifest decision of 2026-12-01 (option A: the ingest host stays out of NSPrivacyTrackingDomains), delegated by the owner; Apple App Store Review Guideline 5.1.2 and App Privacy publishing requirement; attrikit-ios README (What your app must declare; App Tracking Transparency, the host manifest paragraph; Installation, the 2.2.1 note); attrikit-ios Sources/AttriKitCore/CoreRuntime.swift (v1/privacy/delete on the same host); https://attrikit.io/en/docs/sdk-ios#host-declarations",
    },
    {
      id: "purchase-events",
      rule: "Report each StoreKit transaction that matches an event's send_when as one event from the events list, and never an auto-renewal (a later renewal of a subscription already reported): it is not subscription_started. The one renewal that is reported is the first paid renewal after a free trial you reported as trial_started: StoreKit gives that conversion transaction reason .renewal, and it is subscription_started. Send it with value (decimal, major units), currency (upper-case ISO 4217), currency_code (the same code) and product_id. Take value straight from the transaction's Decimal price. Never send price_minor_units computed on the device.",
      why: "subscription_started reaches Meta and TikTok as Subscribe, a new subscriber; a renewal reported under it counts one subscriber again every period and inflates what bidding optimises on. The adapters pass a value you send through unchanged and derive one from price_minor_units only when value is absent, dividing by the ISO 4217 exponent. A device that scales by NumberFormatter's fraction digits gets 0 digits for HUF, IDR, COP and PKR where ISO 4217 says 2 (and 3 for IQD), so the amount arrives 100 times too low. On a web connection (the default) a purchase without a valid value and currency reaches Meta and TikTok as a custom event named purchase, not as Purchase, and value-based bidding gets nothing; an app connection (Meta actionSource app, TikTok eventSource app) always sends it as purchase. Send currency_code alongside currency for Google compatibility (AttriKit's Google adapter reads currency_code first and falls back to a valid ISO 4217 currency when value is present). The SKAdNetwork conversion schema, if configured, also reads value and currency and ignores a currency other than its own.",
      basis: "AttriKit's server delivery to Meta, TikTok and Google: a value is passed through, a price_minor_units is divided by the ISO 4217 exponent, Purchase needs a valid value and currency, and Google reads currency_code with fallback to ISO 4217 currency (https://attrikit.io/en/docs/integrations/meta and the TikTok and Google pages); attrikit-ios Sources/AttriKitCore/ConversionValues.swift",
    },
    {
      id: "sdk-purchase-not-revenue",
      rule: "Treat SDK trial_started, subscription_started and purchase events (and send_server_event calls) as ad-network and funnel signals only: they never write financial ledger revenue (Overview revenue, campaign ROAS, payback or decisions). On iOS, connect RevenueCat or Apple App Store Server Notifications v2 (https://attrikit.io/v1/webhooks/apple-notifications) for verified ledger revenue. On Android, connect RevenueCat for verified ledger revenue: direct Google Play Billing SDK events feed Live events and ad networks, not Overview revenue or ROAS.",
      why: "AttriKit books financial revenue only from store-verified provider feeds (RevenueCat webhooks or signed Apple App Store Server Notifications v2) so client-tampered, test or refunded transactions never corrupt ROAS or payback. An integration that wires SDK purchase events alone will show events in Live events and forward conversions to connected ad networks while Overview revenue remains 0.",
      basis: "https://attrikit.io/en/docs/apple-signals#server-notifications and https://attrikit.io/en/docs/integrations/revenuecat",
    },
    {
      id: "event-properties",
      rule: "Keep property keys free of email, e-mail, phone, mobile, address and name (so no product_name or plan_name), keep property keys of 1 to 64 bytes and string values at 1024 bytes or fewer (UTF-8), and keep the transaction id out of the properties. Check each product_id: one whose digits form a run of 8 or more, counted across spaces, dots, dashes and parentheses (com.app.sub.2024.11.01), refuses every purchase event that carries it.",
      why: "The SDK refuses the WHOLE event, not the property, when a key is empty, longer than 64 bytes or contains one of those words, when a string value is longer than 1024 bytes, or when a string value looks like an email or holds a phone-like run: digits joined by spaces, dots, dashes or parentheses that hold 8 or more digits in total. A transaction id is such a run, and so is a dated product id. Nothing is sent, and the SDK logs the refusal with every property key of the event, not only the one refused, and no value.",
      basis: "attrikit-ios Sources: Storage.swift validateProperties, CoreRuntime.swift track() (the log naming the keys); attrikit-ios README (Custom events)",
    },
    {
      id: "storekit-consumables",
      rule: "Report a consumable from the verified Transaction that Product.purchase() returns, and from the app's Transaction.updates listener, which delivers the ones that complete later (an Ask to Buy approval, a purchase interrupted or finished on another launch). Both go through the ledger of rule storekit-ledger, and the app calls transaction.finish() only after the report.",
      why: "A finished consumable is absent from Transaction.all unless the app sets SKIncludeConsumableInAppPurchaseHistory (iOS 18 and later), so a catch-up scan never sees it. A purchase that returns .pending reaches the app only through Transaction.updates, and a consumable finished there before it is reported is lost the same way.",
      basis: "StoreKit (Apple documentation), not checked by AttriKit",
    },
    {
      id: "storekit-filters",
      rule: "Report only a transaction with ownershipType == .purchased and revocationDate == nil, and with environment == .production. Never relax these filters to test: check delivery with paywall_viewed instead.",
      why: "Sandbox, TestFlight and App Review purchases are not revenue, a revoked transaction (refunded or revoked by Apple) keeps its ownership and environment and was not a sale, and a family member's access to a purchase the organizer made is a second sale of the same purchase. AttriKit's server already holds the events of an install whose AppTransaction (sent by the SDK with the first open) says Sandbox or TestFlight, and sends them only to a Meta connection holding a test event code (Event deliveries shows test_traffic_without_test_code elsewhere); the RevenueCat path does the same for a Sandbox or Test Store purchase and drops family-shared ones. The SDK filters neither by itself, and that install flag needs the AppTransaction, which can be missing, so the app's own filter keeps a sandbox purchase out of live data. A build with the filter relaxed would send its Sandbox and Xcode purchases to every connected destination whenever that install flag is missing, and nothing would remind the app to restore it before release.",
      basis: "StoreKit (Apple documentation); AttriKit's server holds a Sandbox or TestFlight install's events back from every destination but a test-coded Meta one, and drops RevenueCat Sandbox, Test Store and family-shared purchases (https://attrikit.io/en/docs/integrations/meta, Enable and confirm delivery); attrikit-ios Sources/AttriKitCore/PlatformEvidence.swift (the AppTransaction it sends), and no environment or ownership filter in the SDK",
    },
    {
      id: "storekit-ledger",
      rule: "Call PurchaseReporter.recordFirstRun() at launch, which stores the first-run time once (the reporter also stores it on first use, so a missed call drops nothing but older purchases). Keep an on-device ledger in persistent storage (UserDefaults, deleted with the app like the first-run time it sits beside) and report through one actor whose report method checks the ledger, calls AttriKit.track and records the key with no await in between, as the report_a_purchase snippet does. Its keys: the transaction id for purchase, and the event name with the subscription's originalID for trial_started and subscription_started, so each of those is sent at most once per subscription. Report a transaction only if its purchaseDate is after the first run, allowing a few minutes of clock grace; never replay old transactions. Report trial_started or subscription_started only when the subscription's originalPurchaseDate is also after the first run, or, for the conversion, when this ledger recorded its trial_started. Call it from the app's own Transaction.updates listener, running from launch for the life of the app (add one if the app has none), and after a Product.purchase() success, for every verified transaction, once the app has delivered the entitlement or credited the consumable and before the app's own transaction.finish(): a trial's conversion and each renewal arrive in that listener, never from Product.purchase(). The reporter never finishes a transaction itself.",
      why: "track() gives every call a fresh random event_id and stamps occurred_at with the time of the call, so the server cannot recognise a transaction reported twice and a replayed old transaction is dated today. A renewal carries a new transaction id, the same originalID and a purchaseDate after the first run, so a ledger keyed by transaction id alone sends subscription_started again every period. An existing subscriber on a reinstall, a second device or after an app update brings the SDK starts with an empty ledger, and its next renewal would read as a new subscription; its originalPurchaseDate is older than the first run, which is what keeps it out. A ledger held only in memory forgets every key at the next launch, and a check and a record separated by an await let the purchase result and Transaction.updates both report one transaction. A ledger that records a transaction before it is reported loses it when the report fails, and a reporter that finished transactions would end an Ask to Buy or interrupted purchase before the app delivered it. purchaseDate and originalPurchaseDate are Apple's clock and the first-run time is the device clock, hence the grace.",
      basis: "attrikit-ios Sources/AttriKitCore/CoreRuntime.swift track() and enqueue() (a new event id and the time of the call); StoreKit (Apple documentation)",
    },
    {
      id: "paywall-viewed",
      rule: "Track paywall_viewed each time a paywall appears, with paywall_id and placement properties (not paywall_name). With Superwall, forward SuperwallEvent paywall_open through AttriKitSuperwall.handle instead. Optionally also track paywall_plan_selected on a plan tap and checkout_started on the subscribe button.",
      why: "On a web connection (the default), paywall_viewed reaches Meta and TikTok as ViewContent and paywall_plan_selected as InitiateCheckout, the upper-funnel signal an ad set can optimise on before any purchase. checkout_started reaches them as a custom event under its own name. An app connection (Meta actionSource app, TikTok eventSource app) sends every event under its own name: paywall_viewed, paywall_plan_selected.",
      basis: "AttriKit's server names paywall_viewed ViewContent and paywall_plan_selected InitiateCheckout on a web connection (https://attrikit.io/en/docs/integrations/meta, Pick the ad set's conversion event); attrikit-ios Sources/AttriKitSuperwall/AttriKitSuperwall.swift",
    },
    {
      id: "identity",
      rule: "Call AttriKit.setUserID with the app's own opaque user id as soon as it has one: with RevenueCat, AttriKit.setUserID(Purchases.shared.appUserID) (never overwrite it with a separate UUID); with Apple App Store Server Notifications v2 without RevenueCat, pass either AttriKit.installID() or your app's stable user UUID as appAccountToken on product.purchase() and, when using your own UUID, call AttriKit.setUserID with that UUID at launch (setUserID enqueues asynchronously, so calling it at launch gives the join time to reach the server before any purchase). Call AttriKit.setFunnelIdentity(email:phone:) each time the app learns the user's email or phone (sign-up, log-in, checkout), after start as well. When someone signs in, call setUserID first and setFunnelIdentity after it; when they sign out, call AttriKit.resetUser(). Give each person one stable id, and never pass an id of your own for a guest.",
      why: "The user id is the join key: a RevenueCat webhook whose app_user_id equals it, or an Apple Server Notification v2 whose appAccountToken equals it, is joined to the install, and send_server_event and lookup_customer_attribution find the install by it (404 customer_user_not_found without it). If a purchase finishes before setUserID runs, Apple's immediate notification waits as unmatched store revenue until the app identifies. An id holding @ is refused, so never pass an email. The SDK hashes the email and phone and sends the hashes to the server, a later identify after start; Meta and TikTok match on them. The values belong to the user id they were set with, and another user's id drops them. Once two different ids have been set on one phone, AttriKit sends none of these values for that phone, because it cannot tell whose they are; RevenueCat's anonymous ids do not count. Setting a funnel identity adds the Email Address and Phone Number rows to the app's App Privacy answers.",
      basis: "attrikit-ios README (Custom events, user identity and attribution results; first-party funnel identity; What your app must declare); attrikit-ios Sources/AttriKitCore/AttriKit.swift setUserID and setFunnelIdentity; send_server_event and lookup_customer_attribution of this server",
    },
    {
      id: "destination-owners",
      rule: MIGRATION_GUIDANCE + " Call list_integrations first. By default one integration covers every app of the workspace (unless scoped with app_ids), so never recreate an already-connected network or modify an existing live integration's credential. Never rotate an existing live integration's credential. Stop and tell the user when an existing integration's owners conflict with this app in either direction (trial, subscription, purchase and refund on revenuecat while this app reports purchases through the SDK, or on attrkit while it leaves them to RevenueCat); note that changing an unscoped integration's owners affects other workspace apps too (or scope new integrations with app_ids). Ask before enabling an existing draft or disabled integration. Create each new destination with create_integration (see create_integration_owners) giving all eight event families to attrkit, except trial, subscription, purchase and refund which go to revenuecat whenever the app uses RevenueCat, or on iOS sends App Store Server Notifications v2 that already reach AttriKit (see apple-server-notifications) (check list_apps + get_revenuecat on other workspace apps first and use get_apple_notifications for each iOS app to check receiving_production; scope with app_ids or ask if another app reports purchases the other way: through the SDK when they go to revenuecat, through RevenueCat when they go to attrkit). Leave delivery_scope at its default, all, never attributed, and pass enable: true, which needs all eight families. In Observe only, expect no outbound sends. For a live destination, to check delivery, open a paywall (paywall_viewed) and read list_event_deliveries; add a testEventCode only to a Meta integration this setup created (never relax purchase filters to test): sent confirms delivery, while on a network without testEventCode (including an existing live Meta integration), suppressed with test_click_without_test_code (test URL install) or test_traffic_without_test_code (iOS Sandbox/TestFlight) confirms the wiring works. Before finishing (whether sent appeared or not), remove testEventCode from any Meta integration created in this setup via update_integration action rotate, re-sending the full credential without testEventCode (rotate replaces the entire credential and never returns it).",
      why: "The family owner picks whose copy of an event is forwarded and drops the other, so an owner that never sends the event delivers nothing; RevenueCat-owned families drop the SDK copy, which also means the StoreKit rules above do not apply to them. delivery_scope all sends the events of every install with measurement consent, organic ones included, while attributed suppresses every install AttriKit cannot tie to that network, so those conversions never reach it.",
      basis: "create_integration and update_integration descriptions of this server",
    },
    {
      id: "mixed-platform-destination-owners",
      rule: "Never share one ad-network integration across apps that use different purchase senders (for example, an iOS app sending Apple App Store Server Notifications v2 and an Android app reporting direct Play Billing SDK events). Create separate integrations scoped with disjoint app_ids on the same ad account: give the iOS connection revenuecat ownership for trial, subscription, purchase and refund once production Apple notifications are confirmed, and keep the direct Play Billing Android connection on attrkit for all eight families until it uses RevenueCat.",
      why: "Ownership is per destination connection, not per app. On a shared iOS + Android connection, setting trial, subscription, purchase and refund to revenuecat silently suppresses every Android SDK purchase, while leaving them on attrkit silently suppresses iOS background renewals, trial conversions and refunds reported by Apple Server Notifications v2.",
      basis: "create_integration app_ids scoping and Event senders ownership rules (https://attrikit.io/en/docs/apple-signals#server-notifications)",
    },
    {
      id: "google-eu-consent",
      rule: "With a Google destination and users in the EEA, the UK or Switzerland: an app whose consent management platform writes IAB TCF consent needs no code, since AttriKit reads it (leave setTCFDataCollectionEnabled at its default). An app that collects Google's consents without a TCF platform passes the user's answers with AttriKit.setGoogleConsent(eea:adUserData:adPersonalization:) as soon as it has them.",
      why: "Google requires, for every user in those regions, whether EU rules apply and the user's ad_user_data and ad_personalization consents, and AttriKit sends Google the answers it has with each event. Where EU rules apply (by default a user in the EEA, the UK or Switzerland, or whose country is unknown) and ad_user_data was not granted, Google receives no IP address. The answers set with setGoogleConsent win over TCF and are kept across launches until clearGoogleConsent(); they go only to Google, and AttriKit's own setConsent is separate.",
      basis: "attrikit-ios README (EU consent for Google; What your app must declare, Google); attrikit-ios Sources/AttriKitCore/AttriKit.swift setGoogleConsent and clearGoogleConsent",
    },
    {
      id: "meta-objective-and-event",
      rule: "Give the user exact campaign link placement when returning tracking_url from create_campaign_link (with network_campaign_id so spend matches; otherwise attach it later with update_link_status): for Meta, put tracking_url whole (https://attrikit.io/c/<slug>?campaign_id={{campaign.id}}&adset_id={{adset.id}}&ad_id={{ad.id}}&placement={{placement}}&source={{site_source_name}}, on your link host) in the ad's Website URL (link_data.link or video_data.call_to_action.value.link in the Marketing API): it already carries those Meta macros, so Meta fills click-level IDs on redirect, and url_tags must not repeat them (leave url_tags empty, or use it only for parameters of your own). Never hardcode static IDs and never point a Meta ad directly at apps.apple.com or play.google.com (which strips attribution). Run on the Sales objective (never Traffic) and keep the ad set's pixel_id and custom_event_type aligned with the Web dataset and event AttriKit forwards: optimise the Sales ad set on ViewContent (paywall_viewed), StartTrial (trial_started), Subscribe (subscription_started) or Purchase (purchase), never Lead (first_open) unless running a Leads campaign. Do not launch a cold Sales campaign optimizing on Purchase (or Subscribe) when the pixel has zero prior purchase conversions: start on a higher-funnel event that fires right away (ViewContent on Sales, Lead on a Leads campaign, or StartTrial once trials flow) before switching to Purchase or Subscribe. For Google, put tracking_url in the tracking template and keep the store URL as the final URL (and remind the user to read the network note in AttriKit -> Links for click-tracker certification); for TikTok, use tracking_url as the ad's destination. These standard names hold for web connections (Meta actionSource website, TikTok eventSource web: the defaults; an app connection on Meta actionSource app or TikTok eventSource app sends each event under its canonical name); leave the defaults for this setup.",
      why: "On actionSource website AttriKit sends Meta first_open as Lead, paywall_viewed as ViewContent, trial_started as StartTrial, subscription_started as Subscribe and purchase as Purchase. A connection set to actionSource app sends app events under each event's own name (first_open, paywall_viewed), and app events never count toward a Website conversion location. Pointing a Meta ad directly to apps.apple.com bypasses AttriKit's redirect and strips click attribution; static query values break ad-set and creative matching against spend rows. Cold Sales campaigns optimizing on Purchase with zero prior events starve Meta's delivery optimization until enough conversions accumulate (around 50 per week per ad set). Measured on 2026-11-30 (Graph API v23.0): POST /adsets in an OUTCOME_SALES campaign with optimization_goal OFFSITE_CONVERSIONS, destination_type WEBSITE and promoted_object custom_event_type LEAD was refused with error code 100, subcode 2446814 ('Conversion event unavailable: This conversion event isn't available with the objective you selected'); the same ad set with CONTENT_VIEW was accepted, and an OUTCOME_LEADS campaign accepted LEAD. Meta can change this rule, so a refusal in Ads Manager outranks this text.",
      basis: "Meta Graph API measurement of 2026-11-30 (v23.0, subcode 2446814); Meta Marketing API adcreative link_data/video_data and url_tags; AttriKit's Meta guide (https://attrikit.io/en/docs/integrations/meta: Sales, not Traffic; the conversion event table); website events by default, app events under the event's own name",
    },
    {
      id: "meta-spend-and-api-ops",
      rule: "Verify the Meta ad account's billing currency (account_currency, for example CHF, EUR, GBP or JPY) and FX conversion rather than assuming USD. When managing multiple Meta campaigns, ad sets or ads programmatically, Meta's Graph Batch API (POST / with batch=[...]) cuts HTTP round trips but not rate-limit budget; on error code 17, subcode 2446079 back off using the X-Business-Use-Case-Usage header (estimated_time_to_regain_access) instead of retrying at once.",
      why: "Meta Insights returns spend in the ad account's raw local account_currency, not necessarily USD. AttriKit requests account_currency on every Meta spend pull and converts spend and revenue via daily FX rates when a workspace reporting currency is set (or when spend and revenue currencies differ); manual spend imports and external scripts still need the real account_currency so ROAS and MER are accurate. Sequential Marketing API reads or mutations across many campaigns, ad sets or ads trip Meta ad-account call-rate limits (error code 17, subcode 2446079). Meta counts each call inside a Graph Batch API request separately toward call and resource limits, so batching alone does not avoid the limit; waiting until the usage header says access is regained does.",
      basis: "AttriKit's Meta spend pull (requests account_currency from Meta Insights) and daily FX reporting; Meta Marketing API rate limits (error code 17, subcode 2446079) and Graph Batch API",
    },
    {
      id: "apple-server-notifications",
      rule: "For iOS apps selling through StoreKit without RevenueCat, connect Apple App Store Server Notifications v2 to https://attrikit.io/v1/webhooks/apple-notifications in App Store Connect for both Production and Sandbox (or relay Apple-signed v2 payloads from your backend with durable retries), and pass AttriKit.installID() (or a stable app UUID passed to AttriKit.setUserID at launch, since setUserID enqueues asynchronously) as appAccountToken on product.purchase(). Verify receiving_production with get_apple_notifications. Once Apple's notifications reach AttriKit, assign trial, subscription, purchase and refund to revenuecat on each iOS-scoped ad destination (as destination-owners and mixed-platform-destination-owners say) so those server-side revenue events forward once; until then keep them on attrkit, since revenuecat owners drop the SDK's purchase events.",
      why: "Users who subscribed before the AttriKit SDK shipped, or who renew silently in the background without reopening the app, never emit client-side SDK purchase events. App Store Server Notifications v2 lets Apple report purchases, trial conversions, renewals and refunds directly to AttriKit (verified against Apple's root certificates by signed bundle ID, with no secret to enter). Pre-SDK and unjoined store revenue appears accurately on Overview as unmatched store revenue without distorting campaign ROAS, and App Store notifications share the revenuecat sender slot so ad networks receive each conversion once.",
      basis: "https://attrikit.io/en/docs/apple-signals#server-notifications and attrikit-ios README (App Store Server Notifications v2)",
    },
    {
      id: "silence-test-launches",
      rule: "Do not call AttriKit.start, AttriKit.track or AttriKitTracking.requestConsent() when the app is launched by a UI test, CI lane or for screenshot capture. Keep Debug/Simulator builds calling start with this app's key (do not silence them or point them at another app's key): setup verifies the wiring with those builds through list_recent_events on this app, so keep that test traffic small rather than moving it. Use a launch argument of your own for UI tests, for example -UITesting, and check it before start. Before App Store upload, verify the embedded publishable key and AttriKitEndpoint (https://attrikit.io) in the signed Release archive, then check list_recent_events for platform_verified on live App Store installs.",
      why: "The SDK does not silence itself under XCTest, Simulator or a screenshot run (it checks for XCTest only to skip a debug assertion) and sends whatever the app tells it to. Xcode Debug and Simulator builds usually carry no verified Apple AppTransaction, so their installs and events count as live and reach connected destinations like any other (whereas TestFlight builds carry a Sandbox AppTransaction and are flagged as test traffic): that is why the rule keeps them on this app's key for setup verification but keeps their volume small, and silences UI tests, CI lanes and screenshot runs outright. Nothing is sent before start, and events tracked before it only buffer in memory (at most 100), so skipping start is enough; gating track too stops a later start from flushing them. requestConsent() shows the system ATT prompt, which covers the screen a test or a screenshot expects. Inspecting the signed Release archive confirms the production key and endpoint before submission, and platform_verified confirms live App Store installs pass Apple receipt verification.",
      basis: "no UI-test or screenshot detection in the attrikit-ios sources, and XCTest read only in Sources/AttriKitCore/CoreRuntime.swift liveEndpoint() to skip an assertionFailure; CoreRuntime.swift track() (buffer before start); https://attrikit.io/en/docs/quickstart#verify-event",
    },
  ],
  events: [
    {
      event: "trial_started",
      send_when: "The first transaction of a subscription that carries a free offer of any type: introductory, offer code or promotional (transaction.offer?.paymentMode == .freeTrial, iOS 17.2 or later; before 17.2, transaction.offerPaymentModeStringRepresentation == \"FREE_TRIAL\", which the iOS SDK's StoreKit interface marks introduced in iOS 15 and back-deployed, so it needs no check on iOS 16). Once per originalID.",
      web_connection_name: "StartTrial",
      app_connection_name: "trial_started",
      properties: "value (0 for a free-trial transaction), currency, currency_code, product_id",
    },
    {
      event: "subscription_started",
      send_when: "The first paid transaction of a subscription: the first one, or the first paid one after a free trial you reported (the conversion). Once per originalID: never on a renewal.",
      web_connection_name: "Subscribe",
      app_connection_name: "subscription_started",
      properties: "value, currency, currency_code, product_id",
    },
    {
      event: "purchase",
      send_when: "A non-consumable, consumable or non-renewing subscription purchase.",
      web_connection_name: "Purchase (needs a valid value and currency, otherwise a custom event named purchase)",
      app_connection_name: "purchase",
      properties: "value, currency, currency_code, product_id",
    },
    {
      event: "paywall_viewed",
      send_when: "A paywall appears.",
      web_connection_name: "ViewContent",
      app_connection_name: "paywall_viewed",
      properties: "paywall_id, placement",
    },
  ],
  swift: { start_with_consent: START_WITH_CONSENT, report_a_purchase: REPORT_A_PURCHASE },
  create_integration_owners: {
    sdk_owns_everything: OWNERS_ALL_SDK,
    revenuecat_reports_subscriptions: OWNERS_REVENUECAT,
  },
  post_setup_checks: [
    "Launch consent uses ATTrackingManager.trackingAuthorizationStatus == .authorized (not advertisingIdentifier) after touching AttriKitTracking.vendorIdentifier, and preserves any in-app opt-out under .revoked.",
    "For StoreKit-direct apps (without RevenueCat): every reported purchase, subscription_started and trial_started carries product_id, value, currency and currency_code; consumables are reported from both Product.purchase() and Transaction.updates through the persisted ledger before transaction.finish().",
    "For RevenueCat apps: RevenueCat webhook is configured via configure_revenuecat, AttriKit.setUserID(Purchases.shared.appUserID) runs (never overwritten by another UUID), and StoreKit purchase reporting is omitted.",
    "For Apple-only StoreKit 2 apps (without RevenueCat): Apple App Store Server Notifications v2 are verified with get_apple_notifications, and product.purchase() passes either AttriKit.installID() or an app UUID sent to AttriKit.setUserID at launch as appAccountToken (remember setUserID enqueues asynchronously).",
    "Destination event owners match every app in each connection's app_ids scope (split iOS server-verified apps from Android direct Play Billing apps into separate connections).",
    "list_event_deliveries confirms delivery (or expected test suppression), any setup testEventCode is removed via update_integration rotate, and App Store Connect App Privacy answers are published to match PrivacyInfo.xcprivacy.",
  ],
  not_covered: [
    "Renewals and refunds: the client-side SDK steps above send neither subscription_renewed nor refund. Each event family has one sender, so with subscription and refund owned by attrkit a copy from RevenueCat or your server is dropped; an app that wants renewals, refunds and pre-SDK cohorts measured connects RevenueCat or Apple App Store Server Notifications v2 (https://attrikit.io/v1/webhooks/apple-notifications, see rule apple-server-notifications) and, once those events reach AttriKit, assigns trial, subscription, purchase and refund to revenuecat.",
  ],
};

const ANDROID_START_SDK = `import android.app.Application
import dev.attrkit.android.AttriKit
import dev.attrkit.core.ConsentState

class App : Application() {
    override fun onCreate() {
        super.onCreate()
        // Optional calls held until start: setUserID, setFunnelIdentity, resetUser, setGoogleConsent, setTcfDataCollectionEnabled.
        // Call AttriKit.start once before any track or setConsent call (those are dropped before start).
        // Carry the user's saved measurement refusal through startup: start() overwrites stored consent and begins measurement.
        // REVOKED: withdrew previously granted measurement (rotates epoch); DENIED: declined at the first prompt.
        val consent = when {
            userRevokedMeasurement -> ConsentState.REVOKED
            userDeclinedMeasurement -> ConsentState.DENIED
            userAllowsAdvertisingId -> ConsentState.TRACKING_GRANTED
            else -> ConsentState.MEASUREMENT_GRANTED
        }
        AttriKit.start(this, "pk_...", consent)
        // Direct Google Play Billing without RevenueCat only: initialize the reinstall cutoff once at launch.
        // PlayPurchaseReporter.recordFirstRun(this)
    }
}`;

const ANDROID_REPORT_PLAY_PURCHASE = `import android.content.Context
import com.android.billingclient.api.Purchase
import dev.attrkit.android.AttriKit
import java.security.MessageDigest

// Capture priceMajor and currency from ProductDetails when launching the Play Billing flow
// (a Play Purchase object omits price, currency and offer phase).
// Call PlayPurchaseReporter.recordFirstRun(this) once in Application.onCreate (for direct Play Billing apps;
// omit this whole object when RevenueCat reports purchases) and exclude attrikit.play-purchase-ledger.xml
// from Android backup/device transfer rules alongside dev.attrkit.sdk.xml.
// Report only completed Play Billing purchases (PURCHASED) made after first run (prevents reinstall replays),
// once per hashed purchaseToken, persisted in SharedPreferences AFTER AttriKit.track runs.
// Skip subscription_started for plan changes (BillingFlowParams.SubscriptionUpdateParams) and backend renewals.
// A free-trial start is trial_started with value 0, NEVER subscription_started (connect RevenueCat for
// verified Overview revenue, trial-to-paid conversions, renewals and refunds).
object PlayPurchaseReporter {
    private const val PREFS = "attrikit.play-purchase-ledger"
    private const val FIRST_RUN_KEY = "first_run_ms"
    private const val GRACE_MS = 300_000L

    fun recordFirstRun(context: Context, nowMs: Long = System.currentTimeMillis()) {
        val prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        if (!prefs.contains(FIRST_RUN_KEY)) prefs.edit().putLong(FIRST_RUN_KEY, nowMs).apply()
    }

    private fun tokenDigest(token: String): String = MessageDigest.getInstance("SHA-256")
        .digest(token.toByteArray()).joinToString("") { "%02x".format(it) }

    @Synchronized
    fun report(
        context: Context,
        purchase: Purchase,
        isFreeTrial: Boolean,
        isPlanChange: Boolean,
        isRenewal: Boolean,
        isSubscription: Boolean,
        priceMajor: Double?,
        currency: String,
    ) {
        if (purchase.purchaseState != Purchase.PurchaseState.PURCHASED) return
        recordFirstRun(context)
        val prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        val firstRunMs = prefs.getLong(FIRST_RUN_KEY, System.currentTimeMillis())
        if (purchase.purchaseTime < firstRunMs - GRACE_MS) return
        val key = "sent:" + tokenDigest(purchase.purchaseToken)
        // Migrate legacy raw-token entries written by earlier app versions before checking or tracking.
        val legacyRawKey = purchase.purchaseToken
        val legacyPrefixedKey = "sent:" + purchase.purchaseToken
        if (prefs.getBoolean(key, false) || prefs.getBoolean(legacyRawKey, false) || prefs.getBoolean(legacyPrefixedKey, false)) {
            if (!prefs.getBoolean(key, false)) {
                prefs.edit().putBoolean(key, true).remove(legacyRawKey).remove(legacyPrefixedKey).apply()
            }
            return
        }
        if (isSubscription && (isPlanChange || isRenewal)) {
            prefs.edit().putBoolean(key, true).apply()
            return
        }
        val productId = purchase.products.firstOrNull() ?: return
        val eventName = when {
            isSubscription && isFreeTrial -> "trial_started"
            isSubscription -> "subscription_started"
            else -> "purchase"
        }
        val value = if (isSubscription && isFreeTrial) 0.0 else priceMajor
        val code = currency.trim().uppercase()
        AttriKit.track(
            eventName,
            buildMap {
                put("product_id", productId)
                if (value != null && value >= 0.0 && code.isNotEmpty()) {
                    put("value", value)
                    put("currency", code)
                    put("currency_code", code)
                }
            },
        )
        prefs.edit().putBoolean(key, true).apply()
    }
}`;

export const ANDROID_SDK_INTEGRATION_GUIDE: AndroidSdkIntegrationGuide = {
  platform: "android",
  purpose: "Wire the AttriKit Android SDK (1.6.0) so AttriKit has the most signal to send to Meta, TikTok and Google.",
  requires: "minSdk 21 or later. Core library desugaring (isCoreLibraryDesugaringEnabled = true + com.android.tools:desugar_jdk_libs:2.1.5) is required when minSdk < 26; skip it when minSdk >= 26.",
  checked_against: "AttriKit Android SDK 1.6.0 (https://github.com/KamyarTaher/attrikit-android) and AttriKit server adapters, 2026-12-22.",
  docs: [
    "https://attrikit.io/en/docs/sdk-android",
    "https://github.com/KamyarTaher/attrikit-android",
    "https://attrikit.io/en/docs/integrations/meta",
  ],
  rules: [
    {
      id: "android-sdk-install",
      rule: 'Add maven { url = uri("https://jitpack.io") } to repositories in settings.gradle.kts and implementation("com.github.KamyarTaher:attrikit-android:1.6.0") to the app module. If minSdk < 26, enable core library desugaring (isCoreLibraryDesugaringEnabled = true and coreLibraryDesugaring("com.android.tools:desugar_jdk_libs:2.1.5")). The Android SDK has https://attrikit.io built in and needs no endpoint config. Exclude sharedpref dev.attrkit.sdk.xml (and attrikit.play-purchase-ledger.xml when using PlayPurchaseReporter with direct Play Billing) in backup_rules.xml and data_extraction_rules.xml so restored backups do not reuse an installation id or restore a stale reinstall cutoff without its deduplication keys.',
      why: "The library is distributed on JitPack and uses java.time (API 26+), so minSdk < 26 fails at runtime without desugaring. Excluding dev.attrkit.sdk.xml prevents a restored backup on a new device from reusing an older install id, and excluding attrikit.play-purchase-ledger.xml stops a pre-purchase backup from restoring an old first_run_ms without the purchase token digest.",
      basis: "attrikit-android README (Install) and https://attrikit.io/en/docs/sdk-android#install",
    },
    {
      id: "android-start",
      rule: "Call AttriKit.start(this, \"<publishable key>\", consent) once in Application.onCreate, before any track or setConsent call. For a user who refused AttriKit measurement in your app, pass the refusal on every launch: ConsentState.DENIED if they declined at your first prompt, ConsentState.REVOKED if they withdrew measurement they had granted earlier (REVOKED also rotates the install epoch). Otherwise pass ConsentState.TRACKING_GRANTED if your app's own consent allows the advertising id, and ConsentState.MEASUREMENT_GRANTED if it does not. track and setConsent before start are dropped; setUserID, setFunnelIdentity, resetUser, setGoogleConsent and setTcfDataCollectionEnabled may be called before start.",
      why: "First open runs at start, and start overwrites the SDK's stored consent and calls beginMeasurement(): passing MEASUREMENT_GRANTED for a user who previously refused measurement restarts measurement on the next launch. track and setConsent before start are dropped without buffering.",
      basis: "attrikit-android README (Start; Consent) and https://attrikit.io/en/docs/sdk-android#start",
    },
    {
      id: "android-paywall-viewed",
      rule: "Track paywall_viewed each time a paywall appears, with paywall_id and placement properties (never paywall_name).",
      why: "On a web connection (the default), paywall_viewed reaches Meta and TikTok as ViewContent for upper-funnel optimisation.",
      basis: "https://attrikit.io/en/docs/sdk-android#track",
    },
    {
      id: "android-purchases",
      rule: "If the app uses RevenueCat (connected already, during setup, or later), leave purchases to RevenueCat and call AttriKit.setUserID(Purchases.sharedInstance.appUserID) (and re-call after logIn/logOut). Otherwise report trial_started, subscription_started (once per subscription, never on renewal or backend replacement order) and purchase from Google Play Billing with value in major units, currency, currency_code and product_id captured from ProductDetails at purchase launch: report only purchaseState == PURCHASED after first run, once per hashed purchaseToken (persisted after AttriKit.track); never report subscription_started for a plan change launched with SubscriptionUpdateParams or a renewal; report a free-trial start as trial_started with value 0, never subscription_started. Make Play license-tester or test-card purchases only from a test URL install (AttriKit -> Links -> Copy test URL), because Play Billing gives the app no test flag; if a backend verifies the Play purchase and detects a test purchase, skip live SDK reporting. Note that direct Play Billing SDK events feed Live events and ad networks only and do not populate Overview revenue or ROAS (see sdk-purchase-not-revenue).",
      why: "Play Billing omits price and currency from the Purchase object, does not report trial-to-paid conversions client-side, issues a new purchaseToken on plan changes, and exposes no sandbox flag to distinguish license-tester purchases from real revenue. Direct Android SDK events also do not write to AttriKit's financial revenue ledger.",
      basis: "Google Play Billing API and https://attrikit.io/en/docs/sdk-android#track",
    },
    IOS_SDK_INTEGRATION_GUIDE.rules.find((r) => r.id === "sdk-purchase-not-revenue")!,
    {
      id: "android-identity-and-properties",
      rule: "Call AttriKit.setUserID with an opaque user id (no @, <= 256 bytes) and AttriKit.setFunnelIdentity(email = ..., phone = ..., firstName = ..., lastName = ..., dateOfBirth = ..., gender = ..., defaultCountryCode = ...) when the app collects first-party user info. When someone signs in, call setUserID first and setFunnelIdentity after it; when they sign out, call AttriKit.resetUser(). Give each person one stable id, and never pass an id of your own for a guest. Keep event property keys free of email, e-mail, phone, mobile, address and name, and keep keys <= 64 bytes and string values <= 1024 bytes.",
      why: "The values given to setFunnelIdentity belong to the user id they were set with, and once two different ids have been set on one phone AttriKit sends none of them for that phone; RevenueCat's anonymous ids do not count. The SDK drops the entire event when a property key contains banned PII substrings or a value looks like an email/phone.",
      basis: "attrikit-android README (Track events; Link your user id)",
    },
    {
      id: "android-google-eu-consent",
      rule: "For EEA/UK/Switzerland users with a Google destination, AttriKit reads IABTCF_ keys from default SharedPreferences automatically; without a TCF CMP, pass user answers via AttriKit.setGoogleConsent(eea = ..., adUserData = ..., adPersonalization = ...).",
      why: "Google requires EU ad_user_data and ad_personalization consent signals with each conversion.",
      basis: "attrikit-android README (Google EU consent)",
    },
    IOS_SDK_INTEGRATION_GUIDE.rules.find((r) => r.id === "destination-owners")!,
    IOS_SDK_INTEGRATION_GUIDE.rules.find((r) => r.id === "mixed-platform-destination-owners")!,
    IOS_SDK_INTEGRATION_GUIDE.rules.find((r) => r.id === "meta-objective-and-event")!,
    IOS_SDK_INTEGRATION_GUIDE.rules.find((r) => r.id === "meta-spend-and-api-ops")!,
  ],
  events: [
    {
      event: "trial_started",
      send_when: "A Play Billing purchase starting a free trial (value 0; never subscription_started).",
      web_connection_name: "StartTrial",
      app_connection_name: "trial_started",
      properties: "value (0), currency, currency_code, product_id",
    },
    {
      event: "subscription_started",
      send_when: "First paid subscription purchase (purchaseState == PURCHASED, once per purchaseToken, never on renewal or SubscriptionUpdateParams plan change).",
      web_connection_name: "Subscribe",
      app_connection_name: "subscription_started",
      properties: "value, currency, currency_code, product_id",
    },
    {
      event: "purchase",
      send_when: "One-time in-app product purchase (purchaseState == PURCHASED, once per purchaseToken).",
      web_connection_name: "Purchase (needs valid value and currency)",
      app_connection_name: "purchase",
      properties: "value, currency, currency_code, product_id",
    },
    {
      event: "paywall_viewed",
      send_when: "A paywall appears.",
      web_connection_name: "ViewContent",
      app_connection_name: "paywall_viewed",
      properties: "paywall_id, placement",
    },
  ],
  kotlin: { start_sdk: ANDROID_START_SDK, report_play_purchase: ANDROID_REPORT_PLAY_PURCHASE },
  create_integration_owners: {
    sdk_owns_everything: OWNERS_ALL_SDK,
    revenuecat_reports_subscriptions: OWNERS_REVENUECAT,
  },
  post_setup_checks: [
    "Application.onCreate starts AttriKit with the user's persisted consent state (preserving DENIED/REVOKED across launches) and backup/data-extraction rules exclude dev.attrkit.sdk.xml.",
    "Every reported Play Billing purchase, subscription_started and trial_started carries product_id, value, currency and currency_code captured from ProductDetails, skips plan changes/renewals/reinstalls, and deduplicates by hashed purchaseToken.",
    "Revenue expectation is explicit: connect RevenueCat for Android financial ledger revenue (Overview revenue/ROAS, renewals, refunds and trial conversions); without RevenueCat, Android direct Play Billing reports ad-network conversions and Live events only.",
    "Destination event owners match every app in each connection's app_ids scope (never share a revenuecat-owned iOS connection with a direct Play Billing Android app).",
    "list_event_deliveries confirms delivery (or expected test suppression), any setup testEventCode is removed via update_integration rotate, and Google Play Data safety matches collected identifiers.",
  ],
  not_covered: [
    "Financial ledger revenue (Overview revenue/ROAS), renewals, refunds and trial-to-paid conversions on Play Billing: AttriKit currently has no native Google Play RTDN ledger ingestion, so connect RevenueCat and assign trial, subscription, purchase and refund to revenuecat (scoped to RevenueCat-connected app_ids).",
  ],
};

export function sdkIntegrationGuide(platform: SdkIntegrationPlatform = "ios"): SdkIntegrationGuide {
  switch (platform) {
    case "ios":
      return IOS_SDK_INTEGRATION_GUIDE;
    case "android":
      return ANDROID_SDK_INTEGRATION_GUIDE;
  }
}
