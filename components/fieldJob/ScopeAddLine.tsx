"use client";

/** Material / Labor / Travel buttons under Scope: a number in, the right shorthand line out. */
import { useState } from "react";
import { parseAmount } from "@/lib/fieldJob";

const KINDS = [
  { key: "m", label: "Material", ask: "Material price, $" },
  { key: "labor", label: "Labor", ask: "Labor hours per tech" },
  { key: "travel", label: "Travel", ask: "Travel hours per tech" },
] as const;

export function ScopeAddLine({ onAdd }: { onAdd: (line: string) => void }) {
  const [kind, setKind] = useState<(typeof KINDS)[number] | null>(null);
  const [text, setText] = useState("");
  const amount = parseAmount(text);

  if (!kind) {
    return (
      <div className="mt-1 flex gap-5">
        {KINDS.map((k) => (
          <button key={k.key} type="button" onClick={() => setKind(k)} className="min-h-11 text-[14px] font-bold text-[var(--doc-accent-strong)]">
            + {k.label}
          </button>
        ))}
      </div>
    );
  }

  const close = () => {
    setKind(null);
    setText("");
  };
  return (
    <form
      className="mt-2 flex items-center gap-4 text-[14px]"
      onSubmit={(e) => {
        e.preventDefault();
        if (amount === null) return;
        onAdd(`${kind.key} ${amount}`);
        close();
      }}
    >
      <label className="flex flex-1 items-center gap-2 whitespace-nowrap text-[var(--doc-label)]">
        {kind.ask}
        <input
          autoFocus
          inputMode="decimal"
          value={text}
          onChange={(e) => setText(e.target.value)}
          className="h-11 w-20 rounded-lg border border-[var(--doc-line)] bg-[var(--doc-field)] px-2.5 text-right text-[15px] tabular-nums text-[var(--doc-ink)] focus:border-[var(--doc-accent)] focus:outline-none"
        />
      </label>
      <button type="submit" disabled={amount === null} className="min-h-11 font-bold text-[var(--doc-accent-strong)] disabled:opacity-50">
        Add
      </button>
      <button type="button" onClick={close} className="min-h-11 text-[var(--doc-muted)]">
        Cancel
      </button>
    </form>
  );
}
