import {
  uploadImage,
  uploadVideoThumbnail,
} from "@subscriber.dev/api-client/hooks";

import type { MediaHandlers } from "./EmailEditor";

export function errorMessage(error: unknown, fallback: string) {
  if (error && typeof error === "object" && "message" in error) {
    const message = error.message;
    if (typeof message === "string") return message;
    if (Array.isArray(message)) return message.join(", ");
  }
  return fallback;
}

export function emailMedia(
  environment: string,
  onError: MediaHandlers["onError"],
): MediaHandlers {
  const request = { headers: { "x-environment-id": environment } };
  return {
    upload: async (file) => {
      try {
        const response = await uploadImage({ file }, request);
        if (response.status !== 201) {
          throw new Error("Couldn't upload that image");
        }
        return response.data.url;
      } catch (error) {
        throw new Error(errorMessage(error, "Couldn't upload that image"));
      }
    },
    video: async (url) => {
      try {
        const response = await uploadVideoThumbnail({ url }, request);
        if (response.status !== 201) {
          throw new Error("Couldn't add that video");
        }
        return {
          src: response.data.src,
          href: response.data.href,
          alt: response.data.title,
        };
      } catch (error) {
        throw new Error(errorMessage(error, "Couldn't add that video"));
      }
    },
    onError,
  };
}
