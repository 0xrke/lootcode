import type { Metadata } from "next";
import { ActivityView } from "@/components/activity/ActivityView";

export const metadata: Metadata = { title: "Activity", description: "Every capsule popped across the lootcade arcade, read live from the chain." };

export default function ActivityPage() {
  return <ActivityView />;
}
