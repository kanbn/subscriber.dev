import { Response } from "undici";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { emailPreviewUrl } from "@subscriber.dev/shared/utils";

import { fetchPublic } from "../../workflow/publicFetch.js";
import { inlineEmailImages } from "../inlineEmailImages.js";

vi.mock("../../workflow/publicFetch.js", () => ({ fetchPublic: vi.fn() }));
const png =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=";
const src = "https://images.example.com/logo.png";
describe("email previews", () => {
  beforeEach(() => vi.resetAllMocks());
  it("fetches each image once without forwarding credentials and embeds verified bytes", async () => {
    vi.mocked(fetchPublic).mockResolvedValueOnce(
      new Response(Buffer.from(png, "base64"), {
        headers: { "content-type": "image/png" },
      }),
    );
    const html = await inlineEmailImages(
      `<img src="${src}" srcset="https://example.com/image"><img src="${src}">`,
    );
    expect(fetchPublic).toHaveBeenCalledTimes(1);
    expect(fetchPublic).toHaveBeenCalledWith(
      src,
      expect.objectContaining({ redirect: "error" }),
    );
    expect(html.split("data:image/png;base64," + png)).toHaveLength(3);
    expect(html).not.toContain("srcset");
  });
  it("skips obvious trackers, action URLs and unsupported schemes", async () => {
    await inlineEmailImages(
      `<img width="1" src="${src}"><img src="https://example.com/pixel.gif"><img src="https://example.com/unsubscribe?token=123"><img src="file:///etc/passwd"><img src="https://example.com:8443/photo.jpg">`,
    );
    expect(fetchPublic).not.toHaveBeenCalled();
  });
  it("omits failures, oversized files and disguised HTML without losing the message", async () => {
    vi.mocked(fetchPublic)
      .mockRejectedValueOnce(new Error("blocked"))
      .mockResolvedValueOnce(
        new Response("<b>not an image</b>", {
          headers: { "content-type": "image/png" },
        }),
      )
      .mockResolvedValueOnce(
        new Response(Buffer.from(png, "base64"), {
          headers: { "content-type": "image/png", "content-length": "5000000" },
        }),
      );
    const html = await inlineEmailImages(
      `<p>Hi Alex</p><img src="${src}"><img src="${src}?v=a"><img src="${src}?v=b">`,
    );
    expect(html).toContain("Hi Alex");
    expect(html).not.toContain("src=");
  });
  it("bounds the number of requests and skips oversized streams without a length header", async () => {
    vi.mocked(fetchPublic).mockResolvedValueOnce(
      new Response(new Uint8Array(2 * 1024 * 1024 + 1), {
        headers: { "content-type": "image/png" },
      }),
    );
    expect(await inlineEmailImages(`<img src="${src}">`)).not.toContain("src=");
    vi.mocked(fetchPublic)
      .mockReset()
      .mockRejectedValue(new Error("unavailable"));
    await inlineEmailImages(
      Array.from({ length: 30 }, (_, i) => `<img src="${src}?v=${i}">`).join(
        "",
      ),
    );
    expect(fetchPublic).toHaveBeenCalledTimes(12);
  });
  it("allows regular web links and blocks credentials and sensitive actions", () => {
    expect(
      emailPreviewUrl("https://example.com/guide?utm_source=mail")?.pathname,
    ).toBe("/guide");
    for (const label of [
      "Unsubscribe",
      "Resubscribe",
      "Recover account",
      "Manage billing",
      "Redeem offer",
    ])
      expect(emailPreviewUrl("https://example.com/go", label)).toBeNull();
    expect(
      emailPreviewUrl("https://example.com/code", "Design inspiration"),
    ).not.toBeNull();
    for (const url of [
      "javascript:alert(1)",
      "data:text/html,test",
      "https://user:pass@example.com",
      "https://example.com/reset-password",
      "https://example.com/r?url=%252Funsubscribe",
      "https://example.com/?token=123",
      "https://example.com/magic-link",
      "https://example.com/verify",
      "https://example.com/recover",
      "https://example.com/sso",
      "https://example.com/opt%2Dout",
      "https://example.com/r?destination=https://other.example.com",
      "https://example.com/r/82afba1e-242c-4a12-bce5-1454484fa902",
      "https://example.com/r/12345ab67890cdef",
      "https://example.com/go?key=private",
      "https://example.com/#access_token=abc",
      "https://example.com/go?utm_content=alice%40example.com",
    ])
      expect(emailPreviewUrl(url)).toBeNull();
  });
});
