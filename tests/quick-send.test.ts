import { describe, expect, it } from "vitest";
import { getRecipientEligibility, hasDocumentedMarketingConsent } from "@/lib/delivery-policy";
import { quickSendRequestSchema } from "@/lib/quick-send-validation";

const validRequest = {
  recipients: ["one@example.com"],
  template_id: null,
  category: "Marketing",
  subject: "A useful update",
  body_html: "<p>Hello</p>",
  body_text: "",
  idempotency_key: "6c167f0d-3d67-4c12-8d74-8a8b34e52713",
};

describe("quick-send request validation", () => {
  it("accepts one through five unique email recipients", () => {
    expect(quickSendRequestSchema.safeParse(validRequest).success).toBe(true);
    expect(quickSendRequestSchema.safeParse({
      ...validRequest,
      recipients: Array.from({ length: 5 }, (_, index) => `user${index}@example.com`),
    }).success).toBe(true);
  });

  it("rejects empty, invalid, duplicate, and over-limit recipient lists", () => {
    for (const recipients of [
      [],
      ["not-an-email"],
      ["same@example.com", "SAME@example.com"],
      Array.from({ length: 6 }, (_, index) => `user${index}@example.com`),
    ]) {
      expect(quickSendRequestSchema.safeParse({ ...validRequest, recipients }).success).toBe(false);
    }
  });

  it("requires a subject, content, purpose, and idempotency key shape", () => {
    expect(quickSendRequestSchema.safeParse({ ...validRequest, subject: "" }).success).toBe(false);
    expect(quickSendRequestSchema.safeParse({ ...validRequest, subject: "Hello\nBcc: other@example.com" }).success).toBe(false);
    expect(quickSendRequestSchema.safeParse({ ...validRequest, idempotency_key: "not-a-uuid" }).success).toBe(false);
    expect(quickSendRequestSchema.safeParse({
      ...validRequest,
      category: "Transactional",
    }).success).toBe(false);
    expect(quickSendRequestSchema.safeParse({
      ...validRequest,
      category: "Transactional",
      transactional_reference: "ORDER-123",
    }).success).toBe(true);
  });
});

const documentedContact = {
  id: "contact-1",
  status: "active",
  consent_status: "explicit",
  consent_source: "double_opt_in",
  consent_at: "2026-11-15T12:00:00Z",
  consent_withdrawn_at: null,
};

describe("recipient eligibility policy", () => {
  it("allows marketing only with recorded active affirmative consent", () => {
    expect(hasDocumentedMarketingConsent(documentedContact)).toBe(true);
    expect(getRecipientEligibility({
      email: "one@example.com",
      contact: documentedContact,
      suppressionReason: null,
      requiresMarketingConsent: true,
    }).status).toBe("eligible");
    expect(getRecipientEligibility({
      email: "one@example.com",
      contact: { ...documentedContact, consent_status: "pending" },
      suppressionReason: null,
      requiresMarketingConsent: true,
    })).toMatchObject({ status: "suppressed" });
    expect(getRecipientEligibility({
      email: "one@example.com",
      contact: { ...documentedContact, consent_source: null },
      suppressionReason: null,
      requiresMarketingConsent: true,
    })).toMatchObject({ status: "suppressed" });
    expect(getRecipientEligibility({
      email: "one@example.com",
      contact: { ...documentedContact, consent_at: null },
      suppressionReason: null,
      requiresMarketingConsent: true,
    })).toMatchObject({ status: "suppressed" });
    expect(getRecipientEligibility({
      email: "one@example.com",
      contact: { ...documentedContact, consent_withdrawn_at: "2026-11-16T00:00:00Z" },
      suppressionReason: null,
      requiresMarketingConsent: true,
    })).toMatchObject({ status: "suppressed", reason: "Marketing consent was withdrawn." });
    expect(getRecipientEligibility({
      email: "one@example.com",
      contact: { ...documentedContact, consent_status: "pending" },
      suppressionReason: null,
      requiresMarketingConsent: true,
    })).toMatchObject({ status: "suppressed", reason: "Marketing consent is pending; record a genuine opt-in before sending." });
  });

  it("always preserves unsubscribe and hard-bounce suppression", () => {
    for (const reason of ["unsubscribe", "hard_bounce"]) {
      expect(getRecipientEligibility({
        email: "one@example.com",
        contact: documentedContact,
        suppressionReason: reason,
        requiresMarketingConsent: false,
        transactionalReference: "ORDER-123",
      })).toMatchObject({ status: "suppressed" });
    }
  });

  it("requires an active saved contact and transaction reference for transactional messages", () => {
    expect(getRecipientEligibility({
      email: "one@example.com",
      contact: { ...documentedContact, consent_status: "pending" },
      suppressionReason: null,
      requiresMarketingConsent: false,
      transactionalReference: "ORDER-123",
    }).status).toBe("eligible");
    expect(getRecipientEligibility({
      email: "one@example.com",
      contact: documentedContact,
      suppressionReason: null,
      requiresMarketingConsent: false,
    })).toMatchObject({ status: "invalid" });
    expect(getRecipientEligibility({
      email: "one@example.com",
      contact: null,
      suppressionReason: null,
      requiresMarketingConsent: false,
      transactionalReference: "ORDER-123",
    })).toMatchObject({ status: "invalid" });
  });
});
