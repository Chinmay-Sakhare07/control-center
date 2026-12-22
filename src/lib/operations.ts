import { PROJECTS } from "./config";
import type { SuiteId } from "./runner";
import type { ProjectId } from "./types";

const LOGBASE_REPO = PROJECTS.find((p) => p.id === "logbase")!.repo;

/**
 * Everything the console can fire. The browser only ever sends an operation id; what that id
 * does (which suite, which workflow, which inputs) is fixed here on the server.
 *
 *   check     runs a check suite inside this app, saves the results, sends alerts
 *   workflow  dispatches a GitHub Actions workflow, in the control-center repo unless `repo` says
 *             otherwise (LogBase's own log generator lives in the LogBase repo)
 */
export type Operation =
  | { id: string; group: ProjectId | "infra"; kind: "check"; suite: SuiteId; label: string; does: string }
  | {
      id: string;
      group: ProjectId | "infra";
      kind: "workflow";
      workflow: string;
      /** owner/name; default CONTROL_CENTER_REPO. The token needs Actions: read and write on it. */
      repo?: string;
      inputs?: Record<string, string>;
      label: string;
      does: string;
      /** Changes data in a live app: the button asks for a second press. */
      writes?: boolean;
    };

export const OPERATIONS: Operation[] = [
  { id: "check-medinexus", group: "medinexus", kind: "check", suite: "medinexus", label: "check", does: "Probe the frontend, the API's /health and, through it, the MySQL database" },
  { id: "seed-medinexus", group: "medinexus", kind: "workflow", workflow: "seed-medinexus.yml", inputs: { dry_run: "false" }, writes: true, label: "seed", does: "Register patients, book appointments, and move earlier visits through check-in → vitals → consultation → bill" },
  { id: "seed-medinexus-dry", group: "medinexus", kind: "workflow", workflow: "seed-medinexus.yml", inputs: { dry_run: "true" }, label: "seed --dry-run", does: "Sign in and log what a seed run would create, without writing anything" },

  { id: "check-logbase", group: "logbase", kind: "check", suite: "logbase", label: "check", does: "Probe the frontend, both Fly.io APIs, Neon (via /projects) and Astra (via a log search)" },
  { id: "seed-logbase", group: "logbase", kind: "workflow", repo: LOGBASE_REPO, workflow: "keep-warm.yaml", writes: true, label: "seed", does: "Run LogBase's own Generate and Ship Logs workflow: 30 s of simulated auth, payment and gateway logs, shipped to the ingestion API" },

  { id: "check-duologue", group: "duologue", kind: "check", suite: "duologue", label: "check", does: "Probe the Streamlit app, the Supabase episodes table and the latest MP3" },
  { id: "seed-duologue", group: "duologue", kind: "workflow", workflow: "seed-duologue.yml", inputs: { dry_run: "false" }, writes: true, label: "seed", does: "Run the real pipeline: Groq script → TTS → MP3 → Supabase (takes several minutes)" },
  { id: "seed-duologue-dry", group: "duologue", kind: "workflow", workflow: "seed-duologue.yml", inputs: { dry_run: "true" }, label: "seed --dry-run", does: "Write the script with Groq, skip TTS and the upload" },
  { id: "wake-duologue", group: "duologue", kind: "workflow", workflow: "wake-streamlit.yml", label: "wake", does: "Open the app in a headless browser so Streamlit Cloud wakes it" },

  { id: "check-portfolio", group: "portfolio", kind: "check", suite: "portfolio", label: "check", does: "Load the site and confirm it serves HTML" },

  { id: "check-tls", group: "infra", kind: "check", suite: "tls", label: "check tls", does: "Read the TLS certificate of every watched host and its days to expiry" },
  { id: "check-github", group: "infra", kind: "check", suite: "github", label: "check ci", does: "Read the latest GitHub Actions run of every workflow in all five repos" },
  { id: "monitor", group: "infra", kind: "workflow", workflow: "monitor.yml", label: "monitor", does: "Run the scheduled monitor job now: GitHub calls this site's cron endpoint, as it does every 45 min" },
];

export const operation = (id: string) => OPERATIONS.find((o) => o.id === id);

export interface WorkflowRef {
  repo?: string; // default CONTROL_CENTER_REPO
  file: string;
}

export const workflowKey = (w: WorkflowRef) => `${w.repo ?? ""}:${w.file}`;

/** Every workflow the console can start, once each, in display order. */
export const WORKFLOWS: WorkflowRef[] = [
  ...new Map(
    OPERATIONS.flatMap((o) => (o.kind === "workflow" ? [{ repo: o.repo, file: o.workflow }] : [])).map((w) => [workflowKey(w), w]),
  ).values(),
];

/** "check all": every suite at once, as the monitor runs them. Not an Operation: it has no single suite. */
export const CHECK_ALL = "check-all";

/** The console command for an operation, e.g. "seed medinexus --dry-run". */
export function commandOf(o: Operation): string {
  if (o.kind === "check") return `check ${o.suite === "github" ? "ci" : o.suite}`;
  if (o.label === "monitor") return "monitor";
  const [verb, ...flags] = o.label.split(" ");
  return [verb, o.group, ...flags].join(" ");
}
