import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import { VerdictSchema } from "@/lib/types";
import { checkLimit, clientIp, type LimitResult } from "@/lib/ratelimit";

export const maxDuration = 60;

const MAX_PROBLEM_CHARS = 4000;

const SYSTEM = `You help managers decide how much AI machinery a problem really needs.

There are four levels, from simplest to most complex:
- "rule": ordinary code, lookups, regex, if/else, a spreadsheet formula. No AI model at all.
- "prompt": one call to a language model with a fixed prompt.
- "workflow": a fixed sequence of model calls (and maybe code) whose steps are known in advance.
- "agent": a model that decides its own next step in a loop, using tools, because the steps cannot be known in advance.

Rules:
- Always pick the LOWEST level that actually solves the problem.
- Choose "agent" only if the steps truly cannot be known in advance.
- "reason": exactly 2 plain sentences a non-technical manager can follow. No jargon.
- "why_not_higher": 1 sentence on why the next level up would be overkill. If the verdict is "agent", explain instead why nothing simpler would work.

Estimates (for all four levels, even infeasible ones):
- feasible: can this level solve the problem at all?
- steps: model calls per run. rule: 0. prompt: 1. workflow: the number of fixed calls. agent: a realistic average loop length.
- input_tokens_per_step: tokens sent to the model per call (instructions + the data being processed). 0 for rule.
- output_tokens_per_step: tokens the model writes per call. 0 for rule.
- context_growth_per_step: for agent, the tokens added to the history each step (tool results + prior outputs). 0 for every other level.
Give realistic whole numbers. Do not compute any costs.`;

export async function POST(req: Request) {
  const limit = await checkLimit(clientIp(req));
  const res = await handle(req, limit);
  // Diagnostic: shows which rate-limit store served this request.
  res.headers.set("X-RateLimit-Store", limit.store);
  return res;
}

async function handle(req: Request, limit: LimitResult): Promise<Response> {
  // Checked first so every request, even a malformed one, counts toward the limit.
  if (!limit.ok) {
    const wait = humanWait(limit.retryAfterSec);
    const error =
      limit.scope === "visitor"
        ? `You've hit the limit of checks per hour. Try again in ${wait}.`
        : `This site has reached its daily limit of checks. Try again in ${wait}.`;
    return Response.json(
      { error },
      { status: 429, headers: { "Retry-After": String(limit.retryAfterSec) } },
    );
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return Response.json({ error: "Invalid request body." }, { status: 400 });
  }

  const problem =
    typeof (body as { problem?: unknown })?.problem === "string"
      ? (body as { problem: string }).problem.trim()
      : "";
  if (!problem) {
    return Response.json({ error: "Describe the problem first." }, { status: 400 });
  }
  if (problem.length > MAX_PROBLEM_CHARS) {
    return Response.json(
      { error: `Keep the description under ${MAX_PROBLEM_CHARS} characters.` },
      { status: 400 },
    );
  }

  if (!process.env.ANTHROPIC_API_KEY) {
    return Response.json(
      { error: "Server is missing ANTHROPIC_API_KEY." },
      { status: 500 },
    );
  }

  const client = new Anthropic();

  try {
    const response = await client.beta.messages.parse({
      model: "claude-opus-5-5",
      max_tokens: 8000,
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      output_config: {
        effort: "low",
        format: betaZodOutputFormat(VerdictSchema),
      },
      system: SYSTEM,
      messages: [
        {
          role: "user",
          content: `<problem>\n${problem}\n</problem>\n\nRecommend the lowest level that solves this problem and estimate tokens for all four levels.`,
        },
      ],
    });

    if (response.stop_reason === "refusal") {
      return Response.json(
        { error: "The model declined to assess this problem. Try rephrasing it." },
        { status: 422 },
      );
    }
    if (!response.parsed_output) {
      return Response.json(
        { error: "Couldn't read the model's answer. Please try again." },
        { status: 502 },
      );
    }

    return Response.json(response.parsed_output);
  } catch (err) {
    if (err instanceof Anthropic.AuthenticationError) {
      return Response.json({ error: "The server's API key was rejected." }, { status: 500 });
    }
    if (err instanceof Anthropic.RateLimitError) {
      return Response.json(
        { error: "Too many requests right now. Wait a moment and try again." },
        { status: 429 },
      );
    }
    if (err instanceof Anthropic.APIConnectionError) {
      return Response.json({ error: "Couldn't reach the AI service. Try again." }, { status: 502 });
    }
    if (err instanceof Anthropic.APIError) {
      console.error("Anthropic API error", err.status, err.message);
      return Response.json({ error: "The AI service returned an error. Try again." }, { status: 502 });
    }
    console.error(err);
    return Response.json({ error: "Something went wrong. Try again." }, { status: 500 });
  }
}

function humanWait(sec: number): string {
  if (sec < 90) return `${sec} seconds`;
  const min = Math.ceil(sec / 60);
  if (min < 90) return `${min} minutes`;
  return `${Math.ceil(min / 60)} hours`;
}
