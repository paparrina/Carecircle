export type WeeklyAssignment = Record<string, string>;

export function assignedMemberForDay(
  weekly: WeeklyAssignment,
  defaultAssignee: string | null,
  day: number
): string | null {
  return (weekly[day] ?? defaultAssignee) || null;
}
