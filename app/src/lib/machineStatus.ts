import { STATUS, type MachineAccount, type MachineStateAccount } from "@lootcade/sdk";

export interface MachineStatusInfo {
  label: "Draft" | "Live" | "Sold out" | "Ended";
  badge: string | null;
  color: "gray" | "green" | "red" | "amber";
  playable: boolean;
  /** sold out, or past its end date (can be ended → leftovers unlocked) */
  closed: boolean;
}

export function machineStatus(m: MachineAccount, state: MachineStateAccount | null, nowSec = Date.now() / 1000): MachineStatusInfo {
  if (m.status === STATUS.DRAFT) return { label: "Draft", badge: "Draft", color: "gray", playable: false, closed: false };
  if (m.status === STATUS.ENDED) return { label: "Ended", badge: "Ended", color: "gray", playable: false, closed: true };
  const remaining = state ? state.remaining.slice(0, m.prizes.length).reduce((a, b) => a + b, 0) : 1;
  if (state?.soldOut || remaining === 0) return { label: "Sold out", badge: "Sold out", color: "red", playable: false, closed: true };
  if (m.endsAt > 0 && nowSec >= m.endsAt) return { label: "Ended", badge: "Ended", color: "amber", playable: false, closed: true };
  return { label: "Live", badge: null, color: "green", playable: true, closed: false };
}
