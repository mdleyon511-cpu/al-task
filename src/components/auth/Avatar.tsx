// Neutral initials placeholder. Avatar uploads are deferred until Storage
// policies exist (Phase 02 report, remaining risk 4).
export function Avatar({ name }: { name: string }) {
  const initials = (name.match(/[A-Za-z0-9]/g) ?? ["?"]).slice(0, 2).join("").toUpperCase();
  return (
    <span aria-hidden="true" className="inline-flex h-12 w-12 items-center justify-center rounded-full bg-indigo-100 text-base font-semibold text-indigo-800">
      {initials}
    </span>
  );
}
