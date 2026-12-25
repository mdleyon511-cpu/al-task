import type { Instrumentation } from "next";

/**
 * The request-error hook can run in both Node.js and Edge builds.
 * The database logger uses Node-only dependencies, so load it only in Node.
 */
export const onRequestError: Instrumentation.onRequestError = async (error, request, context) => {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;

  const { recordRequestError } = await import("./lib/observability/server");
  await recordRequestError(error, request, context);
};
