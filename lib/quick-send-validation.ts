import { z } from "zod";

export const quickSendRequestSchema = z.object({
  recipients: z.array(z.string().trim().email().max(320))
    .min(1)
    .max(5)
    .superRefine((recipients, context) => {
      const normalized = recipients.map((email) => email.toLowerCase());
      if (new Set(normalized).size !== normalized.length) {
        context.addIssue({ code: z.ZodIssueCode.custom, message: "Duplicate recipient addresses are not allowed." });
      }
    }),
  template_id: z.string().uuid().nullable().optional(),
  category: z.enum(["Marketing", "Product", "Lifecycle", "Transactional", "Welcome", "Follow-up", "Notification", "General"]).default("General"),
  transactional_reference: z.string().trim().min(3).max(160).optional(),
  subject: z.string().trim().min(1).max(500)
    .refine((subject) => !/[\r\n]/.test(subject), "Subject must not contain line breaks."),
  body_html: z.string().max(500000),
  body_text: z.string().max(200000).optional().default(""),
  idempotency_key: z.string().uuid(),
}).strict().superRefine((request, context) => {
  const categoryRequiresTransactionReference = ["Transactional", "Notification"].includes(request.category);
  if (categoryRequiresTransactionReference && !request.transactional_reference?.trim()) {
    context.addIssue({
      code: z.ZodIssueCode.custom,
      path: ["transactional_reference"],
      message: "A transaction or service reference is required for transactional messages.",
    });
  }
});

export type QuickSendRequest = z.infer<typeof quickSendRequestSchema>;
