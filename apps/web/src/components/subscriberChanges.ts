import type {
  CreateSubscriberDto,
  UpdateSubscriberDto,
} from "@subscriber.dev/api-client/hooks";
import {
  changeSubscriberTags,
  createSubscriber,
  updateSubscriber,
  updateSubscriberPreferences,
} from "@subscriber.dev/api-client/hooks";

export const subscriberFields = [
  ["email", "Email"],
  ["name", "Display name"],
  ["firstName", "First name"],
  ["lastName", "Last name"],
  ["phone", "Phone"],
  ["externalId", "External ID"],
] as const;

type Contact = Partial<
  Record<(typeof subscriberFields)[number][0], string | null>
>;

export interface SavedSubscriber {
  publicId: string;
  contact: Contact;
  tags: string[];
  subscribed: boolean | undefined;
}

// A save may span several endpoints. Keep the last confirmed state so a retry
// cannot create the subscriber twice or replay a successful preference change.
export async function saveSubscriber(
  environment: string,
  saved: SavedSubscriber | undefined,
  draft: { contact: Contact; tags: string[]; subscribed: boolean | undefined },
  confirmed: (snapshot: SavedSubscriber) => void,
) {
  const request = { headers: { "x-environment-id": environment } };
  if (!saved) {
    const create: CreateSubscriberDto = {
      preferences: { email: draft.subscribed },
    };
    for (const [key] of subscriberFields) {
      const value = draft.contact[key];
      if (value) create[key] = value;
    }
    if (!create.email && !create.externalId)
      throw new Error("Enter an email address or an external ID.");
    const response = await createSubscriber(create, request);
    if (response.status !== 201) throw new Error("Couldn’t add subscriber.");
    saved = {
      publicId: response.data.subscriber.publicId,
      contact: draft.contact,
      subscribed: response.data.preferences.email,
      tags: [],
    };
    confirmed(saved);
  }

  const id = encodeURIComponent(saved.publicId);
  // Stop pending sends first. Only opt in after the other edits succeed.
  if (draft.subscribed === false && saved.subscribed === true) {
    await updateSubscriberPreferences(id, { email: false }, request);
    saved = { ...saved, subscribed: false };
    confirmed(saved);
  }
  const changes: UpdateSubscriberDto = {};
  for (const [key] of subscriberFields) {
    const value = draft.contact[key] ?? "";
    if (value !== (saved.contact[key] ?? "").trim())
      changes[key] = value || null;
  }
  if (Object.keys(changes).length) {
    await updateSubscriber(id, changes, request);
    saved = { ...saved, contact: draft.contact };
    confirmed(saved);
  }
  const previous = new Set(saved.tags);
  const next = new Set(draft.tags);
  const add = draft.tags.filter((tag) => !previous.has(tag));
  const remove = saved.tags.filter((tag) => !next.has(tag));
  if (add.length || remove.length) {
    await changeSubscriberTags(id, { add, remove }, request);
    saved = { ...saved, tags: draft.tags };
    confirmed(saved);
  }
  if (draft.subscribed === true && saved.subscribed === false) {
    await updateSubscriberPreferences(id, { email: true }, request);
    confirmed({ ...saved, subscribed: true });
  }
}
