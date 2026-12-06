import { describe, expect, it } from "vitest";
import { assistantActionSchema, describeAction, extractEmails, latestPastedEmails, looksLikeRomanUrdu, redactEmails } from "@/lib/assistant";
import { groupNameProblem } from "@/lib/group-actions";

describe("assistant email handling", () => {
  it("extracts unique lower-cased emails", () => {
    expect(extractEmails("Ali@Gmail.com, sara@gmail.com\nali@gmail.com; bad@ x")).toEqual(["ali@gmail.com", "sara@gmail.com"]);
  });

  it("removes emails before text goes to the AI provider", () => {
    const redacted = redactEmails("send eid offer to ali@gmail.com, sara@gmail.com please");
    expect(redacted).not.toContain("@");
    expect(redacted).toContain("2 email addresses");
    expect(redacted).toContain("send eid offer to");
    expect(redactEmails("no emails here")).toBe("no emails here");
  });

  it("uses the latest user message that contains emails", () => {
    const emails = latestPastedEmails([
      { role: "user", content: "old@gmail.com" },
      { role: "assistant", content: "ok bot@example.com" },
      { role: "user", content: "new1@gmail.com new2@gmail.com" },
      { role: "user", content: "now send it" },
    ]);
    expect(emails).toEqual(["new1@gmail.com", "new2@gmail.com"]);
  });
});

describe("group names", () => {
  it("rejects email addresses and blanks as group names", () => {
    expect(groupNameProblem("Customers")).toBeNull();
    expect(groupNameProblem("ali@gmail.com")).toMatch(/cannot be an email/);
    expect(groupNameProblem("  ")).toMatch(/Enter a group name/);
  });
});

describe("assistant actions", () => {
  it("validates and describes prepared actions", () => {
    const action = assistantActionSchema.parse({
      kind: "send", group_id: null, group_name: "Customers", template_id: null,
      template_name: "Eid offer", max_recipients: 10, scheduled_at: null,
    });
    expect(describeAction(action)).toBe("Send template “Eid offer” to group “Customers” (first 10 people) now");
    expect(describeAction({ kind: "add_emails", group_id: null, group_name: "Leads", emails: ["a@b.co"] }))
      .toBe("Create group “Leads” with 1 email");
    expect(assistantActionSchema.safeParse({ kind: "add_emails", group_id: null, group_name: "X", emails: ["not-an-email"] }).success).toBe(false);
  });
});

describe("reply language", () => {
  it("recognises Roman Urdu and English", () => {
    expect(looksLikeRomanUrdu("Dost naam ka group bana do in emails ke saath: a@b.co")).toBe(true);
    expect(looksLikeRomanUrdu("ye emails hain in ko ALi template bhej do")).toBe(true);
    expect(looksLikeRomanUrdu("Write a short thank-you template called Thanks")).toBe(false);
    expect(looksLikeRomanUrdu("Send the Eid offer to the Customers group")).toBe(false);
  });
});
