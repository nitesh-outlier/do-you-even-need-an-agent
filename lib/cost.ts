// All cost math lives here. The model only supplies the raw estimates.
import { type Estimate, type Level, type Verdict, LEVELS } from "./types";

export interface RunTokens {
  input: number;
  output: number;
  total: number;
}

const clean = (n: number) => (Number.isFinite(n) && n > 0 ? n : 0);

export function tokensPerRun(level: Level, e: Estimate): RunTokens {
  const steps = Math.max(1, Math.round(clean(e.steps)));
  const inp = clean(e.input_tokens_per_step);
  const out = clean(e.output_tokens_per_step);
  const growth = clean(e.context_growth_per_step);

  let input = 0;
  let output = 0;
  switch (level) {
    case "rule":
      break;
    case "prompt":
      input = inp;
      output = out;
      break;
    case "workflow":
      input = steps * inp;
      output = steps * out;
      break;
    case "agent":
      // sum_{k=1..steps} (inp + (k-1) * growth) = steps*inp + growth * steps*(steps-1)/2
      input = steps * inp + (growth * steps * (steps - 1)) / 2;
      output = steps * out;
      break;
  }
  return { input, output, total: input + output };
}

export interface Prices {
  inputPerM: number;
  outputPerM: number;
}

export interface Row {
  level: Level;
  feasible: boolean;
  perRun: RunTokens;
  perMonth: number;
  costPerMonth: number | null;
  timesPrompt: number | null;
}

export function buildRows(v: Verdict, runsPerDay: number, prices: Prices | null): Row[] {
  const runsPerMonth = clean(runsPerDay) * 30;
  const promptTotal = tokensPerRun("prompt", v.estimates.prompt).total;

  return LEVELS.map((level) => {
    const perRun = tokensPerRun(level, v.estimates[level]);
    const costPerMonth = prices
      ? ((perRun.input * prices.inputPerM + perRun.output * prices.outputPerM) / 1_000_000) *
        runsPerMonth
      : null;
    return {
      level,
      feasible: v.estimates[level].feasible,
      perRun,
      perMonth: perRun.total * runsPerMonth,
      costPerMonth,
      timesPrompt: promptTotal > 0 ? perRun.total / promptTotal : null,
    };
  });
}

export function parsePrice(s: string): number | null {
  if (s.trim() === "") return null;
  const n = Number(s);
  return Number.isFinite(n) && n >= 0 ? n : null;
}

export const fmtInt = (n: number) => Math.round(n).toLocaleString("en-US");

export function fmtMoney(n: number): string {
  if (n === 0) return "$0";
  if (n < 0.01) return "<$0.01";
  return n.toLocaleString("en-US", {
    style: "currency",
    currency: "USD",
    maximumFractionDigits: n < 100 ? 2 : 0,
  });
}

export function fmtTimes(n: number | null): string {
  if (n === null) return "—";
  if (n === 0) return "0×";
  if (n < 10) return `${n.toFixed(1)}×`;
  return `${fmtInt(n)}×`;
}
