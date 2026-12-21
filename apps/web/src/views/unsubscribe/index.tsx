import Link from "next/link";
import { useRouter } from "next/router";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";

import {
  emailPreferences,
  unsubscribe,
} from "@subscriber.dev/api-client/hooks";

import { monoStack } from "~/components/Marketing";
import { PageHead } from "~/components/PageHead";

export default function UnsubscribeView() {
  const router = useRouter();
  const token =
    typeof router.query.token === "string" ? router.query.token : "";
  return (
    <main
      style={{ fontFamily: monoStack }}
      className="flex min-h-screen flex-col items-center justify-center bg-background p-4 text-xs leading-relaxed text-foreground"
    >
      <PageHead title="Email preferences | subscriber.dev" />
      <div className="w-full max-w-md space-y-4 rounded-lg border p-6">
        <h1 className="text-base font-medium">Email preferences</h1>
        {!router.isReady ? (
          <p>Loading…</p>
        ) : token ? (
          <Preferences key={token} token={token} />
        ) : (
          <p>This unsubscribe link is invalid.</p>
        )}
      </div>
      <Link href="/" className="mt-6 text-[11px] text-muted-foreground">
        powered by subscriber.dev
      </Link>
    </main>
  );
}
function Preferences({ token }: { token: string }) {
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const query = useQuery({
    queryKey: ["unsubscribe", token],
    queryFn: async ({ signal }) =>
      (await emailPreferences({ token }, { signal })).data,
    retry: false,
    gcTime: 0,
  });
  async function change(id?: string) {
    setBusy(true);
    setNotice("");
    try {
      if (!id || id === query.data?.target) await unsubscribe({ token });
      else await emailPreferences({ token, unsubscribe: id });
      setNotice(
        id
          ? "You’ve unsubscribed from this list."
          : "You’ve unsubscribed from all emails.",
      );
      await query.refetch();
    } catch {
      setNotice("Couldn’t unsubscribe. Please try again.");
    } finally {
      setBusy(false);
    }
  }
  async function stopAll() {
    if (!window.confirm("Unsubscribe from all emails from this sender?"))
      return;
    setBusy(true);
    try {
      await emailPreferences({ token, all: true });
      setNotice("You’ve unsubscribed from all emails.");
      await query.refetch();
    } catch {
      setNotice("Couldn’t unsubscribe. Please try again.");
    } finally {
      setBusy(false);
    }
  }
  const data = query.data;
  const target = data?.lists.find((l) => l.publicId === data.target);
  const other = data?.lists.filter((l) => l.publicId !== data.target);
  return (
    <>
      {query.isPending ? (
        <p>Loading preferences…</p>
      ) : query.isError ? (
        <p>
          Couldn’t load preferences. Check your link or{" "}
          <button className="underline" onClick={() => void query.refetch()}>
            retry
          </button>
          .
        </p>
      ) : !data?.email ? (
        <p>You’re unsubscribed from all emails from this sender.</p>
      ) : (
        <>
          <p>
            {data.target
              ? "Stop receiving emails from " +
                (target?.name ?? "this list") +
                "."
              : "Stop receiving all emails from this sender."}
          </p>
          {target?.subscribed === false ? (
            <p>Already unsubscribed.</p>
          ) : (
            <button
              className="rounded-md bg-foreground px-3 py-2 text-background disabled:opacity-50"
              disabled={busy}
              onClick={() => void change(data.target ?? undefined)}
            >
              {data.target
                ? "Unsubscribe from this list"
                : "Unsubscribe from all emails"}
            </button>
          )}
          {!!other?.length && (
            <section className="divide-y border-t">
              {other.map((l) => (
                <div
                  key={l.publicId}
                  className="flex items-center justify-between gap-4 py-3"
                >
                  <div className="min-w-0 break-words">
                    {l.name}
                    <p className="text-muted-foreground">{l.description}</p>
                  </div>
                  {l.subscribed ? (
                    <button
                      disabled={busy}
                      className="underline"
                      onClick={() => void change(l.publicId)}
                    >
                      Unsubscribe
                    </button>
                  ) : (
                    <span className="text-muted-foreground">Unsubscribed</span>
                  )}
                </div>
              ))}
            </section>
          )}
          {data.target && (
            <button
              disabled={busy}
              className="block underline"
              onClick={() => void stopAll()}
            >
              Unsubscribe from all emails
            </button>
          )}
        </>
      )}
      {notice && <p role="status">{notice}</p>}
    </>
  );
}
