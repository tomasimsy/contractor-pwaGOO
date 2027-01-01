"use client";

/** Type what the bank shows, get Match or Off by $X. Rules: lib/services/bankBalance.ts. */
import { useEffect, useState, type FormEvent } from "react";
import { Button } from "@/components/ui/Button";
import { useServices } from "@/components/providers/ServicesProvider";
import { compareBalance, parseBalance, type BankBalancePoint, type BankBalanceResult } from "@/lib/services/bankBalance";
import { businessDateOffset, businessDateString } from "@/lib/businessDate";
import { displayDate } from "@/lib/formatDate";

const money = (n: number) => n.toLocaleString("en-US", { style: "currency", currency: "USD" });
/** How far before the start to look for a check that cleared late. */
const CLUE_DAYS = 60;

type Answer = { start: BankBalancePoint; typed: number; result: BankBalanceResult };

function Row({ name, value, strong }: { name: string; value: string; strong?: boolean }) {
  return (
    <div className={`flex justify-between gap-3 py-1.5 text-sm ${strong ? "font-semibold text-foreground" : "text-muted-foreground"}`}>
      <dt>{name}</dt>
      <dd className="tabular-nums text-foreground">{value}</dd>
    </div>
  );
}

export function BankBalanceCheck({ companyId }: { companyId: string }) {
  const { bankBalanceService } = useServices();
  // undefined = still loading, null = never saved one.
  const [start, setStart] = useState<BankBalancePoint | null | undefined>(undefined);
  const [text, setText] = useState("");
  // First balance only: the day it is for, so a year can start from Dec 31.
  const [day, setDay] = useState(() => businessDateString());
  const [answer, setAnswer] = useState<Answer | null>(null);
  const [saved, setSaved] = useState<BankBalancePoint | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let live = true;
    bankBalanceService.latest(companyId).then(
      (p) => { if (live) setStart(p); },
      (err) => { if (live) setError(err instanceof Error ? err.message : "Couldn't load your last bank balance."); }
    );
    return () => { live = false; };
  }, [bankBalanceService, companyId, attempt]);

  async function run(work: () => Promise<void>) {
    setBusy(true);
    setError(null);
    try {
      await work();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Something went wrong. Try again.");
    } finally {
      setBusy(false);
    }
  }

  const startFrom = (balance: number, asOf?: string) =>
    run(async () => {
      const point = await bankBalanceService.save(companyId, balance, asOf);
      setStart(point);
      setAnswer(null);
      setSaved(point);
    });

  function check(e: FormEvent) {
    e.preventDefault();
    if (start === undefined) return;
    const typed = parseBalance(text);
    if (typed === null) return setError("Type your balance as a number, like 12450.75.");
    setSaved(null);
    if (start === null) {
      if (!day || day > businessDateString()) return setError("Pick today or an earlier day.");
      return void startFrom(typed, day);
    }
    void run(async () => {
      const moves = await bankBalanceService.listMoves(
        companyId,
        businessDateOffset(-CLUE_DAYS, new Date(`${start.asOf}T12:00:00Z`)),
        businessDateString()
      );
      const result = compareBalance(start, moves, typed);
      setAnswer({ start, typed, result });
      // A match is the new starting point, so the next check counts less.
      if (result.matches) setStart(await bankBalanceService.save(companyId, typed));
    });
  }

  const off = answer && !answer.result.matches ? answer : null;
  const clue = off?.result.clue;

  return (
    <section className="mb-6 rounded-xl border border-border bg-card p-4 sm:p-5">
      <form onSubmit={check}>
        <label htmlFor="bank-balance" className="text-sm font-semibold text-foreground">{start === null ? "What is your starting bank balance?" : "What does your bank show today?"}</label>
        <p className="mt-1 text-xs text-muted-foreground">
          {start === undefined ? (error ? "Your last balance didn't load." : "Loading your last balance…")
            : start === null ? "To start the new year, use the ending balance from your Dec 31 statement and pick Dec 31."
            : `Counting from ${money(start.balance)} on ${displayDate(start.asOf)}.`}
        </p>
        <div className="mt-3 flex max-w-md gap-2">
          <div className="relative min-w-0 flex-1">
            <span aria-hidden className="pointer-events-none absolute inset-y-0 left-3 flex items-center text-lg text-muted-foreground">$</span>
            <input
              id="bank-balance"
              inputMode="decimal"
              autoComplete="off"
              placeholder="0.00"
              value={text}
              onChange={(e) => { setText(e.target.value); setAnswer(null); setSaved(null); setError(null); }}
              className="h-11 w-full rounded-lg border border-input bg-card pl-7 pr-3 text-lg font-semibold tabular-nums text-foreground focus:border-primary focus:outline-none"
            />
          </div>
          {start === undefined && error ? (
            <Button className="h-11 px-5" onClick={() => { setError(null); setAttempt((n) => n + 1); }}>Retry</Button>
          ) : (
            <Button type="submit" variant="primary" className="h-11 px-5" disabled={busy || start === undefined || !text.trim()}>
              {busy ? "Checking…" : start === null ? "Save" : "Check"}
            </Button>
          )}
        </div>
        {start === null && (
          <label className="mt-3 flex max-w-md items-center gap-3 text-sm text-muted-foreground">
            Balance at the end of
            <input
              type="date"
              value={day}
              max={businessDateString()}
              onChange={(e) => { setDay(e.target.value); setError(null); }}
              className="h-11 min-w-0 flex-1 rounded-lg border border-input bg-card px-3 text-sm text-foreground focus:border-primary focus:outline-none"
            />
          </label>
        )}
      </form>

      <div aria-live="polite">
        {error && <p className="mt-3 text-xs text-danger">{error}</p>}
        {saved && (
          <p className="mt-4 text-sm text-foreground">
            <span className="font-semibold text-success">Saved.</span> Next time, type today&apos;s balance and the app tells you if it matches.
          </p>
        )}
        {answer && (
          <div className="mt-4 max-w-md border-t border-border pt-4">
            <p className={`text-2xl font-bold tabular-nums ${answer.result.matches ? "text-success" : "text-danger"}`}>
              {answer.result.matches ? "Match" : `Off by ${money(Math.abs(answer.result.difference))}`}
            </p>
            <p className="mt-0.5 text-sm text-muted-foreground">
              {answer.result.matches ? "Your bank and the app agree."
                : `Your bank has ${answer.result.difference > 0 ? "more" : "less"} than the app expects.`}
            </p>
            <dl className="mt-3 divide-y divide-border/60">
              <Row name={`Balance on ${displayDate(answer.start.asOf)}`} value={money(answer.start.balance)} />
              <Row name="Money in since" value={`+ ${money(answer.result.moneyIn)}`} />
              <Row name="Money out since" value={`− ${money(answer.result.moneyOut)}`} />
              <Row name="App expects" value={money(answer.result.expected)} strong />
              <Row name="Your bank" value={money(answer.typed)} strong />
            </dl>
          </div>
        )}
        {clue && (
          <p className="mt-3 max-w-md text-sm text-foreground">
            <span className="font-semibold">Could be this:</span> {clue.move.description}, {money(Math.abs(clue.move.amount))}, {displayDate(clue.move.date)}.{" "}
            {clue.why === "not_at_bank" ? "It may not have reached your bank yet, or it's entered twice." : "It's from before your last balance and may have cleared after."}
          </p>
        )}
        {off && (
          <div className="mt-4 max-w-md">
            <Button onClick={() => startFrom(off.typed)} disabled={busy}>Start fresh from {money(off.typed)}</Button>
            <p className="mt-1.5 text-xs text-muted-foreground">Drops the difference and counts from this number next time. No records change.</p>
          </div>
        )}
      </div>
    </section>
  );
}
