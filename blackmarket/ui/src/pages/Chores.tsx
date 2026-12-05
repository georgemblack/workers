import { Button, DropdownMenu, Empty, Input, Text } from "@cloudflare/kumo";
import {
  BroomIcon,
  DotsThreeIcon,
  PencilSimpleIcon,
  PlusIcon,
  TrashIcon,
} from "@phosphor-icons/react";
import { useQuery } from "@tanstack/react-query";
import { Link as RouterLink } from "@tanstack/react-router";
import { useState } from "react";
import type { Chore, ChoreLog, KidSummary } from "../../../src/shared/api";
import { api, keys } from "../api";
import {
  Card,
  ConfirmDialog,
  FormDialog,
  KidSelect,
  Loading,
  PageHeader,
  errorMessage,
  toasts,
} from "../components/shared";
import { day, tokens, wholeNumber } from "../format";

export function Chores() {
  const chores = useQuery({ queryKey: keys.chores, queryFn: api.chores });
  const kids = useQuery({ queryKey: keys.kids, queryFn: api.kids });
  const [adding, setAdding] = useState(false);
  const [oneOff, setOneOff] = useState(false);

  if (!chores.data || !kids.data) {
    return (
      <>
        <PageHeader title="Chores" />
        <Loading error={chores.error ?? kids.error} />
      </>
    );
  }
  const kidList = kids.data.kids;

  return (
    <>
      <PageHeader
        title="Chores"
        action={
          <Button
            size="sm"
            icon={PlusIcon}
            onClick={() => setOneOff(true)}
            disabled={kidList.length === 0}
          >
            One-off
          </Button>
        }
      />
      {kidList.length === 0 && (
        <Text variant="secondary">
          <RouterLink to="/more/kids" className="text-kumo-link">
            Add a kid
          </RouterLink>{" "}
          before logging chores.
        </Text>
      )}
      <Card
        title="Catalog"
        action={
          <Button size="sm" variant="ghost" icon={PlusIcon} onClick={() => setAdding(true)}>
            Add chore
          </Button>
        }
      >
        {chores.data.chores.length === 0 ? (
          <Empty
            icon={<BroomIcon size={32} />}
            title="Add your first chore"
            description="Give each chore a price. Then one tap logs it for a kid."
          />
        ) : (
          <ul className="grid divide-y divide-kumo-hairline">
            {chores.data.chores.map((chore) => (
              <CatalogRow key={chore.id} chore={chore} kids={kidList} />
            ))}
          </ul>
        )}
      </Card>
      <UnpaidCard logs={chores.data.unpaid} />
      <ChoreDialog open={adding} onClose={() => setAdding(false)} />
      <OneOffDialog open={oneOff} kids={kidList} onClose={() => setOneOff(false)} />
    </>
  );
}

// A chore in the catalog, with a button per kid that logs it for them.
function CatalogRow({ chore, kids }: { chore: Chore; kids: Array<KidSummary> }) {
  const [busy, setBusy] = useState<number | null>(null);
  const [editing, setEditing] = useState(false);
  const [deleting, setDeleting] = useState(false);

  async function log(kid: KidSummary) {
    setBusy(kid.id);
    try {
      await api.logChore({ kid_id: kid.id, chore_id: chore.id });
      toasts.add({
        title: `${kid.name}: ${chore.name}`,
        description: `${tokens(chore.pay)} on the next paycheck.`,
        variant: "success",
      });
    } catch (error) {
      toasts.add({
        title: "Couldn't log that",
        description: errorMessage(error),
        variant: "error",
      });
    } finally {
      setBusy(null);
    }
  }

  return (
    <li className="grid gap-2 py-3 first:pt-0 last:pb-0">
      <div className="flex items-center justify-between gap-3">
        <span className="font-medium">{chore.name}</span>
        <span className="flex items-center gap-1">
          <span className="tabular text-sm text-kumo-subtle">{tokens(chore.pay)}</span>
          <DropdownMenu>
            <DropdownMenu.Trigger
              render={(props) => (
                <Button
                  {...props}
                  variant="ghost"
                  size="sm"
                  shape="square"
                  aria-label={`Options for ${chore.name}`}
                >
                  <DotsThreeIcon size={18} />
                </Button>
              )}
            />
            <DropdownMenu.Content>
              <DropdownMenu.Item icon={PencilSimpleIcon} onClick={() => setEditing(true)}>
                Edit
              </DropdownMenu.Item>
              <DropdownMenu.Item
                icon={TrashIcon}
                variant="danger"
                onClick={() => setDeleting(true)}
              >
                Remove from catalog
              </DropdownMenu.Item>
            </DropdownMenu.Content>
          </DropdownMenu>
        </span>
      </div>
      {kids.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {kids.map((kid) => (
            <Button key={kid.id} size="sm" loading={busy === kid.id} onClick={() => void log(kid)}>
              {kid.name} did it
            </Button>
          ))}
        </div>
      )}
      <ChoreDialog open={editing} chore={chore} onClose={() => setEditing(false)} />
      <ConfirmDialog
        open={deleting}
        title={`Remove "${chore.name}"?`}
        description="It comes out of the catalog. Chores already logged keep their pay."
        confirmLabel="Remove"
        destructive
        onConfirm={() => api.deleteChore(chore.id)}
        onClose={() => setDeleting(false)}
      />
    </li>
  );
}

// Adds a chore to the catalog, or edits one.
function ChoreDialog({
  open,
  chore,
  onClose,
}: {
  open: boolean;
  chore?: Chore;
  onClose: () => void;
}) {
  const [name, setName] = useState(chore?.name ?? "");
  const [pay, setPay] = useState(chore ? String(chore.pay) : "");
  const [wasOpen, setWasOpen] = useState(open);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) {
      setName(chore?.name ?? "");
      setPay(chore ? String(chore.pay) : "");
    }
  }

  return (
    <FormDialog
      open={open}
      title={chore ? "Edit chore" : "Add a chore"}
      submitLabel={chore ? "Save" : "Add"}
      onClose={onClose}
      onSubmit={async () => {
        const amount = wholeNumber(pay);
        if (!name.trim() || amount === null || amount < 0) {
          throw new Error("Enter a name and a whole number of tokens.");
        }
        await (chore
          ? api.updateChore(chore.id, { name, pay: amount })
          : api.addChore({ name, pay: amount }));
      }}
    >
      <Input
        label="Chore"
        value={name}
        onChange={(e) => setName(e.target.value)}
        placeholder="Unload the dishwasher"
      />
      <Input
        label="Pays (tokens)"
        inputMode="numeric"
        value={pay}
        onChange={(e) => setPay(e.target.value)}
        placeholder="10"
      />
    </FormDialog>
  );
}

// Logs a chore that isn't in the catalog.
function OneOffDialog({
  open,
  kids,
  onClose,
}: {
  open: boolean;
  kids: Array<KidSummary>;
  onClose: () => void;
}) {
  const [kidId, setKidId] = useState<number | null>(null);
  const [description, setDescription] = useState("");
  const [pay, setPay] = useState("");

  return (
    <FormDialog
      open={open}
      title="Log a one-off chore"
      submitLabel="Log it"
      onClose={onClose}
      onSubmit={async () => {
        const amount = wholeNumber(pay);
        if (kidId === null || !description.trim() || amount === null || amount < 0) {
          throw new Error("Choose a kid, describe the chore, and enter a whole number of tokens.");
        }
        const log = await api.logChore({ kid_id: kidId, description, tokens: amount });
        toasts.add({
          title: `${log.kid_name}: ${log.description}`,
          description: `${tokens(log.tokens)} on the next paycheck.`,
          variant: "success",
        });
        setDescription("");
        setPay("");
      }}
    >
      <KidSelect kids={kids} value={kidId} onChange={setKidId} />
      <Input
        label="What they did"
        value={description}
        onChange={(e) => setDescription(e.target.value)}
        placeholder="Raked the leaves"
      />
      <Input
        label="Pays (tokens)"
        inputMode="numeric"
        value={pay}
        onChange={(e) => setPay(e.target.value)}
        placeholder="25"
      />
    </FormDialog>
  );
}

// Chores logged since the last paycheck. They can be changed until payday.
function UnpaidCard({ logs }: { logs: Array<ChoreLog> }) {
  const byKid = new Map<number, Array<ChoreLog>>();
  for (const log of logs) {
    byKid.set(log.kid_id, [...(byKid.get(log.kid_id) ?? []), log]);
  }
  return (
    <Card title="This pay period">
      {logs.length === 0 ? (
        <Text variant="secondary">Nothing logged since the last paycheck.</Text>
      ) : (
        [...byKid.entries()].map(([kidId, kidLogs]) => (
          <div key={kidId} className="grid gap-1">
            <div className="flex justify-between gap-3">
              <span className="font-medium">{kidLogs[0].kid_name}</span>
              <span className="tabular text-sm text-kumo-subtle">
                {tokens(kidLogs.reduce((sum, l) => sum + l.tokens, 0))}
              </span>
            </div>
            <ul className="grid divide-y divide-kumo-hairline">
              {kidLogs.map((log) => (
                <LogRow key={log.id} log={log} />
              ))}
            </ul>
          </div>
        ))
      )}
    </Card>
  );
}

export function LogRow({ log }: { log: ChoreLog }) {
  const [editing, setEditing] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [description, setDescription] = useState(log.description);
  const [pay, setPay] = useState(String(log.tokens));

  return (
    <li className="flex items-center justify-between gap-3 py-1.5">
      <span className="grid min-w-0">
        <span className="truncate">{log.description}</span>
        <span className="text-xs text-kumo-subtle">{day(log.created_at)}</span>
      </span>
      <span className="flex shrink-0 items-center gap-1">
        <span className="tabular text-sm">{log.tokens}</span>
        <Button
          variant="ghost"
          size="sm"
          shape="square"
          aria-label="Edit"
          onClick={() => {
            setDescription(log.description);
            setPay(String(log.tokens));
            setEditing(true);
          }}
        >
          <PencilSimpleIcon size={16} />
        </Button>
        <Button
          variant="ghost"
          size="sm"
          shape="square"
          aria-label="Delete"
          onClick={() => setDeleting(true)}
        >
          <TrashIcon size={16} />
        </Button>
      </span>
      <FormDialog
        open={editing}
        title="Edit logged chore"
        submitLabel="Save"
        onClose={() => setEditing(false)}
        onSubmit={async () => {
          const amount = wholeNumber(pay);
          if (!description.trim() || amount === null || amount < 0) {
            throw new Error("Enter a description and a whole number of tokens.");
          }
          await api.updateChoreLog(log.id, { description, tokens: amount });
        }}
      >
        <Input
          label="What they did"
          value={description}
          onChange={(e) => setDescription(e.target.value)}
        />
        <Input
          label="Pays (tokens)"
          inputMode="numeric"
          value={pay}
          onChange={(e) => setPay(e.target.value)}
        />
      </FormDialog>
      <ConfirmDialog
        open={deleting}
        title="Delete this chore?"
        description={`"${log.description}" won't be paid.`}
        confirmLabel="Delete"
        destructive
        onConfirm={() => api.deleteChoreLog(log.id)}
        onClose={() => setDeleting(false)}
      />
    </li>
  );
}
