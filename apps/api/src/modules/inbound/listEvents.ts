export function listEvents(lists: { publicId: string; name: string }[]) {
  return lists.flatMap((l) => [
    {
      name: "subscribed:" + l.publicId,
      label: "Subscribed to " + l.name,
    },
    {
      name: "unsubscribed:" + l.publicId,
      label: "Unsubscribed from " + l.name + " (webhooks only)",
    },
  ]);
}
