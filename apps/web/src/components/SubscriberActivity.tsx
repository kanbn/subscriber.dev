import Link from "next/link";
import { useState } from "react";
import {
  TbArrowLeft,
  TbArrowUpRight,
  TbBan,
  TbBell,
  TbBellOff,
  TbChevronRight,
  TbCircleCheck,
  TbMail,
  TbMailExclamation,
  TbPlayerPlay,
  TbTag,
  TbTagOff,
} from "react-icons/tb";

import type { ListSubscriberActivityResponseDtoActivityItem as Activity } from "@subscriber.dev/api-client/hooks";
import {
  useGetSubscriberEmail,
  useListSubscriberActivity,
} from "@subscriber.dev/api-client/hooks";
import { emailPreviewUrl } from "@subscriber.dev/shared/utils";

const pageSize = 10;
interface Props {
  environment: string;
  subscriberId: string;
  user: string;
}

const events = {
  email_sent: [TbMail, "Email sent"],
  email_bounced: [TbMailExclamation, "Email bounced"],
  workflow_started: [TbPlayerPlay, "Workflow started"],
  workflow_completed: [TbCircleCheck, "Workflow completed"],
  workflow_cancelled: [TbBan, "Workflow cancelled"],
  list_subscribed: [TbBell, "Subscribed to list"],
  list_unsubscribed: [TbBellOff, "Unsubscribed from list"],
  tag_added: [TbTag, "Tag added"],
  tag_removed: [TbTagOff, "Tag removed"],
  email_enabled: [TbBell, "Email enabled"],
  email_disabled: [TbBellOff, "Email disabled"],
} as const;

function Timestamp({ value }: { value: string }) {
  return (
    <time className="text-[11px] text-muted-foreground" dateTime={value}>
      {new Date(value).toLocaleString(undefined, {
        dateStyle: "medium",
        timeStyle: "short",
      })}
    </time>
  );
}

function Entry({
  environmentHref,
  event,
  select,
}: {
  environmentHref: string;
  event: Activity;
  select: (id: string) => void;
}) {
  const [Icon, label] = events[event.type];
  const id = event.hasPreview ? event.emailPublicId : null;
  const source = event.source;
  const sourceHref = source?.publicId
    ? environmentHref +
      (source.type === "list"
        ? "/subscribers/lists/"
        : source.type === "broadcast"
          ? "/broadcasts/"
          : "/workflows/") +
      encodeURIComponent(source.publicId)
    : null;
  const sourceLabel =
    source?.type === "broadcast" ? "Broadcast · " + source.name : source?.name;
  const summary = (
    <>
      <span className="flex size-6 shrink-0 items-center justify-center rounded-full border bg-background">
        <Icon
          size={14}
          aria-hidden="true"
          className={
            event.type === "email_bounced"
              ? "text-red-500"
              : "text-muted-foreground"
          }
        />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block font-medium">
          {label}
          {event.bounceType && " · " + event.bounceType + " bounce"}
        </span>
        {event.subject && (
          <span className="line-clamp-2 wrap-anywhere">{event.subject}</span>
        )}
        {event.tag && (
          <span className="block wrap-anywhere text-muted-foreground">
            {event.tag}
          </span>
        )}
        <Timestamp value={event.occurredAt} />
      </span>
    </>
  );
  return (
    <li className="relative flow-root pb-5 before:pointer-events-none before:absolute before:top-6 before:bottom-0 before:left-3 before:border-l last:before:hidden">
      {id ? (
        <button
          type="button"
          onClick={() => select(id)}
          className="-mx-2 -my-1 flex w-[calc(100%+1rem)] cursor-pointer items-start gap-3 rounded-md px-2 py-1 text-left hover:bg-border/30"
        >
          {summary}
          <TbChevronRight
            size={13}
            aria-hidden="true"
            className="shrink-0 self-center text-muted-foreground"
          />
        </button>
      ) : (
        <div className="flex items-start gap-3">{summary}</div>
      )}
      {source && (
        <div className="mt-1 ml-9 text-xs wrap-anywhere text-muted-foreground">
          {sourceHref ? (
            <Link
              href={sourceHref}
              target="_blank"
              rel="noopener noreferrer"
              prefetch={false}
              className="inline-flex max-w-full items-center gap-1 underline decoration-border underline-offset-2 hover:text-foreground"
            >
              <span className="min-w-0">{sourceLabel}</span>
              <TbArrowUpRight
                size={12}
                aria-hidden="true"
                className="shrink-0"
              />
            </Link>
          ) : (
            <>
              {sourceLabel}
              {source.type === "broadcast" && " (unavailable)"}
            </>
          )}
        </div>
      )}
    </li>
  );
}

function Loading() {
  return (
    <div role="status" aria-label="Loading activity" className="divide-y">
      {[0, 1, 2].map((i) => (
        <div key={i} className="space-y-2 py-4 motion-safe:animate-pulse">
          <div className="h-3 w-2/3 rounded bg-border" />
          <div className="h-3 w-1/2 rounded bg-border" />
        </div>
      ))}
    </div>
  );
}

// Only embedded images and explicit, non-action links may leave the inert template.
function previewDocument(html: string) {
  const template = document.createElement("template");
  template.innerHTML = html;
  template.content
    .querySelectorAll(
      "script,iframe,meta,base,form,object,embed,link,noscript,svg,math,title",
    )
    .forEach((el) => el.remove());
  template.content.querySelectorAll("*").forEach((el) => {
    const link =
      el.localName === "a"
        ? emailPreviewUrl(
            el.getAttribute("href") ?? "",
            [
              el.textContent,
              el.getAttribute("title"),
              el.getAttribute("aria-label"),
              el.querySelector("img")?.getAttribute("alt"),
            ].join(" "),
          )
        : null;
    for (const attribute of el.getAttributeNames()) {
      if (
        attribute.startsWith("on") ||
        [
          "href",
          "srcset",
          "ping",
          "attributionsrc",
          "download",
          "target",
          "rel",
          "referrerpolicy",
          "action",
          "background",
          "xlink:href",
        ].includes(attribute) ||
        (attribute === "src" &&
          (el.localName !== "img" ||
            !/^data:image\/(?:jpeg|png|webp|gif);base64,/i.test(
              el.getAttribute(attribute) ?? "",
            )))
      )
        el.removeAttribute(attribute);
    }
    if (link) {
      el.setAttribute("href", link.href);
      el.setAttribute("target", "_blank");
      el.setAttribute("rel", "noopener noreferrer");
      el.setAttribute("referrerpolicy", "no-referrer");
    }
  });
  return `<!doctype html><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:; base-uri 'none'; form-action 'none'"><style>body{overflow-wrap:anywhere}img,table{max-width:100%}</style>${template.innerHTML}`;
}

export function EmailDetail({
  environment,
  subscriberId,
  user,
  emailId,
  onBack,
  backLabel = "Back to activity",
  currentEmail,
}: Props & {
  emailId: string;
  onBack?: () => void;
  backLabel?: string;
  currentEmail?: string | null;
}) {
  const query = useGetSubscriberEmail(
    encodeURIComponent(subscriberId),
    encodeURIComponent(emailId),
    { inlineImages: "true" },
    {
      request: { headers: { "x-environment-id": environment } },
      query: {
        queryKey: [
          "dashboard",
          user,
          environment,
          "subscriber-activity",
          subscriberId,
          emailId,
          "inline-images",
        ],
        retry: false,
        gcTime: 0,
        refetchOnWindowFocus: false,
        refetchOnReconnect: false,
      },
    },
  );
  const email = query.data?.status === 200 ? query.data.data : undefined;
  return (
    <section className="space-y-5">
      {onBack && (
        <button
          type="button"
          onClick={onBack}
          className="inline-flex items-center gap-1.5 text-muted-foreground hover:text-foreground"
        >
          <TbArrowLeft size={14} />
          {backLabel}
        </button>
      )}
      {query.isError || (query.data && !email) ? (
        <p role="alert">
          Couldn’t load this email.{" "}
          <button
            type="button"
            className="underline"
            onClick={() => void query.refetch()}
          >
            Retry
          </button>
        </p>
      ) : !email ? (
        <Loading />
      ) : (
        <>
          <div>
            <h3 className="font-medium wrap-anywhere">
              {email.subject || "(No subject)"}
            </h3>
            {email.recipient ? (
              <p className="mt-1 wrap-anywhere">To {email.recipient}</p>
            ) : currentEmail ? (
              <p className="mt-1 wrap-anywhere">
                Current subscriber email · {currentEmail}
              </p>
            ) : null}
            <Timestamp value={email.sentAt} />
          </div>
          <iframe
            title="Sent email"
            sandbox="allow-popups allow-popups-to-escape-sandbox"
            referrerPolicy="no-referrer"
            className="h-[55vh] w-full rounded-md border bg-white"
            srcDoc={previewDocument(email.html)}
          />
        </>
      )}
    </section>
  );
}

export function SubscriberActivity(props: Props & { environmentHref: string }) {
  const { environment, subscriberId, user } = props;
  const [offset, setOffset] = useState(0);
  const [emailId, select] = useState<string>();
  const query = useListSubscriberActivity(
    encodeURIComponent(subscriberId),
    { limit: pageSize + 1, offset },
    {
      request: { headers: { "x-environment-id": environment } },
      query: {
        queryKey: [
          "dashboard",
          user,
          environment,
          "subscriber-activity",
          subscriberId,
          offset,
        ],
        retry: false,
      },
    },
  );
  if (emailId)
    return (
      <EmailDetail
        {...props}
        emailId={emailId}
        onBack={() => select(undefined)}
      />
    );
  if (query.isError)
    return (
      <p role="alert">
        Couldn’t load activity.{" "}
        <button
          type="button"
          className="underline"
          onClick={() => void query.refetch()}
        >
          Retry
        </button>
      </p>
    );
  const activity =
    query.data?.status === 200 ? query.data.data.activity : undefined;
  if (!activity) return <Loading />;
  if (!activity.length && !offset)
    return (
      <div className="flex flex-col items-center gap-2 py-14 text-muted-foreground">
        <TbMail size={20} />
        <p>No activity yet.</p>
      </div>
    );
  return (
    <section aria-label="Subscriber activity">
      <ol>
        {activity.slice(0, pageSize).map((event, i) => (
          <Entry
            environmentHref={props.environmentHref}
            event={event}
            key={offset + i}
            select={select}
          />
        ))}
      </ol>
      {(offset > 0 || activity.length > pageSize) && (
        <nav aria-label="Activity pages" className="flex gap-4 border-t pt-4">
          {offset > 0 && (
            <button
              className="underline"
              type="button"
              onClick={() => setOffset(offset - pageSize)}
            >
              Previous
            </button>
          )}
          {activity.length > pageSize && (
            <button
              className="underline"
              type="button"
              onClick={() => setOffset(offset + pageSize)}
            >
              Next
            </button>
          )}
        </nav>
      )}
    </section>
  );
}
