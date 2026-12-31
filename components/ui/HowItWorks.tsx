"use client";

/** The "How [page] works" link and the short scenario it opens.
 *
 * One pattern for every page: a small text link directly under the page
 * title (and description, if any), never in the action row, so it can't
 * crowd or push the page's buttons off a phone screen. It opens a modal that walks one example, step by step. A page
 * with several features groups its steps by feature, one tab each, so the
 * modal stays short. The text itself lives in lib/howItWorks.ts. */
import { useState } from "react";
import { Modal } from "@/components/ui/Modal";
import type { HowGuide } from "@/lib/howItWorks";

const STYLE = {
  /** Text link under the page title: the standard placement. */
  link: "text-[13px] font-medium text-primary underline-offset-2 hover:underline",
  /** Text link under the title on the dark dashboard header. */
  dark: "text-[13px] font-medium text-emerald-300 hover:text-emerald-200 hover:underline",
  /** Underlined white text on a coloured band (the invoice header). */
  onColor: "text-[13px] font-medium text-white underline underline-offset-2 hover:text-white/80",
} as const;

export function HowItWorks({
  guide,
  variant = "link",
  className = "",
}: {
  guide: HowGuide;
  variant?: keyof typeof STYLE;
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className={`tap-area block min-h-0 w-fit whitespace-nowrap text-left ${STYLE[variant]} ${className}`}
      >
        {`How ${guide.title} works`}
      </button>

      {open && <HowItWorksModal guide={guide} onClose={() => setOpen(false)} />}
    </>
  );
}

/** The guide on its own, for a page that opens it from a menu. */
export function HowItWorksModal({ guide, onClose }: { guide: HowGuide; onClose: () => void }) {
  const [tab, setTab] = useState(0);
  const sections = guide.sections;
  const section = sections[Math.min(tab, sections.length - 1)];
  const title = `How ${guide.title} works`;

  return (
    <Modal open onClose={onClose} title={title} size="lg">
      {guide.example && <p className="mb-4 text-sm text-muted-foreground">{guide.example}</p>}

      {sections.length > 1 && (
        <div role="tablist" aria-label="Features" className="-mx-1 mb-4 flex gap-5 overflow-x-auto border-b border-border px-1">
          {sections.map((s, i) => (
            <button
              key={s.label}
              type="button"
              role="tab"
              aria-selected={i === tab}
              onClick={() => setTab(i)}
              className={`-mb-px shrink-0 border-b-2 pb-2 text-sm font-medium transition-colors ${
                i === tab ? "border-primary text-foreground" : "border-transparent text-muted-foreground hover:text-foreground"
              }`}
            >
              {s.label}
            </button>
          ))}
        </div>
      )}

      <ol className="space-y-3" role={sections.length > 1 ? "tabpanel" : undefined}>
        {section.steps.map((step, i) => (
          <li key={step.title} className="flex gap-3">
            <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-primary text-xs font-semibold text-primary-foreground">
              {i + 1}
            </span>
            <div>
              <div className="text-sm font-medium text-foreground">{step.title}</div>
              <div className="text-sm text-muted-foreground">{step.detail}</div>
            </div>
          </li>
        ))}
      </ol>

      {section.note && <p className="mt-5 rounded-lg bg-warning/10 px-3 py-2 text-sm text-foreground">{section.note}</p>}
      {guide.note && <p className="mt-5 rounded-lg bg-muted/60 px-3 py-2 text-sm text-muted-foreground">{guide.note}</p>}
    </Modal>
  );
}
