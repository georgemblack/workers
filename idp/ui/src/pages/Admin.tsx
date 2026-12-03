import { Loader } from "@cloudflare/kumo";
import { useCallback, useEffect, useState } from "react";
import { ApiError, errorMessage, listClients, listCredentials } from "../api";
import type { Client, Credential, SigningOptions } from "../api";
import { ClientsSection } from "../admin/ClientsSection";
import { PasskeysSection } from "../admin/PasskeysSection";
import { SessionsSection } from "../admin/SessionsSection";
import { AdminLayout } from "../admin/AdminLayout";
import type { Notify, Status } from "../admin/shared";
import { mount } from "../mount";

interface Data {
  clients: Array<Client>;
  defaultEmail: string;
  signing: SigningOptions;
  credentials: Array<Credential>;
}

async function fetchData(): Promise<Data> {
  const [clients, credentials] = await Promise.all([listClients(), listCredentials()]);
  return {
    clients: clients.clients,
    defaultEmail: clients.default_email,
    signing: { algs: clients.signing_algs, defaultAlg: clients.default_signing_alg },
    credentials: credentials.credentials,
  };
}

function Admin() {
  const [data, setData] = useState<Data | null>(null);
  const [status, setStatus] = useState<Status>(null);

  const fail = useCallback((error: unknown) => {
    // Signed out: go sign in, then come back here.
    if (error instanceof ApiError && error.status === 401) {
      location.replace("/login?next=/admin");
    } else {
      setStatus({ kind: "error", message: errorMessage(error) });
    }
  }, []);

  const load = useCallback(() => {
    fetchData().then(setData, fail);
  }, [fail]);

  useEffect(() => {
    fetchData().then(setData, fail);
  }, [fail]);

  const notify: Notify = (kind, message) => setStatus({ kind, message });

  return (
    <AdminLayout page="settings" status={status}>
      {data ? (
        <>
          <ClientsSection
            clients={data.clients}
            defaultEmail={data.defaultEmail}
            signing={data.signing}
            onChange={load}
            notify={notify}
          />
          <PasskeysSection credentials={data.credentials} onChange={load} notify={notify} />
          <SessionsSection notify={notify} />
        </>
      ) : (
        !status && (
          <div className="flex justify-center py-12">
            <Loader />
          </div>
        )
      )}
    </AdminLayout>
  );
}

mount(<Admin />);
