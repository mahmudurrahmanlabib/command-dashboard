import { UserRoundIcon } from "lucide-react";

/** The mark for a personal space that has no logo yet: a person, in the "waiting for you" orange. */
export function PersonalMark({ size }: { size: number }) {
  return (
    <span aria-hidden="true" className="grid shrink-0 place-items-center rounded-full" style={{ width: size, height: size, background: "var(--orange-soft)", color: "var(--orange-tx)" }}>
      <UserRoundIcon className="i" style={{ width: size * 0.5, height: size * 0.5 }} />
    </span>
  );
}
