"use client";

import { useMemo, useState } from "react";
import { buildRows, fmtInt, fmtMoney, fmtTimes, parsePrice, type Row } from "@/lib/cost";
import { LEVEL_LABELS, type Verdict } from "@/lib/types";

const VERDICT_HEADLINE: Record<Verdict["verdict"], string> = {
  rule: "No AI needed. A rule will do.",
  prompt: "One prompt is enough.",
  workflow: "A fixed workflow is enough.",
  agent: "Yes, this needs an agent.",
};

const FOOTNOTE =
  "An agent re-reads its whole history at every step, so cost grows faster than the step count.";

export default function Home() {
  const [problem, setProblem] = useState("");
  const [runsText, setRunsText] = useState("100");
  const [priceIn, setPriceIn] = useState("");
  const [priceOut, setPriceOut] = useState("");
  const [result, setResult] = useState<Verdict | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const runsPerDay = Math.max(0, Number(runsText) || 0);
  const pIn = parsePrice(priceIn);
  const pOut = parsePrice(priceOut);
  const prices = pIn !== null && pOut !== null ? { inputPerM: pIn, outputPerM: pOut } : null;

  const rows = useMemo(
    () => (result ? buildRows(result, runsPerDay, prices) : []),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [result, runsPerDay, pIn, pOut],
  );

  async function analyze(e: React.FormEvent) {
    e.preventDefault();
    if (!problem.trim() || loading) return;
    setLoading(true);
    setError(null);
    setResult(null);
    setCopied(false);
    try {
      const res = await fetch("/api/analyze", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ problem }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data) throw new Error(data?.error ?? "Something went wrong. Try again.");
      setResult(data as Verdict);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Something went wrong. Try again.");
    } finally {
      setLoading(false);
    }
  }

  async function copyResult() {
    if (!result) return;
    const text = resultAsText(problem, result, rows, runsPerDay, prices !== null);
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      const ta = document.createElement("textarea");
      ta.value = text;
      document.body.appendChild(ta);
      ta.select();
      document.execCommand("copy");
      ta.remove();
    }
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  }

  return (
    <main className="wrap">
      <header>
        <h1>Do You Even Need an Agent?</h1>
        <p className="sub">Describe a problem. Get the simplest thing that solves it, and what the alternatives would cost.</p>
      </header>

      <section className="prices" aria-label="Model pricing">
        <label>
          <span>Price per 1M input tokens ($)</span>
          <input
            inputMode="decimal"
            placeholder="copy from your model provider's pricing page"
            value={priceIn}
            onChange={(e) => setPriceIn(e.target.value)}
          />
        </label>
        <label>
          <span>Price per 1M output tokens ($)</span>
          <input
            inputMode="decimal"
            placeholder="copy from your model provider's pricing page"
            value={priceOut}
            onChange={(e) => setPriceOut(e.target.value)}
          />
        </label>
      </section>

      <form onSubmit={analyze} className="card">
        <label className="field">
          <span>Describe the problem you want to solve</span>
          <textarea
            rows={5}
            maxLength={4000}
            placeholder="e.g. Every morning, read new support emails and tag each one as billing, bug, or feature request."
            value={problem}
            onChange={(e) => setProblem(e.target.value)}
          />
        </label>
        <div className="row">
          <label className="field runs">
            <span>How many times will this run per day?</span>
            <input
              type="number"
              min={0}
              inputMode="numeric"
              value={runsText}
              onChange={(e) => setRunsText(e.target.value)}
            />
          </label>
          <button type="submit" disabled={loading || !problem.trim()}>
            {loading ? (
              <>
                <span className="spinner" aria-hidden /> Thinking…
              </>
            ) : (
              "Get verdict"
            )}
          </button>
        </div>
      </form>

      {error && (
        <div className="error" role="alert">
          {error}
        </div>
      )}

      {loading && <div className="skeleton" aria-busy="true" aria-label="Loading result" />}

      {result && (
        <section className="result" aria-live="polite">
          <div className={`verdict verdict-${result.verdict}`}>
            <div className="verdict-label">Verdict</div>
            <div className="verdict-level">{LEVEL_LABELS[result.verdict]}</div>
            <div className="verdict-headline">{VERDICT_HEADLINE[result.verdict]}</div>
          </div>

          <p className="reason">{result.reason}</p>
          <p className="why">
            <strong>{result.verdict === "agent" ? "Why nothing simpler:" : "Why not more:"}</strong>{" "}
            {result.why_not_higher}
          </p>

          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Option</th>
                  <th>Tokens / run</th>
                  <th>Tokens / month</th>
                  <th>Cost / month</th>
                  <th>× one prompt</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.level} className={r.level === result.verdict ? "picked" : ""}>
                    <th scope="row">
                      {LEVEL_LABELS[r.level]}
                      {r.level === result.verdict && <span className="tag">recommended</span>}
                      {!r.feasible && <span className="tag muted">won&apos;t solve it</span>}
                    </th>
                    <td data-label="Tokens / run">{fmtInt(r.perRun.total)}</td>
                    <td data-label="Tokens / month">{fmtInt(r.perMonth)}</td>
                    <td data-label="Cost / month">
                      {r.costPerMonth === null ? <span className="dim">add prices</span> : fmtMoney(r.costPerMonth)}
                    </td>
                    <td data-label="× one prompt">{fmtTimes(r.timesPrompt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="footnote">{FOOTNOTE}</p>
          <p className="dim small">
            Based on {fmtInt(runsPerDay)} runs/day × 30 days. Token counts are the model&apos;s estimates; all math is done in code.
          </p>

          <button className="secondary" onClick={copyResult}>
            {copied ? "Copied ✓" : "Copy result"}
          </button>
        </section>
      )}
    </main>
  );
}

function resultAsText(
  problem: string,
  v: Verdict,
  rows: Row[],
  runsPerDay: number,
  hasPrices: boolean,
): string {
  const lines = [
    "Do You Even Need an Agent?",
    "",
    `Problem: ${problem.trim()}`,
    `Runs per day: ${fmtInt(runsPerDay)}`,
    "",
    `Verdict: ${LEVEL_LABELS[v.verdict]}`,
    v.reason,
    `${v.verdict === "agent" ? "Why nothing simpler" : "Why not more"}: ${v.why_not_higher}`,
    "",
  ];
  for (const r of rows) {
    const parts = [
      `${LEVEL_LABELS[r.level]}${r.level === v.verdict ? " (recommended)" : ""}${r.feasible ? "" : " (won't solve it)"}`,
      `${fmtInt(r.perRun.total)} tokens/run`,
      `${fmtInt(r.perMonth)} tokens/month`,
    ];
    if (hasPrices && r.costPerMonth !== null) parts.push(`${fmtMoney(r.costPerMonth)}/month`);
    parts.push(`${fmtTimes(r.timesPrompt)} one prompt`);
    lines.push(`- ${parts.join(" | ")}`);
  }
  lines.push("", FOOTNOTE);
  return lines.join("\n");
}
