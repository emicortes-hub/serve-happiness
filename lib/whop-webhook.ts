import { z } from 'zod';

export const whopWebhookSchema = z
  .object({
    id: z.string().min(1),
    type: z.string().min(1),
    data: z.record(z.string(), z.unknown()),
    account_id: z.string().min(1).optional(),
    company_id: z.string().min(1).optional(),
  })
  .passthrough();
