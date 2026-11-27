"use client";

import { RouteErrorView } from "@/components/ui/RouteErrorView";

export default function RouteError({ error, retry }: { error: unknown; retry: () => void }) {
  return <RouteErrorView error={error} retry={retry} where="activity" />;
}
