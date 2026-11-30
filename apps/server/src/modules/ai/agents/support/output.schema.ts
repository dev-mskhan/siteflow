// apps/server/src/modules/ai/agents/support/output.schema.ts
import { z } from 'zod';

export const supportOutputSchema = z.object({
  answer: z.object({
    narrative: z.string().describe('Helpful explanation answering the user dashboard or workflow question.'),
    steps: z.array(z.string()).default([]).describe('Optional step-by-step navigation or setup steps.'),
    suggestedPath: z.string().optional().describe('Optional app route path hint (e.g. "projects" or "settings/billing").'),
    upgradeHint: z.string().optional().describe('Optional note when a user asks about a paid-tier capability.'),
  }),
  summary: z.string().max(1500),
  citations: z
    .array(z.object({ toolName: z.string(), snippet: z.string() }))
    .default([]),
});

export type SupportOutput = z.output<typeof supportOutputSchema>;
