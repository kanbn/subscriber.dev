// Sent content may contain live account actions. Only open ordinary web URLs,
// including common non-personalized campaign and image parameters.
const safeParameters =
  /^(?:utm_(?:source|medium|campaign|content|term)|page|lang|v|ver|version|w|h|width|height|fit|crop|quality|q|format|fm|auto|dpr)$/i;
const action =
  /\b(?:unsub(?:scribe)?|resubscribe|subscribe|opt (?:in|out)|manage (?:email|subscription|billing|preferences)|preferences|one click|magic link|sign (?:in|out|up)|log (?:in|out)|signin|signup|login|logout|sso|oauth|auth|authenticate|password|passcode|otp|verify|verification|confirm|activate|activation|approve|invite|invitation|accept|decline|delete|cancel|reset|recover|recovery|redeem|token|secret|signature|checkout|payment|billing)\b/i;
const opaque =
  /(?:[a-f0-9]{16,}|[a-z0-9_-]{20,}\.[a-z0-9_-]{10,}\.|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/i;

function sensitive(value: string) {
  const words = value
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .replace(/[^a-zA-Z0-9]+/g, " ");
  return (
    action.test(words) ||
    opaque.test(value) ||
    value.includes("@") ||
    value
      .split(/[^A-Za-z0-9]/)
      .some(
        (part) => part.length >= 16 && /\d/.test(part) && /[a-z]/i.test(part),
      )
  );
}

export function emailPreviewUrl(raw: string, label = ""): URL | null {
  if (!raw || raw.length > 4096 || sensitive(label)) return null;
  try {
    const url = new URL(raw);
    if (
      !["http:", "https:"].includes(url.protocol) ||
      url.username ||
      url.password ||
      url.port
    )
      return null;
    for (const [key, value] of url.searchParams) {
      if (
        !safeParameters.test(key) ||
        !/^[-a-zA-Z0-9._ ]{0,80}$/.test(value) ||
        sensitive(value)
      )
        return null;
    }
    const destination = decodeURIComponent(
      url.hostname + url.pathname + url.hash,
    );
    if (/[=%?&]/.test(destination) || sensitive(destination)) return null;
    return url;
  } catch {
    return null;
  }
}
