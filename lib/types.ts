import { z } from "zod";

export const LEVELS = ["rule", "prompt", "workflow", "agent"] as const;
export type Level = (typeof LEVELS)[number];

export const LEVEL_LABELS: Record<Level, string> = {
  rule: "Rule (plain code)",
  prompt: "Single prompt",
  workflow: "Workflow",
  agent: "Agent",
};

const Estimate = z.object({
  feasible: z.boolean(),
  steps: z.number(),
  input_tokens_per_step: z.number(),
  output_tokens_per_step: z.number(),
  context_growth_per_step: z.number(),
});
export type Estimate = z.infer<typeof Estimate>;

export const VerdictSchema = z.object({
  verdict: z.enum(LEVELS),
  reason: z.string(),
  why_not_higher: z.string(),
  estimates: z.object({
    rule: Estimate,
    prompt: Estimate,
    workflow: Estimate,
    agent: Estimate,
  }),
});
export type Verdict = z.infer<typeof VerdictSchema>;
