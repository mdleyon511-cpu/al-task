export const usePathname = () => globalThis.__TEST_PATHNAME__ ?? "/worker";
export const redirect = (to) => { throw new Error("NEXT_REDIRECT:" + to); };
export const useRouter = () => ({ refresh: () => {} });
