export function Avatar({
  name,
  avatarUrl,
  size = "md",
}: {
  name: string;
  avatarUrl?: string | null;
  size?: "md" | "lg";
}) {
  const initials = (name.match(/[A-Za-z0-9]/g) ?? ["?"]).slice(0, 2).join("").toUpperCase();
  const dimension = size === "lg" ? 72 : 48;
  const className = size === "lg"
    ? "relative inline-flex h-[72px] w-[72px] shrink-0 items-center justify-center overflow-hidden rounded-full bg-indigo-100 text-xl font-semibold text-indigo-800 ring-4 ring-white shadow-sm"
    : "relative inline-flex h-12 w-12 shrink-0 items-center justify-center overflow-hidden rounded-full bg-indigo-100 text-base font-semibold text-indigo-800";
  return (
    <span className={className} aria-hidden={avatarUrl ? undefined : true}>
      {avatarUrl ? (
        // A signed Supabase URL is already optimized for direct delivery; avoid
        // the Next image optimizer so private signed URLs are not rewritten.
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={avatarUrl}
          alt={`${name}'s profile picture`}
          width={dimension}
          height={dimension}
          loading="lazy"
          decoding="async"
          className="h-full w-full object-cover"
        />
      ) : initials}
    </span>
  );
}
