// The CLI client returns HTTP failures as responses, including undocumented statuses.
export function workflowWriteError(
  response: {
    status: number;
    data: unknown;
  },
  notFound = "Workflow not found.",
) {
  if (response.status === 404) return notFound;
  const body = response.data;
  if (body && typeof body === "object" && "message" in body) {
    if (typeof body.message === "string" && body.message.trim())
      return body.message;
    if (Array.isArray(body.message) && body.message.length)
      return body.message.join(", ");
  }
  if (response.status === 409) return "Workflow changed. Reload and try again.";
  return "Couldn’t save workflow (HTTP " + response.status + ").";
}
