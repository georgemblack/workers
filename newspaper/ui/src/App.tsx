// The whole UI: a field to add a feed, the emails that wait for the next
// newspaper, and the list of feeds.

import {
  Banner,
  Button,
  Dialog,
  Empty,
  Input,
  LayerCard,
  Loader,
  Text,
  createKumoToastManager,
} from "@cloudflare/kumo";
import {
  EnvelopeSimpleIcon,
  NewspaperIcon,
  PaperPlaneTiltIcon,
  PencilSimpleIcon,
  PlusIcon,
  RssIcon,
  TrashIcon,
} from "@phosphor-icons/react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import type { Feed, PendingEmail } from "../../src/shared/api";
import { api, keys } from "./api";

export const toasts = createKumoToastManager();

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function hostOf(url: string): string {
  try {
    const parsed = new URL(url);
    return parsed.hostname.replace(/^www\./, "") + (parsed.pathname === "/" ? "" : parsed.pathname);
  } catch {
    return url;
  }
}

export function App() {
  const feeds = useQuery({ queryKey: keys.feeds, queryFn: api.feeds });

  return (
    <main className="mx-auto grid max-w-xl grid-cols-[minmax(0,1fr)] gap-4 px-4 pt-[calc(1.25rem+env(safe-area-inset-top))] pb-[calc(2rem+env(safe-area-inset-bottom))]">
      <AddFeed />
      <Emails />
      {feeds.error ? (
        <Banner variant="error" description={errorMessage(feeds.error)} />
      ) : !feeds.data ? (
        <div className="flex justify-center py-16">
          <Loader size={24} />
        </div>
      ) : (
        <FeedList feeds={feeds.data.feeds} />
      )}
    </main>
  );
}

function AddFeed() {
  const queryClient = useQueryClient();
  const [url, setUrl] = useState("");
  const add = useMutation({
    mutationFn: api.addFeed,
    onSuccess: ({ feed }) => {
      setUrl("");
      toasts.add({ title: "Feed added", description: feed.title, variant: "success" });
      void queryClient.invalidateQueries({ queryKey: keys.feeds });
    },
    onError: (error) => {
      toasts.add({
        title: "Couldn't add that feed",
        description: errorMessage(error),
        variant: "error",
      });
    },
  });

  return (
    <LayerCard>
      <LayerCard.Secondary className="flex min-h-10 items-center gap-2">
        <NewspaperIcon size={18} />
        <span className="font-medium">Newspaper</span>
        <SendNow />
      </LayerCard.Secondary>
      <LayerCard.Primary>
        <form
          className="flex items-end gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            if (url.trim()) {
              add.mutate(url.trim());
            }
          }}
        >
          <div className="min-w-0 flex-1">
            <Input
              label="Add a feed"
              type="url"
              inputMode="url"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              className="w-full"
              placeholder="Feed or website URL"
              value={url}
              onChange={(event) => setUrl(event.target.value)}
              disabled={add.isPending}
            />
          </div>
          <Button
            type="submit"
            variant="primary"
            icon={PlusIcon}
            loading={add.isPending}
            disabled={!url.trim()}
          >
            Add
          </Button>
        </form>
      </LayerCard.Primary>
    </LayerCard>
  );
}

// Makes and sends a newspaper now, from the last 24 hours of articles.
function SendNow() {
  const queryClient = useQueryClient();
  const send = useMutation({
    mutationFn: api.publish,
    onSuccess: ({ articles, sent }) => {
      // Emails that were sent are deleted.
      void queryClient.invalidateQueries({ queryKey: keys.emails });
      toasts.add(
        sent
          ? {
              title: "Sent to your Kindle",
              description: `${articles} ${articles === 1 ? "article" : "articles"}`,
              variant: "success",
            }
          : { title: "Nothing to send", description: "No new articles in the last 24 hours." },
      );
    },
    onError: (error) => {
      toasts.add({ title: "Couldn't send", description: errorMessage(error), variant: "error" });
    },
  });

  return (
    <Button
      size="sm"
      className="ml-auto"
      icon={PaperPlaneTiltIcon}
      loading={send.isPending}
      onClick={() => send.mutate()}
    >
      Send now
    </Button>
  );
}

const receivedFormat = new Intl.DateTimeFormat("en-US", {
  month: "short",
  day: "numeric",
  hour: "numeric",
  minute: "2-digit",
});

// The newsletters and articles that mailman found in the inbox. They go into
// the next newspaper.
function Emails() {
  const queryClient = useQueryClient();
  const emails = useQuery({ queryKey: keys.emails, queryFn: api.emails });
  const remove = useMutation({
    mutationFn: api.deleteEmail,
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: keys.emails }),
    onError: (error) => {
      toasts.add({ title: "That didn't work", description: errorMessage(error), variant: "error" });
    },
  });

  if (emails.error) {
    return <Banner variant="error" description={errorMessage(emails.error)} />;
  }
  const list = emails.data?.emails ?? [];

  return (
    <LayerCard>
      <LayerCard.Secondary className="flex min-h-10 items-center justify-between">
        <span className="font-medium">Inbox</span>
        <Text variant="secondary" size="sm">
          {emails.data ? list.length : ""}
        </Text>
      </LayerCard.Secondary>
      <LayerCard.Primary className="p-0">
        {!emails.data ? (
          <div className="flex justify-center py-4">
            <Loader size={18} />
          </div>
        ) : list.length === 0 ? (
          <p className="px-4 py-3 text-kumo-subtle">None</p>
        ) : (
          <ul className="divide-y divide-kumo-line">
            {list.map((email: PendingEmail) => (
              <li key={email.id} className="flex items-center gap-3 py-2.5 pr-2 pl-4">
                <EnvelopeSimpleIcon size={18} className="shrink-0 text-kumo-subtle" />
                <div className="grid min-w-0 flex-1">
                  <span className="truncate font-medium">{email.subject}</span>
                  <span className="truncate text-sm text-kumo-subtle">
                    {email.sender} · {receivedFormat.format(email.received_at)}
                  </span>
                </div>
                <Button
                  variant="ghost"
                  shape="square"
                  aria-label={`Remove ${email.subject}`}
                  disabled={remove.isPending && remove.variables === email.id}
                  onClick={() => remove.mutate(email.id)}
                >
                  <TrashIcon size={18} />
                </Button>
              </li>
            ))}
          </ul>
        )}
      </LayerCard.Primary>
    </LayerCard>
  );
}

function FeedList({ feeds }: { feeds: Array<Feed> }) {
  const [deleting, setDeleting] = useState<Feed | null>(null);
  const [editing, setEditing] = useState<Feed | null>(null);

  if (feeds.length === 0) {
    return <Empty icon={<RssIcon size={32} />} title="No feeds yet" />;
  }

  return (
    <>
      <LayerCard>
        <LayerCard.Secondary className="flex min-h-10 items-center justify-between">
          <span className="font-medium">Feeds</span>
          <Text variant="secondary" size="sm">
            {feeds.length}
          </Text>
        </LayerCard.Secondary>
        <LayerCard.Primary className="p-0">
          <ul className="divide-y divide-kumo-line">
            {feeds.map((feed) => (
              <li key={feed.id} className="flex items-center gap-3 py-2.5 pr-2 pl-4">
                <RssIcon size={18} className="shrink-0 text-kumo-subtle" />
                <div className="grid min-w-0 flex-1">
                  <span className="truncate font-medium">{feed.title}</span>
                  <a
                    href={feed.url}
                    target="_blank"
                    rel="noreferrer"
                    className="truncate text-sm text-kumo-subtle"
                  >
                    {hostOf(feed.url)}
                  </a>
                </div>
                <Button
                  variant="ghost"
                  shape="square"
                  aria-label={`Rename ${feed.title}`}
                  onClick={() => setEditing(feed)}
                >
                  <PencilSimpleIcon size={18} />
                </Button>
                <Button
                  variant="ghost"
                  shape="square"
                  aria-label={`Remove ${feed.title}`}
                  onClick={() => setDeleting(feed)}
                >
                  <TrashIcon size={18} />
                </Button>
              </li>
            ))}
          </ul>
        </LayerCard.Primary>
      </LayerCard>
      {editing && <RenameDialog feed={editing} onClose={() => setEditing(null)} />}
      <DeleteDialog feed={deleting} onClose={() => setDeleting(null)} />
    </>
  );
}

// Changes a feed's title. It's mounted only while open, so the field starts
// with the current title each time.
function RenameDialog({ feed, onClose }: { feed: Feed; onClose: () => void }) {
  const queryClient = useQueryClient();
  const [title, setTitle] = useState(feed.title);
  const rename = useMutation({
    mutationFn: (next: string) => api.renameFeed(feed.id, next),
    onSuccess: () => {
      onClose();
      void queryClient.invalidateQueries({ queryKey: keys.feeds });
    },
    onError: (error) => {
      toasts.add({ title: "That didn't work", description: errorMessage(error), variant: "error" });
    },
  });

  return (
    <Dialog.Root open onOpenChange={(next) => !next && onClose()}>
      <Dialog className="px-6 py-5">
        <form
          className="grid gap-4"
          onSubmit={(event) => {
            event.preventDefault();
            if (title.trim()) {
              rename.mutate(title.trim());
            }
          }}
        >
          <Dialog.Title className="text-base font-semibold">Rename feed</Dialog.Title>
          <Input
            label="Title"
            className="w-full"
            value={title}
            onChange={(event) => setTitle(event.target.value)}
          />
          <div className="flex justify-end gap-2">
            <Dialog.Close render={(props) => <Button {...props}>Cancel</Button>} />
            <Button
              type="submit"
              variant="primary"
              loading={rename.isPending}
              disabled={!title.trim()}
            >
              Save
            </Button>
          </div>
        </form>
      </Dialog>
    </Dialog.Root>
  );
}

function DeleteDialog({ feed, onClose }: { feed: Feed | null; onClose: () => void }) {
  const queryClient = useQueryClient();
  const remove = useMutation({
    mutationFn: api.deleteFeed,
    onSuccess: () => {
      onClose();
      void queryClient.invalidateQueries({ queryKey: keys.feeds });
    },
    onError: (error) => {
      toasts.add({ title: "That didn't work", description: errorMessage(error), variant: "error" });
    },
  });

  return (
    <Dialog.Root open={feed !== null} onOpenChange={(next) => !next && onClose()}>
      <Dialog className="grid gap-4 px-6 py-5">
        <div className="grid gap-1.5">
          <Dialog.Title className="text-base font-semibold">Remove feed?</Dialog.Title>
          <Dialog.Description className="text-kumo-subtle">
            {feed?.title} will no longer be in the newspaper.
          </Dialog.Description>
        </div>
        <div className="flex justify-end gap-2">
          <Dialog.Close render={(props) => <Button {...props}>Cancel</Button>} />
          <Button
            variant="destructive"
            loading={remove.isPending}
            onClick={() => feed && remove.mutate(feed.id)}
          >
            Remove
          </Button>
        </div>
      </Dialog>
    </Dialog.Root>
  );
}
