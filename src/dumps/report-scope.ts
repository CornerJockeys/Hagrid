export type ReportDivision = "FL" | "AL" | "CL" | "ML";

const REPORT_DIVISIONS: ReportDivision[] = ["FL", "AL", "CL", "ML"];

export function reportDivisions(division: ReportDivision | null): ReportDivision[] {
  return division ? [division] : [...REPORT_DIVISIONS];
}

export function reportPostTarget(
  division: ReportDivision | null,
  channelId: string | undefined,
  reportThreadId: string,
): {kind: "channel" | "thread"; id: string} | null {
  if (division) {
    return channelId ? {kind: "channel", id: channelId} : null;
  }
  return {kind: "thread", id: reportThreadId};
}
