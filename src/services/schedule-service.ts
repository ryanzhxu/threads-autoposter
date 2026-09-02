import { randomUUID } from "node:crypto";
import { db, type DatabaseClient } from "../db/database.js";
import { computeNextRun } from "../lib/time.js";
import type { Schedule, ScheduleType, ScheduleWithDraft } from "../types/domain.js";

function mapSchedule(row: Record<string, unknown>): Schedule {
  return {
    id: String(row.id),
    draftId: String(row.draft_id),
    label: String(row.label),
    scheduleType: String(row.schedule_type) as ScheduleType,
    runAt: row.run_at ? String(row.run_at) : null,
    weekdays: String(row.weekdays),
    timeOfDay: String(row.time_of_day),
    timeZone: String(row.time_zone),
    isActive: Number(row.is_active) === 1,
    autoPublish: Number(row.auto_publish) === 1,
    lastRunAt: row.last_run_at ? String(row.last_run_at) : null,
    nextRunAt: String(row.next_run_at),
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at)
  };
}

export class ScheduleService {
  constructor(private readonly database: DatabaseClient = db) {}

  listSchedules(): ScheduleWithDraft[] {
    const rows = this.database
      .prepare(
        `
          SELECT schedules.*, drafts.title AS draft_title
          FROM schedules
          JOIN drafts ON drafts.id = schedules.draft_id
          ORDER BY schedules.next_run_at ASC
        `
      )
      .all() as Array<Record<string, unknown> & { draft_title: string }>;

    return rows.map((row) => ({ ...mapSchedule(row), draftTitle: String(row.draft_title) }));
  }

  createSchedule(input: {
    draftId: string;
    label: string;
    scheduleType: ScheduleType;
    runAt?: string | null;
    weekdays?: string;
    timeOfDay?: string;
    timeZone: string;
    autoPublish: boolean;
  }): Schedule {
    const id = randomUUID();
    const nextRunAt = computeNextRun({
      scheduleType: input.scheduleType,
      runAt: input.runAt,
      weekdays: input.weekdays,
      timeOfDay: input.timeOfDay,
      timeZone: input.timeZone
    });

    this.database.prepare(
      `
        INSERT INTO schedules (
          id, draft_id, label, schedule_type, run_at, weekdays, time_of_day, time_zone,
          is_active, auto_publish, last_run_at, next_run_at, created_at, updated_at
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?, NULL, ?, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
      `
    ).run(
      id,
      input.draftId,
      input.label.trim(),
      input.scheduleType,
      input.runAt ?? null,
      input.weekdays ?? "",
      input.timeOfDay ?? "",
      input.timeZone,
      input.autoPublish ? 1 : 0,
      nextRunAt
    );

    return this.getSchedule(id) as Schedule;
  }

  getSchedule(id: string): Schedule | null {
    const row = this.database.prepare("SELECT * FROM schedules WHERE id = ?").get(id) as Record<string, unknown> | undefined;
    return row ? mapSchedule(row) : null;
  }

  getDueSchedules(nowIso: string): Schedule[] {
    const rows = this.database
      .prepare("SELECT * FROM schedules WHERE is_active = 1 AND next_run_at <= ? ORDER BY next_run_at ASC")
      .all(nowIso) as Record<string, unknown>[];

    return rows.map(mapSchedule);
  }

  markEnqueued(schedule: Schedule, queuedAt: string): void {
    if (schedule.scheduleType === "once") {
      this.database.prepare(
        `
          UPDATE schedules
          SET is_active = 0, last_run_at = ?, updated_at = CURRENT_TIMESTAMP
          WHERE id = ?
        `
      ).run(queuedAt, schedule.id);
      return;
    }

    const nextRunAt = computeNextRun({
      scheduleType: schedule.scheduleType,
      weekdays: schedule.weekdays,
      timeOfDay: schedule.timeOfDay,
      timeZone: schedule.timeZone,
      fromDate: new Date(new Date(queuedAt).getTime() + 60_000).toISOString()
    });

    this.database.prepare(
      `
        UPDATE schedules
        SET last_run_at = ?, next_run_at = ?, updated_at = CURRENT_TIMESTAMP
        WHERE id = ?
      `
    ).run(queuedAt, nextRunAt, schedule.id);
  }

  deleteSchedule(id: string): void {
    this.database.prepare("DELETE FROM schedules WHERE id = ?").run(id);
  }
}
