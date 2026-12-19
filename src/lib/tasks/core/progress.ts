// Worker progress contract and strict API response parser.
// Monetary values stay as integer 1e-8 USD units (BigInt), never floating point.
import { toUnits } from "../../dashboard/core/money.ts";

const UNIT = 100_000_000n;
const TASK_TYPE = "tasks_completed";
const EARNINGS_TYPE = "earnings";

export type TaskMilestoneProgress = {
  id: string;
  code: string;
  name: string;
  description: string | null;
  sortOrder: number;
  current: number;
  threshold: number;
  remaining: number;
  progressPercent: number;
};

export type EarningsMilestoneProgress = {
  id: string;
  code: string;
  name: string;
  description: string | null;
  sortOrder: number;
  currentUnits: bigint;
  thresholdUnits: bigint;
  remainingUnits: bigint;
  progressPercent: number;
};

export type WorkerProgress = {
  totalSubmitted: number;
  approvedTasks: number;
  rejectedTasks: number;
  awaitingReview: number;
  approvalRatePercent: number | null;
  lifetimeEarningsUnits: bigint;
  taskMilestones: TaskMilestoneProgress[];
  earningsMilestones: EarningsMilestoneProgress[];
};

type RecordValue = Record<string, unknown>;

const asRecord = (value: unknown): RecordValue | null =>
  value !== null && typeof value === "object" && !Array.isArray(value)
    ? value as RecordValue
    : null;

const safeCount = (value: unknown): number | null => {
  if (typeof value !== "number" && typeof value !== "string") return null;
  const parsed = typeof value === "string" && value.trim() === "" ? NaN : Number(value);
  return Number.isSafeInteger(parsed) && parsed >= 0 ? parsed : null;
};

const percent = (value: unknown): number | null => {
  if (typeof value !== "number" && typeof value !== "string") return null;
  const parsed = typeof value === "string" && value.trim() === "" ? NaN : Number(value);
  return Number.isFinite(parsed) && parsed >= 0 && parsed <= 100 ? parsed : null;
};

const units = (value: unknown): bigint | null => {
  if (typeof value !== "number" && typeof value !== "string") return null;
  const parsed = toUnits(value);
  return parsed !== null && parsed >= 0n ? parsed : null;
};

const expectedPercent = (current: bigint, threshold: bigint): number => {
  if (threshold <= 0n) return 0;
  const roundedHundredths = (current * 10_000n + threshold / 2n) / threshold;
  return Number(roundedHundredths > 10_000n ? 10_000n : roundedHundredths) / 100;
};

const textField = (value: unknown): string | null =>
  typeof value === "string" && value.trim().length > 0 ? value.trim() : null;

const descriptionField = (value: unknown): string | null =>
  value === null || value === undefined ? null : typeof value === "string" ? value : null;

function parseTaskMilestones(value: unknown, approvedTasks: number): TaskMilestoneProgress[] | null {
  if (!Array.isArray(value)) return null;
  const rows: TaskMilestoneProgress[] = [];
  const codes = new Set<string>();

  for (const item of value) {
    const row = asRecord(item);
    if (!row || row.type !== TASK_TYPE) return null;
    const id = textField(row.id), code = textField(row.code), name = textField(row.name);
    const sortOrder = safeCount(row.sort_order);
    const currentUnits = units(row.current_value);
    const thresholdUnits = units(row.threshold);
    const remainingUnits = units(row.remaining);
    const progressPercent = percent(row.progress_percent);

    if (!id || !code || !name || sortOrder === null || codes.has(code)) return null;
    if (currentUnits === null || thresholdUnits === null || remainingUnits === null || progressPercent === null) return null;
    if (thresholdUnits <= 0n || currentUnits % UNIT !== 0n || thresholdUnits % UNIT !== 0n) return null;
    const expectedRemaining = thresholdUnits > currentUnits ? thresholdUnits - currentUnits : 0n;
    if (remainingUnits !== expectedRemaining || currentUnits !== BigInt(approvedTasks) * UNIT) return null;
    if (progressPercent !== expectedPercent(currentUnits, thresholdUnits)) return null;

    codes.add(code);
    rows.push({
      id, code, name, description: descriptionField(row.description), sortOrder,
      current: Number(currentUnits / UNIT),
      threshold: Number(thresholdUnits / UNIT),
      remaining: Number(remainingUnits / UNIT),
      progressPercent,
    });
  }

  return rows.sort((a, b) => a.sortOrder - b.sortOrder || a.code.localeCompare(b.code));
}

function parseEarningsMilestones(value: unknown, lifetimeEarningsUnits: bigint): EarningsMilestoneProgress[] | null {
  if (!Array.isArray(value)) return null;
  const rows: EarningsMilestoneProgress[] = [];
  const codes = new Set<string>();

  for (const item of value) {
    const row = asRecord(item);
    if (!row || row.type !== EARNINGS_TYPE) return null;
    const id = textField(row.id), code = textField(row.code), name = textField(row.name);
    const sortOrder = safeCount(row.sort_order);
    const currentUnits = units(row.current_value);
    const thresholdUnits = units(row.threshold);
    const remainingUnits = units(row.remaining);
    const progressPercent = percent(row.progress_percent);

    if (!id || !code || !name || sortOrder === null || codes.has(code)) return null;
    if (currentUnits === null || thresholdUnits === null || remainingUnits === null || progressPercent === null) return null;
    if (thresholdUnits <= 0n || currentUnits !== lifetimeEarningsUnits) return null;
    const expectedRemaining = thresholdUnits > currentUnits ? thresholdUnits - currentUnits : 0n;
    if (remainingUnits !== expectedRemaining || progressPercent !== expectedPercent(currentUnits, thresholdUnits)) return null;

    codes.add(code);
    rows.push({
      id, code, name, description: descriptionField(row.description), sortOrder,
      currentUnits, thresholdUnits, remainingUnits, progressPercent,
    });
  }

  return rows.sort((a, b) => a.sortOrder - b.sortOrder || a.code.localeCompare(b.code));
}

/** Returns null for malformed or internally inconsistent RPC data. */
export function toWorkerProgress(value: unknown): WorkerProgress | null {
  const candidate = Array.isArray(value) ? value[0] : value;
  const row = asRecord(candidate);
  if (!row) return null;

  const totalSubmitted = safeCount(row.total_submitted);
  const approvedTasks = safeCount(row.approved_tasks);
  const rejectedTasks = safeCount(row.rejected_tasks);
  const awaitingReview = safeCount(row.awaiting_review);
  const lifetimeEarningsUnits = units(row.lifetime_earnings);

  if (
    totalSubmitted === null || approvedTasks === null || rejectedTasks === null ||
    awaitingReview === null || lifetimeEarningsUnits === null
  ) return null;
  if (approvedTasks + rejectedTasks + awaitingReview !== totalSubmitted) return null;

  let approvalRatePercent: number | null;
  if (totalSubmitted === 0) {
    if (row.approval_rate_percent !== null) return null;
    approvalRatePercent = null;
  } else {
    approvalRatePercent = percent(row.approval_rate_percent);
    const approved = BigInt(approvedTasks);
    const submitted = BigInt(totalSubmitted);
    const roundedHundredths = (approved * 10_000n + submitted / 2n) / submitted;
    const expected = Number(roundedHundredths) / 100;
    if (approvalRatePercent === null || approvalRatePercent !== expected) return null;
  }

  const taskMilestones = parseTaskMilestones(row.task_milestones, approvedTasks);
  const earningsMilestones = parseEarningsMilestones(row.earnings_milestones, lifetimeEarningsUnits);
  if (taskMilestones === null || earningsMilestones === null) return null;

  return {
    totalSubmitted, approvedTasks, rejectedTasks, awaitingReview,
    approvalRatePercent, lifetimeEarningsUnits, taskMilestones, earningsMilestones,
  };
}
