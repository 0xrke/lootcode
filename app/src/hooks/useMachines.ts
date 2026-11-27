"use client";

import { useEffect, useMemo } from "react";
import { PublicKey } from "@solana/web3.js";
import { STATUS, type MachineAccount, type MachineStateAccount } from "@lootcade/sdk";
import { useLootcade } from "./useLootcade";
import { useAsync } from "./useAsync";

export interface MachineWithState {
  machine: MachineAccount;
  state: MachineStateAccount | null;
}

/** All machines (L1 gPA, optionally by creator) + live MachineState (ER first) for LIVE/ENDED machines. */
export function useMachines(opts: { refreshMs?: number; creator?: PublicKey | null } = {}) {
  const client = useLootcade();
  const creator = opts.creator;
  return useAsync(
    creator === null ? null : `machines:${creator?.toBase58() ?? "*"}`,
    async (): Promise<MachineWithState[]> => {
      const machines = await client.fetchAllMachines(creator ? { creator } : undefined);
      // One batched read for all states (a getAccountInfo per machine trips the public RPC rate limit).
      const live = machines.filter((m) => m.status !== STATUS.DRAFT);
      const fetched = await client.fetchMachineStates(live.map((m) => m.address)).catch(() => live.map(() => null));
      const byMachine = new Map(live.map((m, i) => [m.address.toBase58(), fetched[i]]));
      const states = machines.map((m) => byMachine.get(m.address.toBase58()) ?? null);
      return machines
        .map((machine, i) => ({ machine, state: states[i] }))
        .sort((a, b) => Number(b.machine.createdAt) - Number(a.machine.createdAt));
    },
    { refreshMs: opts.refreshMs ?? 30_000 },
  );
}

/** One machine + live state; the state is kept fresh through the ER websocket subscription. */
export function useMachine(address: string | null) {
  const client = useLootcade();
  const key = useMemo(() => {
    if (!address) return null;
    try {
      return new PublicKey(address).toBase58();
    } catch {
      return null;
    }
  }, [address]);

  const q = useAsync(
    key ? `machine:${key}` : null,
    async (): Promise<MachineWithState | null> => {
      const machine = await client.fetchMachine(new PublicKey(key!));
      if (!machine) return null;
      const state = machine.status === STATUS.DRAFT ? null : await client.fetchMachineState(machine.address).catch(() => null);
      return { machine, state };
    },
    { refreshMs: 15_000 },
  );

  const { mutate } = q;
  const live = q.data?.machine.status === STATUS.LIVE;
  useEffect(() => {
    if (!key || !live) return;
    const unsub = client.onMachineStateChange(new PublicKey(key), (state) => {
      mutate((prev) => (prev ? { ...prev, state } : prev));
    });
    return () => unsub();
  }, [client, key, live, mutate]);

  return { ...q, invalidAddress: address !== null && key === null };
}
