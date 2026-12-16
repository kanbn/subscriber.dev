import { describe, expect, it } from "vitest";

import { renderEmail } from "../sendEmailStep.js";

describe("required email branding", () => {
  it.each(["default", "none"] as const)(
    "checks the rendered unsubscribe link in %s",
    async (layout) => {
      const url = "https://example.org/unsubscribe";
      const link = '<a href="{{ unsubscribeUrl }}">Unsubscribe</a>';
      for (const body of [
        link,
        "<noscript>" + link + "</noscript>",
        "{% if missing %}" + link + "{% endif %}",
        "<!--" + link + "-->",
      ]) {
        const { html, text } = await renderEmail(
          { subject: "Test", body, layout },
          {},
          url,
          { poweredBy: true },
        );
        expect(html.split(url)).toHaveLength(2);
        expect(text).toContain(url);
      }
    },
  );
  it.each(["default", "none"] as const)(
    "keeps sender CSS and unclosed markup away from the %s footer",
    async (layout) => {
      const { html, text } = await renderEmail(
        {
          subject: "Test",
          layout,
          body: "<style>p, a { display:none !important } @media screen { a { visibility:hidden } }</style><div hidden><p>Custom content<!--",
        },
        {},
        "https://example.org/unsubscribe",
        { poweredBy: true },
      );
      expect(html).toMatch(/Custom content[\s\S]*?<\/div>[\s\S]*?Powered by/);
      expect(html).not.toContain("visibility:hidden");
      expect(html.slice(html.indexOf("Powered by"))).not.toMatch(
        /display:\s*none/,
      );
      expect(text).toContain("Powered by subscriber.dev");
    },
  );
  it("renders the branded footer inside a full document outside the sender's hidden body", async () => {
    const { html, text } = await renderEmail(
      {
        subject: "Test",
        body: "<html><head><style>h1{color:red} body{display:none} a{display:none}</style></head><body><h1>Hi</h1></body></html>",
      },
      {},
      "https://example.org/unsubscribe",
      { poweredBy: true, postalAddress: "1 Main Street" },
    );
    expect(html).toContain("color: red");
    expect(html).toMatch(
      /<body>.*Hi.*<\/div><\/div><p .*Unsubscribe.*1 Main Street.*Powered by .*<\/body><\/html>$/,
    );
    expect(text).toContain("Powered by subscriber.dev");
  });
  it("keeps unbranded custom templates available when billing permits them", async () => {
    const { html, text } = await renderEmail(
      { subject: "Test", layout: "none", body: "<html><body>Hi</body></html>" },
      {},
      "https://example.org/unsubscribe",
      { poweredBy: false },
    );
    expect(html).not.toContain("Powered by");
    expect(text).not.toContain("Powered by");
    expect(html).toContain("Unsubscribe</a></p></body>");
  });
});
