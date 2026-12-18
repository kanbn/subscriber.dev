import { useGetBilling } from "@subscriber.dev/api-client/hooks";

function isDisabled(error: unknown) {
  return (
    !!error &&
    typeof error === "object" &&
    "statusCode" in error &&
    error.statusCode === 404
  );
}

export function useWorkspaceBilling(user: string, workspaceId: string) {
  const query = useGetBilling(workspaceId, {
    query: {
      queryKey: ["dashboard", user, workspaceId, "billing"],
      enabled: Boolean(workspaceId && user),
      staleTime: 60_000,
      retry: (count, error) => !isDisabled(error) && count < 2,
      refetchInterval: (query) =>
        query.state.status === "error" && !isDisabled(query.state.error)
          ? 30_000
          : false,
    },
  });
  const billing = query.data?.status === 200 ? query.data.data : undefined;
  return { query, billing, disabled: isDisabled(query.error) };
}
