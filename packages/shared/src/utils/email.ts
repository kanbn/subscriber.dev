import { jwtVerify, SignJWT } from "jose";

// Ignore empty editor paragraphs without rejecting image-only or Liquid emails.
export function hasEmailBody(body: string | null | undefined) {
  return !!body
    ?.replace(
      /<\/?(?:p|br|div|span|strong|em|b|i|u|s)\b[^>]*>|&(?:nbsp|#160|#xa0);|\u200b/gi,
      "",
    )
    .trim();
}

const encoder = new TextEncoder();
const UNSUBSCRIBE_TOKEN_PURPOSE = "unsubscribe";

export interface UnsubscribeTokenPayload {
  environmentId: number;
  subscriberPublicId: string;
  listId?: string;
}

async function signUnsubscribeToken(
  environmentId: number,
  subscriberPublicId: string,
  secret: string,
  listId?: string,
): Promise<string> {
  return new SignJWT({
    environmentId,
    subscriberPublicId,
    listId,
    purpose: UNSUBSCRIBE_TOKEN_PURPOSE,
  })
    .setProtectedHeader({ alg: "HS256" })
    .sign(encoder.encode(secret));
}

/**
 * Creates a long‑lived unsubscribe link for a given subscriber.
 *
 * `${NEXT_PUBLIC_BASE_URL}/unsubscribe?token=<jwt>`
 *
 * The JWT payload contains the subscriber's public ID and the environment
 * it belongs to (publicId is only unique per environment, not globally, so
 * both are needed to resolve the subscriber) and is scoped to this purpose.
 * There is no expiry on purpose – unsubscribe links should remain valid
 * indefinitely.
 */
export async function createEmailUnsubscribeLink(
  environmentId: number,
  subscriberPublicId: string,
  listId?: string,
): Promise<string | null> {
  const baseUrl = process.env.NEXT_PUBLIC_BASE_URL;
  const secret = process.env.EMAIL_UNSUBSCRIBE_SECRET;

  if (!baseUrl || !secret) {
    // Environment not configured for unsubscribe links.
    return null;
  }

  const token = await signUnsubscribeToken(
    environmentId,
    subscriberPublicId,
    secret,
    listId,
  );
  return `${baseUrl}/unsubscribe?token=${encodeURIComponent(token)}`;
}

export async function createOneClickUnsubscribeUrl(
  environmentId: number,
  subscriberPublicId: string,
  listId?: string,
): Promise<string | null> {
  const apiBaseUrl = process.env.NEXT_PUBLIC_API_BASE_URL;
  const secret = process.env.EMAIL_UNSUBSCRIBE_SECRET;

  if (!apiBaseUrl || !secret) {
    return null;
  }

  const token = await signUnsubscribeToken(
    environmentId,
    subscriberPublicId,
    secret,
    listId,
  );
  return `${apiBaseUrl}/unsubscribe/one-click?token=${encodeURIComponent(token)}`;
}

/**
 * Verifies an unsubscribe token and returns the environment ID and
 * subscriber's public ID, or null if the token is missing, invalid, or
 * signed for another purpose.
 */
export async function verifyEmailUnsubscribeToken(
  token: string,
): Promise<UnsubscribeTokenPayload | null> {
  const secret = process.env.EMAIL_UNSUBSCRIBE_SECRET;
  if (!secret) {
    return null;
  }

  try {
    const { payload } = await jwtVerify(token, encoder.encode(secret));

    if (
      payload.purpose !== UNSUBSCRIBE_TOKEN_PURPOSE ||
      typeof payload.subscriberPublicId !== "string" ||
      (payload.listId !== undefined &&
        (typeof payload.listId !== "string" || !payload.listId)) ||
      typeof payload.environmentId !== "number"
    ) {
      return null;
    }

    return {
      ...(typeof payload.listId === "string" ? { listId: payload.listId } : {}),
      environmentId: payload.environmentId,
      subscriberPublicId: payload.subscriberPublicId,
    };
  } catch {
    return null;
  }
}
