/**
 * @param {null | {consent_status?: string, consent_source?: string | null, consent_at?: string | null, consent_withdrawn_at?: string | null}} contact
 */
function hasDocumentedMarketingConsent(contact) {
  return Boolean(
    contact
    && contact.consent_status === "explicit"
    && typeof contact.consent_source === "string"
    && contact.consent_source.trim()
    && contact.consent_at
    && !contact.consent_withdrawn_at
  );
}

/**
 * @param {{
 *   email: string,
 *   contact: null | {status?: string, consent_status?: string, consent_source?: string | null, consent_at?: string | null, consent_withdrawn_at?: string | null},
 *   suppressionReason?: string | null,
 *   requiresMarketingConsent: boolean,
 *   transactionalReference?: string | null
 * }} input
 */
function getRecipientEligibility({ email, contact, suppressionReason, requiresMarketingConsent, transactionalReference }) {
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email || "")) {
    return { status: "invalid", reason: "Enter a valid email address." };
  }
  if (suppressionReason) {
    return { status: "suppressed", reason: `Suppressed: ${suppressionReason.replaceAll("_", " ")}.` };
  }
  if (!contact) {
    return {
      status: requiresMarketingConsent ? "suppressed" : "invalid",
      reason: requiresMarketingConsent
        ? "No saved contact with documented active marketing consent."
        : "Transactional email requires an active saved contact.",
    };
  }
  if (contact.status !== "active") {
    return { status: "invalid", reason: "Contact is archived." };
  }
  if (requiresMarketingConsent && (contact.consent_status === "withdrawn" || contact.consent_withdrawn_at)) {
    return { status: "suppressed", reason: "Marketing consent was withdrawn." };
  }
  if (!requiresMarketingConsent && !transactionalReference?.trim()) {
    return { status: "invalid", reason: "A transaction or service reference is required." };
  }
  if (requiresMarketingConsent && !hasDocumentedMarketingConsent(contact)) {
    if (contact.consent_status === "pending") {
      return { status: "suppressed", reason: "Marketing consent is pending; record a genuine opt-in before sending." };
    }
    if (!contact.consent_source || !contact.consent_at) {
      return { status: "suppressed", reason: "Marketing consent is missing its source or recorded timestamp." };
    }
    return { status: "suppressed", reason: "Active documented marketing consent is required." };
  }
  return { status: "eligible", reason: "Eligible to send." };
}

module.exports = { hasDocumentedMarketingConsent, getRecipientEligibility };
