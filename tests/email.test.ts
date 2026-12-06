import { describe, expect, it } from "vitest";
import { calculateCampaignEstimate, calculateQuota, evaluateAutomationCondition, isValidEmail, parseCsvContacts, parseEmails, renderTemplate } from "@/lib/email";
import { zonedDateTimeToUtc } from "@/lib/date-time";

describe("email validation", () => {
  it("validates email strings and normalizes duplicates", () => {
    expect(isValidEmail("hello@example.com")).toBe(true);
    expect(isValidEmail("bad-email")).toBe(false);

    expect(parseEmails("one@example.com\nTWO@example.com\ninvalid")).toEqual({
      valid: ["one@example.com", "two@example.com"],
      invalid: ["invalid"],
    });
  });
});

describe("timezone scheduling", () => {
  it("converts a local wall-clock time in the selected timezone to UTC", () => {
    expect(zonedDateTimeToUtc("2026-01-15", "09:00", "America/New_York").toISOString())
      .toBe("2026-01-15T14:00:00.000Z");
  });
});

describe("CSV contact import", () => {
  it("maps CSV columns, handles quoted commas, and preserves pending import shape", () => {
    expect(parseCsvContacts("Email,First Name,Company\r\nalex@example.com,Alex,\"Northstar, Inc.\"\r\nbad"))
      .toEqual({
        valid: [{ email: "alex@example.com", first_name: "Alex", company: "Northstar, Inc." }],
        invalid: ["bad"],
      });
  });
});

describe("template rendering", () => {
  it("renders values for supported template variables", () => {
    const html = "<p>Hello {{first_name}} {{last_name}} from {{company}}</p>";

    expect(renderTemplate(html, { first_name: "Alex", last_name: "Nguyen", company: "Qordic" })).toContain("Alex Nguyen");
    expect(renderTemplate(html, { first_name: "Alex", last_name: "Nguyen", company: "Qordic" })).toContain("Qordic");
  });
});

describe("quota calculations", () => {
  it("returns the remaining quota and tracks reserved usage", () => {
    expect(calculateQuota(10, 2, 3, 1, 2)).toMatchObject({
      remaining: 2,
      used: 8,
    });
  });

  it("prevents oversubscription estimates", () => {
    expect(calculateCampaignEstimate(100, 50)).toMatchObject({
      oversubscribed: true,
      estimatedQuota: 50,
    });
  });
});

describe("automation conditions", () => {
  it("matches supported workflow conditions", () => {
    expect(evaluateAutomationCondition("opened", "opened")).toBe(true);
    expect(evaluateAutomationCondition("clicked", "opened")).toBe(false);
    expect(evaluateAutomationCondition("delivered", "delivered")).toBe(true);
  });
});
