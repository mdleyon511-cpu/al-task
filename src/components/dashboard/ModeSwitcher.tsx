import Link from "next/link";
import { MODE_HOME, MODE_LABEL, switchableModes, type Mode } from "@/lib/dashboard/core/modes";

/**
 * Worker / Advertiser switch. `held` comes from the server-side user_roles lookup,
 * so only authorised modes are offered. Switching is ordinary navigation to a fixed
 * path: the session cookie is untouched and no role value is ever submitted.
 * The destination page re-validates the role on the server.
 */
export function ModeSwitcher({ current, held }: { current: Mode; held: readonly Mode[] }) {
  const modes = switchableModes(held);
  if (modes.length < 2) {
    return <p className="flex min-h-11 items-center rounded-lg bg-slate-100 px-3 py-2 text-sm font-medium text-slate-700">{MODE_LABEL[current]} mode</p>;
  }
  return (
    <nav aria-label="Switch mode">
      <ul className="grid grid-cols-2 gap-1 rounded-lg bg-slate-100 p-1">
        {modes.map((m) => {
          const on = m === current;
          return (
            <li key={m}>
              <Link href={MODE_HOME[m]} aria-current={on ? "page" : undefined} className={`flex min-h-11 items-center justify-center rounded-md px-3 py-1.5 text-center text-sm font-semibold focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-600 ${on ? "bg-white text-indigo-800 shadow-sm" : "text-slate-600 hover:text-slate-900"}`}>
                {MODE_LABEL[m]}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
