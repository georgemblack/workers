import { Banner, Button, Dialog, Input, InputArea } from "@cloudflare/kumo";
import { useState } from "react";
import { errorMessage, updateClient } from "../api";
import type { Client, SigningOptions } from "../api";
import { DialogActions, DialogHeader, SigningAlgSelect } from "./shared";

function lines(text: string): Array<string> {
  return text
    .split("\n")
    .map((s) => s.trim())
    .filter(Boolean);
}

// Edits a client's name, email, redirect URIs and signing algorithm. The ID,
// secret and auth method can't be changed; delete and recreate the client for that.
export function EditClientDialog({
  client,
  defaultEmail,
  signing,
  onClose,
  onSaved,
}: {
  // The client being edited, or null when the dialog is closed.
  client: Client | null;
  defaultEmail: string;
  signing: SigningOptions;
  onClose: () => void;
  onSaved: () => void;
}) {
  return (
    <Dialog.Root open={client !== null} onOpenChange={(next) => !next && onClose()}>
      <Dialog size="lg" className="px-6 py-5">
        {client && (
          // Keyed by client, so the form starts from that client's values.
          <EditClientForm
            key={client.client_id}
            client={client}
            defaultEmail={defaultEmail}
            signing={signing}
            onSaved={() => {
              onSaved();
              onClose();
            }}
          />
        )}
      </Dialog>
    </Dialog.Root>
  );
}

function EditClientForm({
  client,
  defaultEmail,
  signing,
  onSaved,
}: {
  client: Client;
  defaultEmail: string;
  signing: SigningOptions;
  onSaved: () => void;
}) {
  const [name, setName] = useState(client.name);
  const [email, setEmail] = useState(client.email ?? "");
  const [redirects, setRedirects] = useState(client.redirect_uris.join("\n"));
  const [logoutRedirects, setLogoutRedirects] = useState(
    client.post_logout_redirect_uris.join("\n"),
  );
  const [signingAlg, setSigningAlg] = useState(client.signing_alg);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Older clients have no email of their own. Leaving it empty keeps them on the default.
  const usesDefaultEmail = client.email === null;

  async function save() {
    const redirectUris = lines(redirects);
    if (!name.trim() || (!usesDefaultEmail && !email.trim()) || redirectUris.length === 0) {
      setError("Name, email and at least one redirect URI are required.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await updateClient(client.client_id, {
        name: name.trim(),
        email: email.trim(),
        redirect_uris: redirectUris,
        post_logout_redirect_uris: lines(logoutRedirects),
        signing_alg: signingAlg,
      });
      onSaved();
    } catch (error_) {
      setError(errorMessage(error_));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="grid gap-4">
      <DialogHeader title={`Edit ${client.name}`} />
      {error && <Banner variant="error" description={error} />}
      <Input label="Name" value={name} onChange={(e) => setName(e.target.value)} />
      <Input
        label="Email"
        type="email"
        description={
          usesDefaultEmail ? `Leave empty to keep using the default (${defaultEmail}).` : undefined
        }
        placeholder={usesDefaultEmail ? defaultEmail : "you@example.com"}
        value={email}
        onChange={(e) => setEmail(e.target.value)}
      />
      <InputArea
        label="Redirect URIs"
        description="One per line."
        value={redirects}
        onValueChange={setRedirects}
      />
      <InputArea
        label="Post-logout redirect URIs"
        description="One per line. Optional."
        value={logoutRedirects}
        onValueChange={setLogoutRedirects}
      />
      <SigningAlgSelect value={signingAlg} signing={signing} onChange={setSigningAlg} />
      <DialogActions>
        <Button variant="primary" loading={busy} onClick={() => void save()}>
          Save
        </Button>
      </DialogActions>
    </div>
  );
}
