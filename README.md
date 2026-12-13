# Do You Even Need an Agent?

Describe a problem and get the lowest level of AI machinery that solves it (rule, prompt, workflow, or agent), plus a token and cost comparison of all four.

- The model (Claude Opus 5.5, via `app/api/analyze/route.ts`) returns only the verdict, the reasons, and raw token estimates, using structured output.
- All token and cost math happens in code (`lib/cost.ts`). The model never does arithmetic.
- Prices are entered by the user and never sent to the server.

## Run locally

```bash
npm install
echo "ANTHROPIC_API_KEY=sk-ant-..." > .env.local
npm run dev
```

## Deploy to Vercel

1. Push this folder to a GitHub repo and import it in Vercel (framework: Next.js, no settings to change).
2. Add the environment variable `ANTHROPIC_API_KEY` in Project → Settings → Environment Variables.
3. Deploy.

Or use the CLI: `npx vercel` and then `npx vercel env add ANTHROPIC_API_KEY`.

## Cost formulas

Per run (`in` = input tokens per step, `out` = output tokens per step, `g` = context growth per step, `n` = steps):

| Level    | Tokens per run                                   |
|----------|--------------------------------------------------|
| rule     | 0                                                |
| prompt   | in + out                                         |
| workflow | n × (in + out)                                   |
| agent    | Σₖ₌₁..ₙ (in + (k−1)·g) + n × out                 |

Monthly cost = per-run tokens × runs/day × 30 × price. Input and output tokens are priced separately.
