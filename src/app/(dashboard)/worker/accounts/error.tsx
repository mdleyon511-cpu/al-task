"use client";

import { ErrorState } from "@/components/phase06/ui";

export default function AccountsError({ reset }: { error: Error; reset: () => void }) {
  return (
    <ErrorState
      title="Accounts could not be loaded"
      message="Something went wrong on our side. Your data is safe. Please try again."
      onRetry={reset}
    />
  );
}
