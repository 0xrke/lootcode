import { LOSE, PROGRAM_ID, statePda, vaultPda, type MachineAccount } from "@lootcade/sdk";
import type { PublicKey } from "@solana/web3.js";
import type { ReactNode } from "react";
import { Icon } from "@/components/ui/icons";
import { TIER_NAMES, TIER_TEXT } from "@/components/ui/primitives";
import { explorerAddr, explorerTx, formatUnits, shortAddr } from "@/lib/format";
import type { PrizeDisplay } from "@/lib/prizes";
import type { PullRecord } from "@/hooks/usePlay";
import { isBox, isClaw, stockNoun } from "./machineMath";

function Ext({ href, children }: { href: string; children: ReactNode }) {
  return (
    <a href={href} target="_blank" rel="noreferrer" className="lnk shrink-0 text-[15px]">
      {children}
      <Icon name="external" />
    </a>
  );
}

function Step({ n, title, sub, link }: { n: number; title: ReactNode; sub: ReactNode; link?: ReactNode }) {
  return (
    <li className="grid min-h-20 grid-cols-[40px_minmax(0,1fr)] items-center gap-x-4 gap-y-1 py-3 sm:grid-cols-[40px_minmax(0,1fr)_auto] [&+li]:border-t [&+li]:border-line">
      <span className="flex h-10 w-10 items-center justify-center rounded-full bg-s2 text-[15px] font-extrabold">{n}</span>
      <p className="min-w-0">
        <b className="block text-base leading-[1.35] font-bold">{title}</b>
        <span className="block text-sm text-tx2">{sub}</span>
      </p>
      {link && <span className="col-start-2 sm:col-start-auto">{link}</span>}
    </li>
  );
}

/**
 * "Proof in every pull": the player's last pull as a 4-step on-chain receipt (paid on L1 → VRF roll in the ER →
 * result picked → loot stays locked in the vault), with the explorer links that exist. Every value comes from the
 * chain or from this tab's own txs; nothing is made up.
 */
export function ProofReceipt({
  machine,
  record,
  prizes,
  player,
  remainingNow,
  decimals,
  symbol,
}: {
  machine: MachineAccount;
  record: PullRecord | null;
  prizes: PrizeDisplay[];
  player: PublicKey | null;
  remainingNow: number;
  decimals: number;
  symbol: string;
}) {
  const vault = vaultPda(machine.address);
  const noun = stockNoun(machine);
  const box = isBox(machine);
  const claw = isClaw(machine);
  return (
    <div>
      <p className="pb-2 text-[15px] font-semibold text-tx2">Your last {claw ? "round" : "pull"}, step by step</p>
      {!record ? (
        <p className="py-6 text-[15px] text-tx2">{claw ? "Play once" : "Pull once"} to see your receipt.</p>
      ) : (
        <ol>
          <Step
            n={1}
            title={`You paid ${formatUnits(machine.price * BigInt(record.credits), decimals)} ${symbol}`}
            sub={
              <>
                {record.credits} credit{record.credits === 1 ? "" : "s"} from <span className="mono">{shortAddr(player)}</span>
                {record.l1Sig ? (
                  <>
                    {" "}
                    · tx <span className="mono">{shortAddr(record.l1Sig)}</span>
                  </>
                ) : (
                  <>
                    {" "}
                    · session <span className="mono">{shortAddr(record.session)}</span>
                  </>
                )}
              </>
            }
            link={<Ext href={record.l1Sig ? explorerTx(record.l1Sig) : explorerAddr(record.session)}>Explorer</Ext>}
          />
          <Step
            n={2}
            title="MagicBlock VRF rolled a number"
            sub={
              <>
                Back in the Ephemeral Rollup in {(record.ms / 1000).toFixed(1)} s, anyone can check it · tx <span className="mono">{shortAddr(record.erSig)}</span>
              </>
            }
            link={<Ext href={explorerTx(record.erSig, "er")}>Verify</Ext>}
          />
          <Step
            n={3}
            title={
              box
                ? record.remainingBefore != null
                  ? `It picked ${record.codes.length} of the ${record.remainingBefore} ${noun} left`
                  : `It picked ${record.codes.length} of the ${noun} left`
                : `It rolled ${record.codes.length} result${record.codes.length === 1 ? "" : "s"} at fixed odds`
            }
            sub={<ResultLine codes={record.codes} prizes={prizes} claw={claw} />}
          />
          <Step
            n={4}
            title={box ? `The other ${remainingNow} stay locked` : "Every prize stays locked"}
            sub={
              <>
                Vault <span className="mono">{shortAddr(vault)}</span> · the creator can&apos;t take them back
              </>
            }
            link={<Ext href={explorerAddr(vault)}>Vault</Ext>}
          />
        </ol>
      )}
      <p className="mt-4 flex flex-wrap gap-x-5 gap-y-1 text-sm text-tx3">
        <span>
          Program{" "}
          <a className="mono text-tx2 underline decoration-tx3/50 underline-offset-[3px]" href={explorerAddr(PROGRAM_ID)} target="_blank" rel="noreferrer">
            {shortAddr(PROGRAM_ID)}
          </a>
        </span>
        <span>
          Live state (ER){" "}
          <a className="mono text-tx2 underline decoration-tx3/50 underline-offset-[3px]" href={explorerAddr(statePda(machine.address), "er")} target="_blank" rel="noreferrer">
            {shortAddr(statePda(machine.address))}
          </a>
        </span>
        {!record && (
          <span>
            Vault{" "}
            <a className="mono text-tx2 underline decoration-tx3/50 underline-offset-[3px]" href={explorerAddr(vault)} target="_blank" rel="noreferrer">
              {shortAddr(vault)}
            </a>
          </span>
        )}
      </p>
    </div>
  );
}

function ResultLine({ codes, prizes, claw }: { codes: number[]; prizes: PrizeDisplay[]; claw: boolean }) {
  const wins = codes.filter((c) => c !== LOSE);
  if (!codes.length) return <>Sold out before it could roll: the credit is refunded on collect</>;
  if (!wins.length) return <>{codes.length > 1 ? "No prizes this time" : claw ? "The claw slipped: no prize" : "Empty capsule: no prize"}</>;
  const shown = wins.slice(0, 3);
  return (
    <>
      {shown.map((c, i) => {
        const p = prizes[c];
        return (
          <span key={i}>
            {i > 0 && ", "}
            <span className={TIER_TEXT[p?.rarity ?? 0]}>
              {TIER_NAMES[p?.rarity ?? 0]} · {p?.label ?? `Prize #${c}`}
            </span>
          </span>
        );
      })}
      {wins.length > 3 && ` +${wins.length - 3} more`}
      {codes.length > 1 && ` (${wins.length} of ${codes.length} won)`}, waiting in the vault until you collect
    </>
  );
}
