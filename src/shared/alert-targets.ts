/** Saved as a service's choice when it alerts nobody; an empty or missing choice means all integrations, later ones too. */
export const NO_ALERTS = 'none';

/** The integrations a service alerts. When all it had chosen were deleted it alerts everywhere again, never nowhere. */
export function alertsTo<T extends { id: string }>(all: T[], choice?: string[]): T[] {
  if (choice?.includes(NO_ALERTS)) return [];
  const chosen = all.filter((n) => choice?.includes(n.id));
  return chosen.length ? chosen : all;
}
