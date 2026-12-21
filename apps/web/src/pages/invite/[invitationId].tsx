import { useRouter } from "next/router";
import { useQuery } from "@tanstack/react-query";
import { useEffect, useState } from "react";

import {
  acceptWorkspaceInvitation,
  getWorkspaceInvitation,
} from "@subscriber.dev/api-client/hooks";
import { authClient } from "@subscriber.dev/auth/client";

import { listCreateClass } from "~/components/ListSearchHeader";
import { monoStack } from "~/components/Marketing";
import { PageHead } from "~/components/PageHead";

export default function Invite() {
  const router = useRouter();
  const raw = router.query.invitationId;
  const id = typeof raw === "string" && /^[a-z0-9]{12}$/.test(raw) ? raw : "";
  const { data: session, isPending, error } = authClient.useSession();
  const [joining, setJoining] = useState(false);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (id && !session && !isPending && !error)
      void router.replace({
        pathname: "/auth",
        query: { next: "/invite/" + id },
      });
  }, [id, session, isPending, error, router]);
  const query = useQuery({
    queryKey: ["invitation", session?.user.id, id],
    enabled: !!session && !!id,
    queryFn: async ({ signal }) =>
      (await getWorkspaceInvitation(id, { signal })).data,
    retry: false,
    gcTime: 0,
  });
  async function join() {
    setJoining(true);
    try {
      const { data } = await acceptWorkspaceInvitation(id);
      window.location.assign(
        "/overview?workspacePublicId=" +
          encodeURIComponent(data.publicId) +
          "&view=settings&tab=members",
      );
    } catch {
      setFailed(true);
      setJoining(false);
      void query.refetch();
    }
  }
  return (
    <main
      className="flex min-h-screen items-center justify-center bg-background p-4 text-foreground"
      style={{ fontFamily: monoStack }}
    >
      <PageHead title="Workspace invitation | subscriber.dev" />
      <section className="w-full max-w-sm space-y-4 rounded-xl border p-6 text-xs leading-5 break-words">
        <h1 className="text-base font-medium">Workspace invitation</h1>
        {error ? (
          <p>
            Couldn’t check your account.{" "}
            <button className="underline" onClick={() => router.reload()}>
              Retry
            </button>
          </p>
        ) : router.isReady && !id ? (
          <p>Invalid invitation link.</p>
        ) : !session || query.isPending ? (
          <p>Checking invitation…</p>
        ) : (
          <>
            {query.isError ? (
              <p>
                We couldn’t open this invitation. Check that you’re using the
                invited, verified email address. The link may have expired or
                been cancelled.{" "}
                <button
                  className="underline"
                  onClick={() => void query.refetch()}
                >
                  Retry
                </button>
              </p>
            ) : (
              <p>
                You’ve been invited to join <strong>{query.data.name}</strong>{" "}
                as a member.
              </p>
            )}
            <p className="text-muted-foreground">
              Signed in as {session.user.email}.{" "}
              <button
                className="underline"
                disabled={joining}
                onClick={() => void authClient.signOut()}
              >
                Switch account
              </button>
            </p>
            {failed && !query.isError && (
              <p role="alert">Couldn’t join this workspace. Try again.</p>
            )}
            <div className="flex items-center justify-end gap-4">
              <button
                disabled={joining}
                onClick={() => void router.push("/overview")}
              >
                Not now
              </button>
              {!query.isError && (
                <button
                  className={listCreateClass}
                  disabled={joining}
                  onClick={() => void join()}
                >
                  {joining ? "Joining…" : "Join workspace"}
                </button>
              )}
            </div>
          </>
        )}
      </section>
    </main>
  );
}
