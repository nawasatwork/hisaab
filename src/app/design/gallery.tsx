"use client";

import { useState } from "react";
import { Amount } from "@/components/ui/amount";
import { AvatarStack } from "@/components/ui/avatar-stack";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { EmptyState } from "@/components/ui/empty-state";
import {
  BoltIcon,
  CartIcon,
  CheckIcon,
  CupIcon,
  PencilIcon,
  PlusIcon,
  TrashIcon,
} from "@/components/ui/icons";
import { Input } from "@/components/ui/input";
import { ListRow } from "@/components/ui/list-row";
import { Sheet } from "@/components/ui/sheet";
import { RowSkeleton, Skeleton } from "@/components/ui/skeleton";
import { useToast } from "@/components/ui/toast";
import { Section } from "./foundations";

const MEMBERS = [
  "Ayesha Khan",
  "Bilal Ahmed",
  "Hamza Raza",
  "Zainab Ali",
  "Sana Mirza",
  "Omar Farooq",
];

type Expense = {
  id: number;
  title: string;
  meta: string;
  paisa: number;
  icon: "cart" | "bolt" | "cup";
};

const EXPENSES: Expense[] = [
  { id: 1, title: "Groceries", meta: "Ayesha paid · split 4 ways", paisa: -87_500, icon: "cart" },
  {
    id: 2,
    title: "Electricity bill",
    meta: "You paid · split 4 ways",
    paisa: 1_236_000,
    icon: "bolt",
  },
  {
    id: 3,
    title: "Chai and samosas",
    meta: "Bilal paid · split 3 ways",
    paisa: -21_050,
    icon: "cup",
  },
];

const ICONS = { cart: <CartIcon />, bolt: <BoltIcon />, cup: <CupIcon /> };

function Card({ children, className = "" }: { children: React.ReactNode; className?: string }) {
  return <div className={`rounded-card bg-surface p-5 shadow-card ${className}`}>{children}</div>;
}

function Buttons() {
  const [loading, setLoading] = useState(false);
  return (
    <Card className="flex flex-wrap gap-3">
      <Button leadingIcon={<PlusIcon size={18} />}>Add expense</Button>
      <Button variant="secondary">Settle up</Button>
      <Button variant="ghost">Cancel</Button>
      <Button variant="danger">Delete group</Button>
      <Button
        loading={loading}
        onClick={() => {
          setLoading(true);
          setTimeout(() => setLoading(false), 1600);
        }}
      >
        Save
      </Button>
      <Button disabled>Disabled</Button>
      <Button size="icon" variant="secondary" aria-label="Edit">
        <PencilIcon />
      </Button>
    </Card>
  );
}

function Inputs() {
  const [amount, setAmount] = useState("1,250");
  return (
    <Card className="grid gap-4 sm:grid-cols-2">
      <Input
        label="Amount"
        prefix="Rs"
        inputMode="decimal"
        value={amount}
        onChange={(e) => setAmount(e.target.value)}
        hint="Split equally between 4 people"
      />
      <Input label="What was it for?" placeholder="Groceries, rent, chai…" />
      <Input label="Email" type="email" defaultValue="ayesha@" error="Enter a full email address" />
    </Card>
  );
}

function Balances() {
  const toast = useToast();
  const [balance, setBalance] = useState(1_127_450);
  return (
    <Card>
      <p className="text-sm text-muted">You are owed overall</p>
      <Amount paisa={balance} size="lg" announce className="mt-1" />
      <div className="mt-4 flex flex-wrap gap-2">
        <Button
          variant="secondary"
          onClick={() => {
            const delta = 50_000 + Math.round(Math.random() * 400_000);
            setBalance((b) => b + delta);
            toast({ message: "Hamza added an expense", tone: "positive" });
          }}
        >
          Someone owes you more
        </Button>
        <Button variant="secondary" onClick={() => setBalance((b) => b - 250_000)}>
          You paid Rs 2,500
        </Button>
      </div>
      <p className="mt-3 text-sm text-muted">
        Digits roll to their new value (transform only). With reduced motion they change in place.
      </p>
    </Card>
  );
}

function Rows() {
  const toast = useToast();
  const [rows, setRows] = useState(EXPENSES);
  const [settled, setSettled] = useState<number[]>([]);

  function remove(expense: Expense) {
    setRows((all) => all.filter((r) => r.id !== expense.id));
    toast({
      message: `Deleted “${expense.title}”`,
      action: {
        label: "Undo",
        onAction: () => setRows((all) => [...all, expense].sort((a, b) => a.id - b.id)),
      },
    });
  }

  return (
    <div className="overflow-hidden rounded-card bg-surface shadow-card">
      {rows.length === 0 ? (
        <EmptyState
          title="Nothing here yet"
          body="Expenses you add show up here."
          action={<Button onClick={() => setRows(EXPENSES)}>Bring them back</Button>}
        />
      ) : (
        <ul className="divide-y divide-border">
          {rows.map((e) => (
            <ListRow
              key={e.id}
              leading={
                <span className="grid size-10 place-items-center rounded-control bg-primary-soft text-primary">
                  {ICONS[e.icon]}
                </span>
              }
              title={e.title}
              subtitle={settled.includes(e.id) ? "Settled" : e.meta}
              trailing={<Amount paisa={e.paisa} size="sm" signed />}
              onSelect={() => toast({ message: `Opened “${e.title}”` })}
              actions={[
                {
                  label: "Settle",
                  icon: <CheckIcon />,
                  onAction: () => setSettled((s) => [...s, e.id]),
                },
                {
                  label: "Delete",
                  icon: <TrashIcon />,
                  tone: "danger",
                  onAction: () => remove(e),
                },
              ]}
            />
          ))}
        </ul>
      )}
    </div>
  );
}

function Overlays() {
  const [sheet, setSheet] = useState(false);
  const [dialog, setDialog] = useState(false);
  const toast = useToast();
  return (
    <Card className="flex flex-wrap gap-3">
      <Button variant="secondary" onClick={() => setSheet(true)}>
        Open sheet
      </Button>
      <Button variant="secondary" onClick={() => setDialog(true)}>
        Open dialog
      </Button>
      <Button
        variant="secondary"
        onClick={() => toast({ message: "Saved. Will sync when online." })}
      >
        Show toast
      </Button>

      <Sheet open={sheet} onClose={() => setSheet(false)} title="Add expense">
        <div className="space-y-4">
          <Input label="Amount" prefix="Rs" inputMode="decimal" placeholder="0" />
          <Input label="What was it for?" placeholder="Groceries, rent, chai…" />
          <Button className="w-full" size="lg" onClick={() => setSheet(false)}>
            Save expense
          </Button>
        </div>
      </Sheet>

      <Dialog
        open={dialog}
        onClose={() => setDialog(false)}
        title="Delete this group?"
        description="Everyone loses access to its history. Balances are not settled automatically."
        footer={
          <>
            <Button variant="ghost" onClick={() => setDialog(false)}>
              Keep group
            </Button>
            <Button
              variant="danger"
              onClick={() => {
                setDialog(false);
                toast({ message: "Group deleted", tone: "negative" });
              }}
            >
              Delete
            </Button>
          </>
        }
      />
    </Card>
  );
}

function Loading() {
  return (
    <Card className="space-y-4">
      <Skeleton className="h-10 w-40" />
      <RowSkeleton />
      <RowSkeleton />
    </Card>
  );
}

export function ComponentGallery() {
  return (
    <>
      <Section
        title="Buttons"
        intro="44px minimum targets. Press scales to 97%; a short vibration where supported."
      >
        <Buttons />
      </Section>
      <Section
        title="Inputs"
        intro="Labels always visible. Errors say what to do, and are tied to the field."
      >
        <Inputs />
      </Section>
      <Section title="Amount">
        <Balances />
      </Section>
      <Section title="Avatar stack">
        <Card className="flex flex-wrap items-center gap-6">
          <AvatarStack names={MEMBERS.slice(0, 3)} />
          <AvatarStack names={MEMBERS} />
          <AvatarStack names={MEMBERS} size="sm" max={3} />
        </Card>
      </Section>
      <Section
        title="List rows"
        intro="Swipe left for actions, or focus a row with the keyboard to reveal them. Esc closes."
      >
        <Rows />
      </Section>
      <Section
        title="Sheet, dialog, toast"
        intro="Native <dialog>: focus is trapped and returned for free. Drag the sheet down to dismiss."
      >
        <Overlays />
      </Section>
      <Section title="Empty state">
        <Card>
          <EmptyState
            title="No groups yet"
            body="Make one for your flat, a trip, or the office chai fund."
            action={<Button leadingIcon={<PlusIcon size={18} />}>New group</Button>}
          />
        </Card>
      </Section>
      <Section title="Loading">
        <Loading />
      </Section>
    </>
  );
}
