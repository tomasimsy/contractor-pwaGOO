import { HowItWorks } from "@/components/ui/HowItWorks";
import type { HowGuide } from "@/lib/howItWorks";

export function PageHeader({
  title,
  description,
  actions,
  howItWorks,
}: {
  title: string;
  description?: React.ReactNode;
  actions?: React.ReactNode;
  /** Adds the page's "How … works" link (lib/howItWorks.ts) under the
   * title, so it never competes with the action buttons for room. */
  howItWorks?: HowGuide;
}) {
  return (
    // `mb-4` on phones, the original `mb-6` from `sm` up — 8px of the
    // gap above the fold back, without changing tablet or desktop.
    <div className="mb-4 flex flex-wrap items-start justify-between gap-3 sm:mb-6">
      <div>
        <h1 className="text-xl font-semibold tracking-tight text-foreground">
          {title}
        </h1>
        {description && (
          <p className="mt-1 text-sm text-muted-foreground">
            {description}
          </p>
        )}
        {howItWorks && <HowItWorks guide={howItWorks} className="mt-1.5" />}
      </div>
      {actions && (
        <div className="flex max-w-full shrink-0 flex-wrap items-center gap-2">
          {actions}
        </div>
      )}
    </div>
  );
}