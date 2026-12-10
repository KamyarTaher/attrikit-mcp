import { describe, expect, it } from "vitest";

import { revenueCatProviderAppIdIssue, revenueCatProviderAppIdSchema } from "./revenuecat-provider-app-id";

describe("revenuecat provider app id", () => {
  // The exact mistake this exists to catch. It was accepted, the dashboard reported
  // "Configured", and every webhook then failed 401 with nothing connecting the two.
  it("rejects the iOS platform SDK key and says what to paste instead", () => {
    const issue = revenueCatProviderAppIdIssue("appl_ABCdefGHIjklMNOpqr");
    expect(issue).not.toBeNull();
    expect(issue).toContain("iOS platform SDK key");
    expect(issue).toContain("Project settings");
    expect(revenueCatProviderAppIdSchema.safeParse("appl_ABCdefGHIjklMNOpqr").success).toBe(false);
  });

  it.each([
    ["goog_ABCdefGHI", "Android"],
    ["amzn_ABCdefGHI", "Amazon"],
    ["strp_ABCdefGHI", "Stripe"],
    ["sk_ABCdefGHIjkl", "secret"],
  ])("rejects %s", (value, label) => {
    expect(revenueCatProviderAppIdSchema.safeParse(value).success).toBe(false);
    // The explanation names the credential kind the prefix belongs to.
    expect(revenueCatProviderAppIdIssue(value)).toContain(label);
  });

  it("is case-insensitive about the prefix", () => {
    expect(revenueCatProviderAppIdSchema.safeParse("APPL_ABCdefGHI").success).toBe(false);
  });

  // The other direction, and the one that matters more: a false reject breaks a working
  // integration. Anything that is not provably a different credential must pass.
  it("accepts a real project app id and anything else not provably wrong", () => {
    for (const value of ["app1a2b3c4d", "appl", "application-tracker", "abc123", "  app1a2b3c4d  "]) {
      expect(revenueCatProviderAppIdSchema.safeParse(value).success).toBe(true);
    }
    expect(revenueCatProviderAppIdIssue("app1a2b3c4d")).toBeNull();
  });

  it("still enforces the length bounds", () => {
    expect(revenueCatProviderAppIdSchema.safeParse("").success).toBe(false);
    expect(revenueCatProviderAppIdSchema.safeParse("a".repeat(256)).success).toBe(false);
  });
});
