import { z } from "zod";

export const smtpTestRequestSchema = z.object({
  testRecipient: z.preprocess(
    (value) => value === null || (typeof value === "string" && value.trim() === "") ? undefined : value,
    z.string().trim().email().optional(),
  ),
}).strict();
