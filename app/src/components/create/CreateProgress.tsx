import { Button, ExtLink, Spinner } from "@/components/ui/primitives";
import { Icon } from "@/components/ui/icons";
import { explorerTx } from "@/lib/format";

export type StepStatus = "waiting" | "signing" | "done" | "failed";

export interface ProgressStep {
  label: string;
  status: StepStatus;
  sig?: string;
  error?: string;
}

const STATUS_TEXT: Record<StepStatus, string> = { waiting: "Waiting", signing: "Confirm in wallet / sending…", done: "Done", failed: "Failed" };

export function CreateProgress({ steps, onRetry, running }: { steps: ProgressStep[]; onRetry: () => void; running: boolean }) {
  const failed = steps.some((s) => s.status === "failed");
  return (
    <div className="mt-5 rounded-card bg-s2 p-4 sm:p-5">
      <p className="text-base font-bold">{failed && !running ? "One step didn't go through" : running ? "Launching your machine…" : "Launch"}</p>
      <ol className="mt-2">
        {steps.map((s, i) => (
          <li key={i} className="grid grid-cols-[32px_1fr_auto] items-center gap-3 border-line py-2.5 [&+li]:border-t">
            <span
              className={`flex h-8 w-8 items-center justify-center rounded-full text-[13px] font-extrabold ${
                s.status === "done" ? "bg-[#2E2645] text-success" : s.status === "failed" ? "bg-s3 text-error" : s.status === "signing" ? "bg-tx text-on-light" : "bg-s3 text-tx3"
              }`}
              aria-label={STATUS_TEXT[s.status]}
            >
              {s.status === "done" ? <Icon name="check" className="h-4 w-4" /> : s.status === "failed" ? <Icon name="close" className="h-4 w-4" /> : s.status === "signing" ? <Spinner className="h-4 w-4" /> : i + 1}
            </span>
            <span className={`min-w-0 text-[15px] ${s.status === "waiting" ? "text-tx3" : "font-semibold text-tx"}`}>{s.label}</span>
            {s.sig ? (
              <ExtLink href={explorerTx(s.sig)} icon className="text-sm">
                tx
              </ExtLink>
            ) : (
              <span />
            )}
            {s.error && <span className="col-span-2 col-start-2 text-[13px] break-words text-error">{s.error}</span>}
          </li>
        ))}
      </ol>
      {failed && !running && (
        <Button variant="secondary" className="mt-3 w-full" onClick={onRetry}>
          <Icon name="refresh" className="h-[18px] w-[18px]" />
          Retry failed step
        </Button>
      )}
    </div>
  );
}
