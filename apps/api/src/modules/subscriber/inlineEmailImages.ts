import type { DefaultTreeAdapterMap } from "parse5";
import { parse, serialize } from "parse5";

import { emailPreviewUrl } from "@subscriber.dev/shared/utils";

import { detectImage } from "../uploads/storage.js";
import { fetchPublic } from "../workflow/publicFetch.js";

const maxImageBytes = 2 * 1024 * 1024;
const maxImages = 12;

async function loadImage(
  url: string,
  signal: AbortSignal,
  budget: { remaining: number },
) {
  try {
    const response = await fetchPublic(url, {
      redirect: "error",
      signal,
      headers: {
        accept: "image/png,image/jpeg,image/gif,image/webp",
        "accept-encoding": "identity",
      },
    });
    if (!response.body) return null;
    if (
      !response.ok ||
      !response.headers.get("content-type")?.startsWith("image/") ||
      Number(response.headers.get("content-length")) >
        Math.min(maxImageBytes, budget.remaining)
    ) {
      await response.body.cancel();
      return null;
    }
    const chunks: Uint8Array[] = [];
    let size = 0;
    for await (const chunk of response.body) {
      if (!(chunk instanceof Uint8Array)) return null;
      size += chunk.byteLength;
      budget.remaining -= chunk.byteLength;
      if (size > maxImageBytes || budget.remaining < 0) return null;
      chunks.push(chunk);
    }
    const bytes = Buffer.concat(chunks);
    const image = await detectImage(bytes);
    return image
      ? "data:" + image.type + ";base64," + bytes.toString("base64")
      : null;
  } catch {
    return null;
  }
}

// Only resolve URLs from the authorized, immutable sent copy. No caller-provided target.
export async function inlineEmailImages(html: string) {
  const doc = parse(html);
  const nodes: DefaultTreeAdapterMap["node"][] = [doc];
  const images = new Map<string, DefaultTreeAdapterMap["element"][]>();
  for (const node of nodes) {
    if ("childNodes" in node)
      for (const child of node.childNodes) nodes.push(child);
    if (!("tagName" in node) || node.tagName !== "img") continue;
    const attrs = new Map(node.attrs.map((attr) => [attr.name, attr.value]));
    const raw = attrs.get("src") ?? "";
    node.attrs = node.attrs.filter((attr) => attr.name !== "srcset");
    if (raw.startsWith("data:image/")) continue;
    node.attrs = node.attrs.filter((attr) => attr.name !== "src");
    const url = emailPreviewUrl(raw);
    if (
      !url ||
      url.port ||
      /(?:pixel|beacon|open-tracking|track\/open|\/open[.?/])/i.test(raw) ||
      ["width", "height"].some(
        (key) => parseFloat(attrs.get(key) ?? "") <= 1,
      ) ||
      /display\s*:\s*none|visibility\s*:\s*hidden|(?:width|height)\s*:\s*[01]px/i.test(
        attrs.get("style") ?? "",
      )
    )
      continue;
    const group = images.get(url.href);
    if (group) group.push(node);
    else if (images.size < maxImages) images.set(url.href, [node]);
  }
  const signal = AbortSignal.timeout(4500);
  const budget = { remaining: 6 * 1024 * 1024 };
  let outputBudget = 8 * 1024 * 1024;
  const queue = images.entries();
  async function worker() {
    for (const [url, elements] of queue) {
      if (signal.aborted || budget.remaining <= 0) return;
      const data = await loadImage(url, signal, budget);
      if (!data) continue;
      for (const el of elements) {
        if (data.length > outputBudget) break;
        outputBudget -= data.length;
        el.attrs.push({ name: "src", value: data });
      }
    }
  }
  await Promise.all([worker(), worker(), worker()]);
  return serialize(doc);
}
