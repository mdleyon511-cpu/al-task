import type { Instrumentation } from "next";
import { recordRequestError } from "./src/lib/observability/server";

export const onRequestError: Instrumentation.onRequestError = async (error, request, context) => {
  await recordRequestError(error, request, context);
};
