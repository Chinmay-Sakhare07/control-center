import type { LineTag } from "@/app/console/actions";

/** systemd-style state word. Green is the console's text color, so the word carries the state. */
const TAGS: Record<LineTag, { word: string; className: string; title: string }> = {
  up: { word: "  OK  ", className: "text-crt-hi", title: "Operational" },
  degraded: { word: " WARN ", className: "text-crt-amber", title: "Degraded" },
  down: { word: " FAIL ", className: "text-crt-red", title: "Down" },
  unknown: { word: " ---- ", className: "text-crt-dim", title: "Not checked" },
  info: { word: " INFO ", className: "text-crt-dim", title: "Info" },
  error: { word: " FAIL ", className: "text-crt-red", title: "Error" },
};

export function Tag({ tag }: { tag: LineTag }) {
  const t = TAGS[tag];
  return (
    <span className="whitespace-pre" title={t.title}>
      <span className="text-crt-dim">[</span>
      <span className={t.className}>{t.word}</span>
      <span className="text-crt-dim">]</span>
    </span>
  );
}
