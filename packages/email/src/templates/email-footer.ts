import { load } from "cheerio";
import juice from "juice";

// Resolve template CSS before adding the platform footer. Never allow a global
// selector, an unclosed element or a hidden document body to contain the footer.
export function prepareBrandedBody(html: string) {
  const $ = load(html);
  $(
    "script,link,base,meta,iframe,object,embed,plaintext,xmp,noscript,template",
  ).remove();
  $("*")
    .contents()
    .filter((_, node) => node.nodeType === 8)
    .remove();
  juice.juiceDocument($, { applyHeightAttributes: false });
  $("style").remove();
  const body = $("body");
  const wrapper = $("<div></div>");
  for (const attr of ["style", "lang", "dir"]) {
    const value = body.attr(attr);
    if (value) wrapper.attr(attr, value);
  }
  wrapper.append(body.contents());
  return $(
    '<div style="position:relative;isolation:isolate;contain:paint;overflow:hidden"></div>',
  )
    .append(wrapper)
    .toString();
}

export function hasUnsubscribeLink(html: string, url: string) {
  const $ = load(html);
  $("noscript,template,script,style,[hidden]").remove();
  $("[style]")
    .filter((_, node) =>
      /(?:display:\s*none|visibility:\s*hidden|opacity:\s*0(?:\s*!important)?\s*(?:;|$))/i.test(
        $(node).attr("style") ?? "",
      ),
    )
    .remove();
  return (
    $("body").text().includes(url) ||
    $("a[href]")
      .toArray()
      .some((a) => $(a).attr("href") === url && !!$(a).text().trim())
  );
}

export function appendEmailFooter(
  html: string,
  footer: string,
  { fullDocument, poweredBy }: { fullDocument: boolean; poweredBy: boolean },
) {
  if (!footer || !fullDocument) return html + footer;
  if (poweredBy) {
    // The sender's document was reduced to a self-contained body fragment.
    return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"></head><body>${html}${footer}</body></html>`;
  }
  const $ = load(html);
  $("body").append(footer);
  return $.html();
}
