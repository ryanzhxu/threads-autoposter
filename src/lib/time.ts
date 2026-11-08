import dayjs from "dayjs";
import timezone from "dayjs/plugin/timezone.js";
import utc from "dayjs/plugin/utc.js";
import type { ScheduleType } from "../types/domain.js";

dayjs.extend(utc);
dayjs.extend(timezone);

export interface NextRunInput {
  scheduleType: ScheduleType;
  runAt?: string | null;
  weekdays?: string;
  timeOfDay?: string;
  timeZone: string;
  fromDate?: string;
}

function withTime(baseIso: string, timeOfDay: string, timeZone: string) {
  const [hour, minute] = (timeOfDay || "09:00").split(":").map(Number);
  return dayjs(baseIso).tz(timeZone).hour(hour || 0).minute(minute || 0).second(0).millisecond(0);
}

export function computeNextRun(input: NextRunInput): string {
  const now = input.fromDate ? dayjs(input.fromDate).tz(input.timeZone) : dayjs().tz(input.timeZone);

  if (input.scheduleType === "once") {
    if (!input.runAt) {
      throw new Error("runAt is required for once schedules");
    }
    return dayjs(input.runAt).tz(input.timeZone).toISOString();
  }

  if (input.scheduleType === "daily") {
    let candidate = withTime(now.toISOString(), input.timeOfDay ?? "09:00", input.timeZone);
    if (!candidate.isAfter(now)) {
      candidate = candidate.add(1, "day");
    }
    return candidate.toISOString();
  }

  if (input.scheduleType === "weekdays") {
    let candidate = withTime(now.toISOString(), input.timeOfDay ?? "09:00", input.timeZone);
    for (let index = 0; index < 8; index += 1) {
      const day = candidate.day();
      if (day >= 1 && day <= 5 && candidate.isAfter(now)) {
        return candidate.toISOString();
      }
      candidate = candidate.add(1, "day").hour(candidate.hour()).minute(candidate.minute());
    }
  }

  const wantedDays = (input.weekdays || "1")
    .split(",")
    .map((value) => Number(value.trim()))
    .filter((value) => Number.isInteger(value) && value >= 0 && value <= 6);

  let candidate = withTime(now.toISOString(), input.timeOfDay ?? "09:00", input.timeZone);
  for (let index = 0; index < 14; index += 1) {
    if (wantedDays.includes(candidate.day()) && candidate.isAfter(now)) {
      return candidate.toISOString();
    }
    candidate = candidate.add(1, "day").hour(candidate.hour()).minute(candidate.minute());
  }

  throw new Error("Could not determine next run");
}

export function formatDateTime(value: string | null, timeZone: string): string {
  if (!value) {
    return "Not set";
  }

  return dayjs(value).tz(timeZone).format("YYYY-MM-DD HH:mm z");
}

export function localDateString(value: string, timeZone: string): string {
  return dayjs(value).tz(timeZone).format("YYYY-MM-DD");
}
