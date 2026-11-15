import { useSyncExternalStore } from "react";
let path = "/worker";
const subs = new Set();
export const setPath = (p) => { path = p; subs.forEach((f) => f()); };
export const usePathname = () => useSyncExternalStore((f) => { subs.add(f); return () => { subs.delete(f); }; }, () => path, () => path);
