import { z } from "zod";

/**
 * `provider_app_id` must be the RevenueCat PROJECT APP ID — the `app…` value from Project
 * settings → Apps, which RevenueCat also puts in `event.app_id` on every webhook. It is what we
 * resolve a workspace by.
 *
 * Nothing validated it, and the failure was silent in the worst way: paste the iOS platform SDK
 * key (`appl_…`) instead and the field is accepted, the dashboard shows "Configured" — that badge
 * only checks the field is non-empty — and then every webhook is rejected 401 invalid_signature,
 * because the lookup finds no app. The integrator sees a green dashboard and no revenue, with
 * nothing anywhere connecting the two. Reported indirectly by a customer wiring RevenueCat,
 * August 2026.
 *
 * A REJECT-LIST rather than a required `app` prefix, deliberately. We can enumerate the values we
 * KNOW are wrong — the per-platform public SDK keys and the secret keys, whose prefixes RevenueCat
 * documents — but we cannot enumerate every shape a valid project app id may take now or later.
 * Falsely rejecting a valid id breaks a working integration, which is worse than the miss we are
 * closing here; so this refuses what is provably a different credential and lets anything else past.
 */
const KNOWN_WRONG_CREDENTIAL_PREFIXES: ReadonlyArray<readonly [prefix: string, what: string]> = [
  ["appl_", "the iOS platform SDK key"],
  ["goog_", "the Android platform SDK key"],
  ["amzn_", "the Amazon platform SDK key"],
  ["mkpl_", "a platform SDK key"],
  ["strp_", "the Stripe platform SDK key"],
  ["rcb_", "a RevenueCat billing key"],
  ["sk_", "a RevenueCat SECRET API key — do not paste secret keys into this field"],
];

export function revenueCatProviderAppIdIssue(value: string): string | null {
  const trimmed = value.trim();
  for (const [prefix, what] of KNOWN_WRONG_CREDENTIAL_PREFIXES) {
    if (trimmed.toLowerCase().startsWith(prefix)) {
      return `That looks like ${what} (it starts with "${prefix}"), not the RevenueCat project App ID. ` +
        `Paste the app… identifier from RevenueCat → Project settings → Apps — the same value RevenueCat ` +
        `sends as event.app_id on its webhooks.`;
    }
  }
  return null;
}

/** The one definition every write path shares, so the three of them cannot drift apart. */
export const revenueCatProviderAppIdSchema = z
  .string()
  .trim()
  .min(1)
  .max(255)
  .superRefine((value, context) => {
    const issue = revenueCatProviderAppIdIssue(value);
    if (issue) context.addIssue({ code: "custom", message: issue });
  });
