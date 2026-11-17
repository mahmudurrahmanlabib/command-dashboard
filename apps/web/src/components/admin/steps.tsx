/** Numbered explainer steps with a colored number chip (".chip.conn/.rule/.hot"), as in "How things get sorted". */
export function Steps({ children }: { children: React.ReactNode }) {
  return <ol className="m-0 flex list-none flex-col gap-4 p-0">{children}</ol>;
}

export function Step({ n, tone, title, children }: { n: number; tone: "conn" | "rule" | "hot"; title: string; children: React.ReactNode }) {
  return (
    <li className="flex gap-3">
      <span className={`chip ${tone}`} style={{ width: 30, height: 30, padding: 0, justifyContent: "center", flex: "none", fontSize: 13 }} aria-hidden="true">{n}</span>
      <span className="flex flex-col gap-0.5">
        <strong style={{ fontWeight: 600 }}>{title}</strong>
        <span style={{ color: "var(--muted)", fontSize: 13 }}>{children}</span>
      </span>
    </li>
  );
}
