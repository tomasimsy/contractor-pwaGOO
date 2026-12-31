"use client";

/**
 * The assignment card on an estimate: Subs, Agents, Team and Employees in one
 * card. The card has no header: it starts with the tab row, and "Clear tab"
 * sits at the end of that row whenever the active tab has assigned items.
 * Each tab keeps its own data and rules in its panel. This card only switches
 * tabs, shows the counts, and runs "Clear tab" through each panel's clearAll
 * (which skips rows that have payments or hours).
 *
 * All panels stay mounted (toggled with a CSS `hidden` class, not conditional
 * rendering) so a parent's refreshAgents()/refreshTeam() call always reaches a
 * live instance, even while another tab is visible.
 */
import { forwardRef, useImperativeHandle, useMemo, useRef, useState } from "react";
import { EstimateEmployeesPanel } from "@/components/estimates/EstimateEmployeesPanel";
import { SubcontractorAssignmentPanel } from "@/components/subcontractors/SubcontractorAssignmentPanel";
import { AgentAssignmentPanel, type AgentAssignmentPanelRef } from "@/components/agents/AgentAssignmentPanel";
import { TeamMembersPanel, type TeamMembersPanelRef } from "@/components/estimates/TeamMembersPanel";
import type { AssignmentSummary, ClearableRef } from "@/components/estimates/AssignmentTab";
import { UnderlineTabs } from "@/components/ui/UnderlineTabs";

export interface SubAgentTabsPanelRef {
  /** Refreshes the Agent panel's roster/assignments/balances/pending
   * reimbursements — called after an expense is recorded/edited/
   * deleted/marked reimbursed elsewhere on the page. */
  refreshAgents: () => Promise<void>;
  /** Same, for the Team tab — called after an expense affecting a team
   * member's personally-paid/reimbursed figures changes elsewhere. */
  refreshTeam: () => Promise<void>;
}

type TabKey = "subcontractors" | "agents" | "team" | "employees";

const TABS: { key: TabKey; label: string }[] = [
  { key: "subcontractors", label: "Subs" },
  { key: "agents", label: "Sales agents" },
  { key: "team", label: "Field agents" },
  { key: "employees", label: "Employees" },
];

const NONE: AssignmentSummary = { count: 0, clearable: 0 };

export const SubAgentTabsPanel = forwardRef<SubAgentTabsPanelRef, {
  companyId: string;
  projectId: string;
  /** The estimate being viewed, when there is one. Payments recorded
   * from here are tagged with it so the cost lands on the job rather
   * than only on the project. Absent on project-level usage, where no
   * single estimate is implied. */
  estimateId?: string | null;
  onChanged?: () => void;
}>(function SubAgentTabsPanel({ companyId, projectId, estimateId, onChanged }, ref) {
  const [tab, setTab] = useState<TabKey>("subcontractors");
  const [summary, setSummary] = useState<Record<TabKey, AssignmentSummary>>({
    subcontractors: NONE,
    agents: NONE,
    team: NONE,
    employees: NONE,
  });

  const subPanelRef = useRef<ClearableRef>(null);
  const agentPanelRef = useRef<AgentAssignmentPanelRef>(null);
  const teamPanelRef = useRef<TeamMembersPanelRef>(null);
  const employeePanelRef = useRef<ClearableRef>(null);

  // Stable per-tab callbacks, so a panel's summary effect only fires when its counts change.
  const onSummary = useMemo(
    () => ({
      subcontractors: (s: AssignmentSummary) => setSummary((p) => ({ ...p, subcontractors: s })),
      agents: (s: AssignmentSummary) => setSummary((p) => ({ ...p, agents: s })),
      team: (s: AssignmentSummary) => setSummary((p) => ({ ...p, team: s })),
      employees: (s: AssignmentSummary) => setSummary((p) => ({ ...p, employees: s })),
    }),
    []
  );

  useImperativeHandle(ref, () => ({
    refreshAgents: async () => {
      await agentPanelRef.current?.refresh();
    },
    refreshTeam: async () => {
      await teamPanelRef.current?.refresh();
    },
  }), []);

  return (
    <div className="@container">
      <UnderlineTabs
        label="People on this job"
        tabs={TABS.map((t) => ({ ...t, count: summary[t.key].count }))}
        value={tab}
        onChange={setTab}
        panelId={(key) => `estimate-crew-${key}`}
        className="max-sm:justify-between max-sm:gap-2"
      />

      <div className="mt-4">
        <div id="estimate-crew-subcontractors" role="tabpanel" aria-label="Subs" className={tab === "subcontractors" ? "" : "hidden"}>
          <SubcontractorAssignmentPanel
            ref={subPanelRef}
            companyId={companyId}
            projectId={projectId}
            estimateId={estimateId}
            onChanged={onChanged}
            onSummaryChange={onSummary.subcontractors}
          />
        </div>
        <div id="estimate-crew-agents" role="tabpanel" aria-label="Sales agents" className={tab === "agents" ? "" : "hidden"}>
          <AgentAssignmentPanel
            ref={agentPanelRef}
            companyId={companyId}
            projectId={projectId}
            estimateId={estimateId}
            onChanged={onChanged}
            onSummaryChange={onSummary.agents}
          />
        </div>
        <div id="estimate-crew-team" role="tabpanel" aria-label="Field agents" className={tab === "team" ? "" : "hidden"}>
          {estimateId ? (
            <TeamMembersPanel
              ref={teamPanelRef}
              companyId={companyId}
              estimateId={estimateId}
              projectId={projectId}
              onChanged={onChanged}
              onSummaryChange={onSummary.team}
            />
          ) : (
            <p className="text-sm text-[var(--doc-muted)]">Team assignments require an estimate.</p>
          )}
        </div>
        <div id="estimate-crew-employees" role="tabpanel" aria-label="Employees" className={tab === "employees" ? "" : "hidden"}>
          {estimateId ? (
            <EstimateEmployeesPanel
              ref={employeePanelRef}
              companyId={companyId}
              estimateId={estimateId}
              onChanged={onChanged}
              onSummaryChange={onSummary.employees}
            />
          ) : (
            <p className="text-sm text-[var(--doc-muted)]">Employee assignments require an estimate.</p>
          )}
        </div>
      </div>
    </div>
  );
});
