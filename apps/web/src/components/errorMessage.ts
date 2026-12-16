export function errorMessage(error: unknown, fallback: string) {
  if (
    error instanceof TypeError &&
    /failed to fetch|networkerror|load failed/i.test(error.message)
  )
    return "Couldn’t reach the API. Check your connection and try again.";
  if (
    error &&
    typeof error === "object" &&
    "errors" in error &&
    Array.isArray(error.errors)
  ) {
    const first: unknown = error.errors[0];
    if (
      first &&
      typeof first === "object" &&
      "message" in first &&
      typeof first.message === "string"
    ) {
      const path =
        "path" in first && Array.isArray(first.path)
          ? first.path.join(".")
          : "";
      return path ? path + ": " + first.message : first.message;
    }
  }
  if (error && typeof error === "object" && "message" in error) {
    const message = error.message;
    if (typeof message === "string" && message.trim()) return message;
    if (Array.isArray(message) && message.length) return message.join(", ");
  }
  return fallback;
}
