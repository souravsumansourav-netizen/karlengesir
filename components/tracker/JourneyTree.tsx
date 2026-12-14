"use client";

import { STATUSES, STATUS_COLOUR, type Milestone, type TaskStatus, type TaskTimeline } from "@/lib/tracker/types";

/** What the map needs from a task (a saved task, or the one being edited). */
export interface JourneyTask {
  id: string;
  title: string;
  timeline: TaskTimeline;
  status: TaskStatus;
  milestones: Milestone[];
}
export interface JourneyRoot {
  name: string;
  color: string;
}

/**
 * The mind map. A category (optional root) branches into its tasks; each task
 * runs left to right through its steps like a metro line. Done steps are filled,
 * the line turns green up to them, and the next step to do is ringed.
 * Plain SVG, laid out by hand so it stays light and predictable.
 */

const PAD = 28;
const ROOT_W = 150;
const ROOT_H = 48;
const TASK_W = 200;
const TASK_H = 62;
const ROW = 108;
const STEP_GAP = 136;
const LEAD = 64; // task card → first step

const clip = (s: string, max: number) => (s.length > max ? `${s.slice(0, max - 1)}…` : s);
const shortDate = (iso: string) =>
  new Date(`${iso}T00:00:00`).toLocaleDateString("en-IN", { day: "numeric", month: "short" });

export function treeSize(taskCount: number, maxSteps: number, withRoot: boolean, compact = false) {
  const taskX = withRoot ? PAD + ROOT_W + 84 : PAD;
  // Compact (inside the task form): no task card, the line starts at the first milestone.
  const firstStep = compact ? 64 : taskX + TASK_W + LEAD;
  const width = firstStep + Math.max(0, maxSteps - 1) * STEP_GAP + 96;
  const height = compact ? 92 : PAD * 2 + Math.max(1, taskCount) * ROW - (ROW - TASK_H) + 40;
  return { width, height, taskX, firstStep };
}

export function JourneyTree({
  category,
  tasks,
  onOpenTask,
  onToggleStep,
  onAddStep,
  playKey,
  compact = false,
}: {
  category?: JourneyRoot | null;
  tasks: JourneyTask[];
  onOpenTask?: (id: string) => void;
  onToggleStep: (taskId: string, stepId: string) => void;
  onAddStep?: (taskId: string) => void;
  /** Change it to replay the entrance animation. */
  playKey?: string | number;
  /** One task, no task card: for the task form. */
  compact?: boolean;
}) {
  const maxSteps = Math.max(1, ...tasks.map((t) => t.milestones.length + (onAddStep ? 1 : 0)));
  const { width, height, taskX, firstStep } = treeSize(tasks.length, maxSteps, !!category, compact);
  const rowY = (i: number) => (compact ? 26 : PAD + TASK_H / 2 + i * ROW);
  // Where a row's line starts: the task card's right edge, or the first milestone when compact.
  const lineStart = compact ? firstStep : taskX + TASK_W;
  const rootY = tasks.length ? (rowY(0) + rowY(tasks.length - 1)) / 2 : rowY(0);

  return (
    <svg
      key={playKey}
      className="tv-tree"
      width={width}
      height={height}
      viewBox={`0 0 ${width} ${height}`}
      role="img"
      aria-label={category ? `${category.name}: ${tasks.length} tasks and their milestones` : "Task journey"}
    >
      {/* Root → task branches */}
      {category &&
        tasks.map((t, i) => {
          const y = rowY(i);
          const x0 = PAD + ROOT_W;
          return (
            <path
              key={`b-${t.id}`}
              className="tv-branch tv-draw"
              style={{ ["--d" as string]: `${i * 70}ms`, stroke: STATUS_COLOUR[t.status] }}
              d={`M${x0},${rootY} C${x0 + 52},${rootY} ${taskX - 52},${y} ${taskX},${y}`}
              pathLength={1}
            />
          );
        })}

      {tasks.map((t, i) => {
        const y = rowY(i);
        const base = 120 + i * 70; // stagger, after the branch
        const doneCount = t.milestones.filter((s) => s.done).length;
        const nextIdx = t.milestones.findIndex((s) => !s.done);
        const stepX = (j: number) => firstStep + j * STEP_GAP;
        const statusLabel = STATUSES.find((s) => s.key === t.status)?.label;

        return (
          <g key={t.id} className={`tv-row is-${t.status}`}>
            {/* Track: grey dashed line under everything */}
            {t.milestones.length > 0 && (
              <line className="tv-track" x1={lineStart} y1={y} x2={stepX(t.milestones.length - 1)} y2={y} />
            )}
            {/* Progress: green segments that fill as steps are ticked */}
            {t.milestones.map((s, j) => {
              if (compact && j === 0) return null;
              const x1 = j === 0 ? taskX + TASK_W : stepX(j - 1);
              return (
                <line
                  key={`p-${s.id}`}
                  className="tv-progress"
                  style={{ strokeDashoffset: s.done ? 0 : 1, ["--d" as string]: `${base + 90 + j * 80}ms` }}
                  x1={x1}
                  y1={y}
                  x2={stepX(j)}
                  y2={y}
                  pathLength={1}
                />
              );
            })}
            {!t.milestones.length && !onAddStep && (
              <>
                <line className="tv-track" x1={taskX + TASK_W} y1={y} x2={taskX + TASK_W + 44} y2={y} />
                <text className="tv-nosteps" x={taskX + TASK_W + 54} y={y + 4}>No milestones yet</text>
              </>
            )}

            {/* Task node (a small sticky note, coloured by timeline) */}
            {!compact && <foreignObject x={taskX} y={y - TASK_H / 2} width={TASK_W} height={TASK_H} className="tv-pop" style={{ ["--d" as string]: `${base}ms` }}>
              <button
                type="button"
                className={`tv-node tk-tl--${t.timeline} is-${t.status}`}
                onClick={() => onOpenTask?.(t.id)}
                disabled={!onOpenTask}
                aria-label={`${t.title}, ${statusLabel}${t.milestones.length ? `, ${doneCount} of ${t.milestones.length} milestones done` : ""}${onOpenTask ? ". Open" : ""}`}
              >
                <span className="tv-node__title">{t.title}</span>
                <span className="tv-node__meta">
                  <i style={{ background: STATUS_COLOUR[t.status] }} />
                  {statusLabel}
                  {t.milestones.length > 0 && <b>{doneCount}/{t.milestones.length}</b>}
                </span>
              </button>
            </foreignObject>}

            {/* Steps */}
            {t.milestones.map((s, j) => {
              const cx = stepX(j);
              const state = s.done ? "done" : j === nextIdx ? "next" : "later";
              return (
                <g
                  key={s.id}
                  className={`tv-step is-${state} tv-pop`}
                  style={{ ["--d" as string]: `${base + 140 + j * 80}ms` }}
                  role="button"
                  tabIndex={0}
                  aria-pressed={s.done}
                  aria-label={`${s.title}: ${s.done ? "done, mark not done" : "mark done"}`}
                  onClick={() => onToggleStep(t.id, s.id)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === " ") {
                      e.preventDefault();
                      onToggleStep(t.id, s.id);
                    }
                  }}
                >
                  <circle className="tv-step__hit" cx={cx} cy={y} r={22} />
                  <g key={String(s.done)} className={s.done ? "tv-tick" : undefined} style={{ transformOrigin: `${cx}px ${y}px` }}>
                    <circle className="tv-step__dot" cx={cx} cy={y} r={11} />
                    {s.done && <path className="tv-step__check" d={`M${cx - 4.6},${y + 0.4} l3.2,3.2 l6.2,-6.6`} />}
                    {state === "next" && <circle className="tv-step__core" cx={cx} cy={y} r={4} />}
                  </g>
                  <text className="tv-step__label" x={cx} y={y + 32}>{clip(s.title, 17)}</text>
                  <text className="tv-step__sub" x={cx} y={y + 48}>
                    {s.done && s.done_on ? `✓ ${shortDate(s.done_on)}` : state === "next" ? "Up next" : ""}
                  </text>
                </g>
              );
            })}

            {/* Add a step */}
            {onAddStep && (
              <g
                className="tv-add tv-pop"
                style={{ ["--d" as string]: `${base + 140 + t.milestones.length * 80}ms` }}
                role="button"
                tabIndex={0}
                aria-label={`Add a milestone to ${t.title}`}
                onClick={() => onAddStep(t.id)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    onAddStep(t.id);
                  }
                }}
              >
                {t.milestones.length > 0 ? (
                  <line className="tv-track" x1={stepX(t.milestones.length - 1) + 14} y1={y} x2={stepX(t.milestones.length) - 14} y2={y} />
                ) : (
                  !compact && <line className="tv-track" x1={taskX + TASK_W} y1={y} x2={stepX(0) - 14} y2={y} />
                )}
                <circle className="tv-step__hit" cx={stepX(t.milestones.length)} cy={y} r={22} />
                <circle className="tv-add__dot" cx={stepX(t.milestones.length)} cy={y} r={11} />
                <path className="tv-add__plus" d={`M${stepX(t.milestones.length)},${y - 5} v10 M${stepX(t.milestones.length) - 5},${y} h10`} />
                <text className="tv-step__label is-muted" x={stepX(t.milestones.length)} y={y + 32}>Add milestone</text>
              </g>
            )}
          </g>
        );
      })}

      {/* Category root */}
      {category && (
        <foreignObject x={PAD} y={rootY - ROOT_H / 2} width={ROOT_W} height={ROOT_H} className="tv-pop" style={{ ["--d" as string]: "0ms" }}>
          <div className="tv-root" style={{ ["--cat" as string]: category.color }}>
            <span className="tv-root__dot" />
            <span>{category.name}</span>
          </div>
        </foreignObject>
      )}
    </svg>
  );
}
