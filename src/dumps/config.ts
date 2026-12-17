import type {ReportKind} from "./format";

export const S20_DUMP_THREAD_IDS: Record<ReportKind, string> = {
  usage: "1555478962187018271",
  "playoff-usage": "1555478962187018271",
  salary: "1555478919811964928",
  eligibility: "1555478866716262420",
  "eligibility-lock": "1555478866716262420",
};

export function dumpThreadId(kind: ReportKind): string {
  return S20_DUMP_THREAD_IDS[kind];
}
