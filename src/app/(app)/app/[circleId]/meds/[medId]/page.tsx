import { getMembers } from "@/lib/circle/queries";
import { assignedMemberForDay } from "@/lib/meds/weekly-assignment";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";
import { Pencil } from "lucide-react";
import { createClient } from "@/lib/supabase/server";
import { lastNDates, madridToUTC, weekdayInCircleTZ } from "@/lib/dates";
import { Card, CardTitle } from "@/components/ui/card";
import { MedAdminButtons } from "@/components/meds/med-admin-buttons";
import { cn } from "@/lib/utils";

export default async function MedDetailPage({
  params
}: {
  params: Promise<{ circleId: string; medId: string }>;
}) {
  const { circleId, medId } = await params;
  const t = await getTranslations("meds");
  const locale = await getLocale();
  const supabase = await createClient();

  const [{ data: med }, { data: membership }, members] = await Promise.all([
    supabase
      .from("medications")
      .select(
        "id, name, dosage, instructions, active, archived_at, created_at, assigned_to, assigned_by_weekday, medication_schedules(id, time_of_day, days_of_week, effective_at, retired_at)"
      )
      .eq("id", medId)
      .eq("circle_id", circleId)
      .maybeSingle(),
    supabase.auth.getUser().then(({ data: { user } }) =>
      supabase
        .from("circle_members")
        .select("role")
        .eq("circle_id", circleId)
        .eq("user_id", user?.id ?? "")
        .maybeSingle()
    ),
    getMembers(circleId)
  ]);
  if (!med) notFound();
  const canEdit =
    membership?.role === "coordinator" || membership?.role === "member";

  const days7 = lastNDates(7);
  const [{ data: logs, error: logsError }, { data: corrections, error: correctionsError }] =
    await Promise.all([
      supabase.from("medication_logs").select("due_date, status, schedule_id")
        .eq("medication_id", medId).gte("due_date", days7[0]),
      supabase.from("medication_log_corrections")
        .select("id, due_date, previous_status, corrected_status, corrected_at")
        .eq("circle_id", circleId).eq("medication_id", medId)
        .order("corrected_at", { ascending: false }).limit(20)
    ]);
  if (logsError || correctionsError) throw new Error("Could not read medication history");
  const correctionStatus = (status: string | null) => {
    if (status === "taken") return t("correctionTaken");
    if (status === "skipped") return t("correctionSkipped");
    if (status === "missed") return t("correctionMissed");
    return t("correctionUndone");
  };

  const versions = med.medication_schedules ?? [];
  const schedules = versions.filter((schedule) => !schedule.retired_at);
  const form = await getTranslations("meds.form");
  const dayInitials = form("dayInitials").split(",");
  const dayNames = form("dayNames").split(",");
  const scheduleDays = [...new Set(schedules.flatMap((schedule) => schedule.days_of_week as number[]))].sort();
  const memberNames = new Map(members.map(({ id, name }) => [id, name]));

  // Adherencia por día: verde = todas registradas, ámbar = parcial, gris = ninguna/sin tomas
  const dots = days7.map((date) => {
    const wd = weekdayInCircleTZ(date);
    const recorded = (logs ?? []).filter((log) => log.due_date === date);
    const dueCount = versions.filter((schedule) => {
      if (recorded.some((log) => log.schedule_id === schedule.id)) return true;
      if (!(schedule.days_of_week as number[]).includes(wd)) return false;
      const due = Date.parse(madridToUTC(date, schedule.time_of_day.slice(0, 5)));
      return due >= Date.parse(schedule.effective_at ?? med.created_at)
        && (!schedule.retired_at || due < Date.parse(schedule.retired_at))
        && (!med.archived_at || due < Date.parse(med.archived_at));
    }).length;
    const dayLogs = recorded.filter((log) => log.status === "taken").length;
    return {
      date,
      state:
        dueCount === 0
          ? "none"
          : dayLogs >= dueCount
            ? "full"
            : dayLogs > 0
              ? "partial"
              : "empty"
    };
  });

  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold text-ink">
            {med.name}
            {!med.active && (
              <span className="ml-2 rounded-full bg-line px-2 py-0.5 align-middle text-[13px] font-medium text-ink-secondary">
                {t(med.archived_at ? "archived" : "inactive")}
              </span>
            )}
          </h1>
          <p className="mt-0.5 text-lg text-ink-secondary">{med.dosage}</p>
          {med.instructions && (
            <p className="mt-1 text-[16px] text-ink-secondary">
              {med.instructions}
            </p>
          )}
        </div>
        {canEdit && !med.archived_at && (
          <Link
            href={`/app/${circleId}/meds/${medId}/edit`}
            className="flex min-h-touch items-center gap-1.5 rounded-md bg-primary-soft px-3.5 text-[15px] font-semibold text-primary-dark"
          >
            <Pencil size={18} /> {t("edit")}
          </Link>
        )}
      </div>

      {scheduleDays.length > 0 && (
        <Card>
          <h2 className="font-semibold">{form("weeklyTitle")}</h2>
          <dl className="mt-2 grid gap-2 sm:grid-cols-2">
            {scheduleDays.map((day) => {
              const person = assignedMemberForDay(med.assigned_by_weekday, med.assigned_to, day);
              return (
                <div key={day} className="rounded-md bg-primary-soft px-3 py-2">
                  <dt className="text-sm font-semibold">{dayNames[day - 1]}</dt>
                  <dd className="break-words text-sm text-ink-secondary">{memberNames.get(person ?? "") || form("nobody")}</dd>
                </div>
              );
            })}
          </dl>
        </Card>
      )}

      <Card>
        <CardTitle>{t("schedules")}</CardTitle>
        <ul className="mt-2 flex flex-col gap-2">
          {schedules
            .sort((a, b) =>
              (a.time_of_day as string).localeCompare(b.time_of_day as string)
            )
            .map((s) => {
              const days = s.days_of_week as number[];
              return (
                <li key={s.id} className="flex items-center justify-between">
                  <span className="text-xl font-bold text-ink">
                    {(s.time_of_day as string).slice(0, 5)}
                  </span>
                  <span className="text-[15px] text-ink-secondary">
                    {days.length === 7
                      ? t("everyDay")
                      : days.map((d) => dayInitials[d - 1]).join(" · ")}
                  </span>
                </li>
              );
            })}
        </ul>
      </Card>

      <Card>
        <CardTitle>{t("history7")}</CardTitle>
        <div className="mt-3 flex justify-between">
          {dots.map(({ date, state }) => (
            <div key={date} className="flex flex-col items-center gap-1.5">
              <span
                className={cn(
                  "h-8 w-8 rounded-full",
                  state === "full" && "bg-success",
                  state === "partial" && "bg-warning",
                  state === "empty" && "border-2 border-line bg-surface",
                  state === "none" && "bg-line/50"
                )}
                title={date}
              />
              <span className="text-[12px] text-ink-secondary">
                {new Intl.DateTimeFormat(locale, {
                  weekday: "short",
                  timeZone: "Europe/Madrid"
                })
                  .format(new Date(`${date}T12:00:00`))
                  .slice(0, 2)}
              </span>
            </div>
          ))}
        </div>
      </Card>

      {!!corrections?.length && (
        <Card>
          <CardTitle>{t("correctionHistory")}</CardTitle>
          <ul className="mt-2 divide-y divide-line">
            {corrections.map((entry) => (
              <li key={entry.id} className="py-2 text-sm">
                <div>{t("correctionChange", {
                  date: entry.due_date,
                  before: correctionStatus(entry.previous_status),
                  after: correctionStatus(entry.corrected_status)
                })}</div>
                <time dateTime={entry.corrected_at} className="text-ink-secondary">
                  {new Intl.DateTimeFormat(locale, {
                    timeZone: "Europe/Madrid", dateStyle: "short", timeStyle: "short"
                  }).format(new Date(entry.corrected_at))}
                </time>
              </li>
            ))}
          </ul>
        </Card>
      )}

      {canEdit && !med.archived_at && (
        <MedAdminButtons
          circleId={circleId}
          medicationId={medId}
          active={med.active}
        />
      )}
    </div>
  );
}
