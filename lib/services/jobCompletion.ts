/**
 * Completing a JOB (one estimate), and keeping its project's status in
 * step. Owner decisions, Dec 17 2026:
 *
 *   1. A job is complete when the field agent taps Done and the office
 *      confirms. Pay is earned at that point; the invoice follows
 *      separately (no "invoice must be paid" gate).
 *   2. One project per signed estimate. Completing one job must not
 *      touch any other.
 *
 * So completion is stored on the estimate (job_completed_at, read by
 * isJobComplete) and the project only follows: it moves to `completed`
 * when EVERY live estimate in it is complete, and back to `in_progress`
 * when one of them is reopened. Project status never decides pay.
 */
import type { UUID } from "./types";
import type { Estimate, EstimateService } from "./estimateService";
import type { ProjectService } from "./projectService";
import { isJobComplete } from "./financialCalculations";

export interface JobCompletionDeps {
  estimateService: Pick<EstimateService, "getById" | "listForProject" | "markJobComplete" | "undoJobComplete">;
  projectService: Pick<ProjectService, "getById" | "changeStatus">;
}

export interface JobCompletionResult {
  estimate: Estimate;
  /** Set when the project status could not follow. The job itself is
   * complete (or reopened) either way. */
  projectNote: string | null;
}

/** Walk a project forward to `completed` through the legal transitions
 * (draft → active → in_progress → completed). Best effort. */
async function moveProjectToCompleted(projectService: JobCompletionDeps["projectService"], projectId: UUID): Promise<string | null> {
  const path: Record<string, string> = { draft: "active", active: "in_progress", on_hold: "in_progress", in_progress: "completed" };
  for (let i = 0; i < 4; i += 1) {
    const project = await projectService.getById(projectId);
    if (!project) return null;
    if (project.status === "completed" || project.status === "archived") return null;
    const next = path[project.status];
    if (!next) return null; // cancelled: leave it
    const result = await projectService.changeStatus(projectId, next as never);
    if (!result.valid) return result.issues.map((x) => x.message).join("; ");
  }
  return null;
}

export async function completeJob(deps: JobCompletionDeps, estimateId: UUID): Promise<JobCompletionResult> {
  const estimate = await deps.estimateService.markJobComplete(estimateId);
  let projectNote: string | null = null;
  try {
    const siblings = await deps.estimateService.listForProject(estimate.projectId);
    const allDone = siblings
      .filter((e) => !e.deletedAt)
      .every((e) => (e.id === estimate.id ? true : isJobComplete(e)));
    if (allDone) projectNote = await moveProjectToCompleted(deps.projectService, estimate.projectId);
  } catch (err) {
    projectNote = err instanceof Error ? err.message : "Project status could not be updated.";
  }
  return { estimate, projectNote };
}

export async function reopenJob(deps: JobCompletionDeps, estimateId: UUID): Promise<JobCompletionResult> {
  const estimate = await deps.estimateService.undoJobComplete(estimateId);
  let projectNote: string | null = null;
  try {
    const project = await deps.projectService.getById(estimate.projectId);
    if (project?.status === "completed") {
      const result = await deps.projectService.changeStatus(project.id, "in_progress");
      if (!result.valid) projectNote = result.issues.map((x) => x.message).join("; ");
    }
  } catch (err) {
    projectNote = err instanceof Error ? err.message : "Project status could not be updated.";
  }
  return { estimate, projectNote };
}
