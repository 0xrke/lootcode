"use client";

import { useState } from "react";
import { LogoLockup, LogoMono, LogoSymbol } from "@/components/brand/Logo";
import { Icon } from "@/components/ui/icons";
import {
  Avatar,
  Badge,
  Button,
  Card,
  Empty,
  ErrorNote,
  ExtLink,
  Field,
  Heading,
  LinkButton,
  LiveDot,
  Note,
  Panel,
  Pill,
  ProgressBar,
  Section,
  Seg,
  Skeleton,
  Spinner,
  Stat,
  TierDot,
  TierLabel,
  inputCls,
} from "@/components/ui/primitives";
import { useToasts } from "@/components/ui/Toasts";

/** Dev-only gallery of the design-system primitives (static sample content, not data). */
export default function UiGallery() {
  const [seg, setSeg] = useState("trending");
  const [chip, setChip] = useState("all");
  const toasts = useToasts();
  return (
    <div className="wrap space-y-10 py-10">
      <Heading level={3}>UI kit</Heading>
      <div className="flex flex-wrap items-center gap-6">
        <LogoLockup />
        <span className="text-tx2">
          <LogoMono />
        </span>
        <LogoSymbol size={48} />
      </div>
      <div className="flex flex-wrap items-center gap-4">
        <Button size="lg" arrow>
          Primary lg
        </Button>
        <Button>Primary md</Button>
        <Button variant="secondary">
          <Icon name="wallet" /> Secondary
        </Button>
        <Button variant="ghost">Ghost</Button>
        <Button variant="danger">Danger</Button>
        <Button variant="link">Link</Button>
        <Button loading>Loading</Button>
        <Button disabled>Disabled</Button>
        <Button variant="secondary" size="sm">
          Small
        </Button>
        <LinkButton href="/" variant="link">
          LinkButton
        </LinkButton>
        <Spinner />
      </div>
      <div className="max-w-md">
        <Button size="xl" arrow>
          Pull ×5 · 5 tUSDC
        </Button>
      </div>
      <div className="flex flex-wrap items-center gap-3">
        {(["all", "gacha", "claw"] as const).map((c) => (
          <Pill key={c} on={chip === c} count={c === "all" ? 12 : 6} onClick={() => setChip(c)}>
            {c[0].toUpperCase() + c.slice(1)}
          </Pill>
        ))}
        <Seg
          label="Sort"
          value={seg}
          onChange={setSeg}
          options={[
            { value: "trending", label: "Trending" },
            { value: "new", label: "New" },
            { value: "ev", label: "Best EV" },
          ]}
        />
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <Badge color="hot">Hot</Badge>
        <Badge color="new">New</Badge>
        <Badge color="amber">Almost gone</Badge>
        <Badge color="live">2 playing</Badge>
        <Badge color="sold">Sold out</Badge>
        <Badge color="gray">Draft</Badge>
        <Badge color="error">Expired</Badge>
        <Badge color="hot" overlay>
          Overlay
        </Badge>
        <LiveDot pulse />
        <Avatar />
        {[0, 1, 2, 3].map((t) => (
          <span key={t} className="flex items-center gap-2">
            <TierDot rarity={t} />
            <TierLabel rarity={t} />
          </span>
        ))}
        <span className="text-jackpot d text-2xl font-extrabold">50 tUSDC</span>
      </div>
      <div className="flex flex-wrap gap-10">
        <Stat value="12" label="machines live" />
        <Stat value="1,204" label="pulls" />
        <Stat value="0.91" label="EV" size="lg" />
      </div>
      <div className="grid gap-6 md:grid-cols-2">
        <Section title="Section" actions={<Button variant="link">More</Button>}>
          <div style={{ ["--c" as string]: "#FF4A63" }}>
            <ProgressBar value={142} max={200} />
            <ProgressBar value={60} max={200} size={6} className="mt-4" color="#8E6BFF" />
          </div>
          <div className="mt-6 space-y-4">
            <Field label="Machine name" hint="Up to 32 bytes">
              <input className={inputCls} placeholder="Critter Capsules" />
            </Field>
            <Field label="Currency">
              <select className={inputCls}>
                <option>tUSDC</option>
                <option>SOL</option>
              </select>
            </Field>
          </div>
        </Section>
        <div className="space-y-4">
          <Panel className="p-6">Panel (28)</Panel>
          <Panel size="stage" className="p-6">
            Panel stage (32)
          </Panel>
          <Card className="p-6">Card (24)</Card>
          <ErrorNote>Transaction failed: insufficient funds.</ErrorNote>
          <Note icon="shield-check">Loot escrowed · result in ~0.5 s via MagicBlock VRF</Note>
          <ExtLink href="https://explorer.solana.com" icon>
            Explorer
          </ExtLink>
          <Skeleton className="h-6 w-40" />
          <div className="flex gap-3">
            <Button variant="secondary" size="sm" onClick={() => toasts.push({ kind: "success", title: "Bought 5 credits", link: { href: "#", label: "View tx" } })}>
              Toast
            </Button>
            <Button variant="secondary" size="sm" onClick={() => toasts.push({ kind: "info", title: "You got a Rare!", detail: "Rain Duck", art: "/critters/rain-duck.webp", rarity: 1 })}>
              Win toast
            </Button>
            <Button variant="secondary" size="sm" onClick={() => toasts.push({ kind: "error", title: "Pull failed", detail: "Blockhash expired" })}>
              Error
            </Button>
            <Button variant="secondary" size="sm" onClick={() => toasts.push({ kind: "pending", title: "Confirm in wallet…" })}>
              Pending
            </Button>
          </div>
        </div>
      </div>
      <Empty title="No machines yet" action={<LinkButton href="/create">Create machine</LinkButton>}>
        Be the first to stock one.
      </Empty>
    </div>
  );
}
