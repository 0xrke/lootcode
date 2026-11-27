"use client";

import { useParams } from "next/navigation";
import { MachineView } from "@/components/machine/MachineView";

export default function MachinePage() {
  const { address } = useParams<{ address: string }>();
  return <MachineView address={address} />;
}
