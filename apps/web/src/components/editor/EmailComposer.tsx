import dynamic from "next/dynamic";
import { useQuery } from "@tanstack/react-query";
import { useEffect, useState } from "react";

import type { EmailContentDto } from "@subscriber.dev/api-client/hooks";
import { previewEmail } from "@subscriber.dev/api-client/hooks";

import { errorMessage } from "../errorMessage";
import { emailMedia } from "./emailMedia";
import { canEditVisually } from "./html";

const EmailEditor = dynamic(
  () => import("./EmailEditor").then((m) => m.EmailEditor),
  {
    ssr: false,
    loading: () => (
      <div className="min-h-80 motion-safe:animate-pulse">Loading editor…</div>
    ),
  },
);
const tab =
  "rounded-md px-2.5 py-1.5 text-muted-foreground hover:text-foreground aria-pressed:bg-border/50 aria-pressed:text-foreground disabled:opacity-40";

export function EmailComposer({
  content,
  environment,
  user,
  readOnly,
  onChange,
  onError,
  onRendered,
}: {
  content: EmailContentDto;
  environment: string;
  user: string;
  readOnly: boolean;
  onChange: (value: string) => void;
  onError: (message: string) => void;
  onRendered?: (success: boolean) => void;
}) {
  const [unsupportedBody, setUnsupportedBody] = useState<string>();
  const [selectedMode, setMode] = useState<"Edit" | "HTML" | "Preview">(() =>
    !readOnly && canEditVisually(content.body, content.layout ?? "default")
      ? "Edit"
      : "Preview",
  );
  const [mobile, setMobile] = useState(false);
  const mode =
    selectedMode === "Edit" && content.layout === "none"
      ? "Preview"
      : selectedMode;
  const visual =
    mode === "Edit" ||
    (unsupportedBody !== content.body &&
      canEditVisually(content.body, content.layout ?? "default"));
  return (
    <section className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1">
          {!readOnly && (
            <button
              type="button"
              className={tab}
              disabled={!visual}
              aria-pressed={mode === "Edit"}
              onClick={() => setMode("Edit")}
            >
              Edit
            </button>
          )}
          <button
            type="button"
            className={tab}
            aria-pressed={mode === "HTML"}
            onClick={() => setMode("HTML")}
          >
            HTML
          </button>
          <button
            type="button"
            className={tab}
            aria-pressed={mode === "Preview"}
            onClick={() => setMode("Preview")}
          >
            Preview
          </button>
        </div>
        {mode === "Preview" && (
          <div className="flex gap-1">
            <button
              type="button"
              className={tab}
              aria-pressed={!mobile}
              onClick={() => setMobile(false)}
            >
              Desktop
            </button>
            <button
              type="button"
              className={tab}
              aria-pressed={mobile}
              onClick={() => setMobile(true)}
            >
              Mobile
            </button>
          </div>
        )}
      </div>
      <div className="min-h-[420px] overflow-hidden rounded-lg border bg-background">
        {mode === "Preview" ? (
          <RenderedEmail
            content={content}
            environment={environment}
            user={user}
            mobile={mobile}
            onRendered={onRendered}
          />
        ) : mode === "HTML" ? (
          <textarea
            value={content.body}
            onChange={(e) => {
              onChange(e.target.value);
            }}
            readOnly={readOnly}
            spellCheck={false}
            aria-label="Email HTML"
            placeholder="Paste your HTML template…"
            className="block min-h-[420px] w-full resize-y bg-transparent p-4 font-mono text-[13px] outline-none"
          />
        ) : (
          <div className="mx-auto max-w-[648px] px-5 pt-8 pb-12 sm:px-6 sm:pt-10 sm:pb-16">
            <EmailEditor
              html={content.body}
              media={emailMedia(environment, onError)}
              onChange={onChange}
              onReady={() => undefined}
              onUnsupported={() => {
                setUnsupportedBody(content.body);
                setMode("Preview");
              }}
            />
          </div>
        )}
      </div>
    </section>
  );
}

function RenderedEmail({
  content,
  environment,
  user,
  mobile,
  onRendered,
}: {
  content: EmailContentDto;
  environment: string;
  user: string;
  mobile: boolean;
  onRendered?: (success: boolean) => void;
}) {
  const [subject, setSubject] = useState(content.subject);
  const [previewText, setPreviewText] = useState(content.previewText);
  useEffect(() => {
    const timer = setTimeout(() => {
      setSubject(content.subject);
      setPreviewText(content.previewText);
    }, 300);
    return () => clearTimeout(timer);
  }, [content.subject, content.previewText]);
  const sample = { ...content, subject, previewText };
  const pending =
    subject !== content.subject || previewText !== content.previewText;
  const preview = useQuery({
    queryKey: ["dashboard", user, environment, "email-preview", sample],
    gcTime: 0,
    retry: false,
    refetchOnWindowFocus: false,
    queryFn: async () => {
      const response = await previewEmail(sample, {
        headers: { "x-environment-id": environment },
      });
      return response.data;
    },
  });
  useEffect(() => {
    onRendered?.(preview.isSuccess && !pending);
  }, [onRendered, preview.isSuccess, pending]);
  if (pending)
    return (
      <p role="status" className="p-5">
        Updating preview…
      </p>
    );
  if (preview.isError)
    return (
      <p className="p-5" role="alert">
        {errorMessage(preview.error, "Couldn’t render this email.")}{" "}
        <button
          type="button"
          className="underline"
          onClick={() => void preview.refetch()}
        >
          Retry
        </button>
      </p>
    );
  if (!preview.data)
    return (
      <p role="status" className="p-5">
        Rendering email…
      </p>
    );
  return (
    <>
      <div className="space-y-1 border-b p-4">
        <p className="font-medium break-words">
          {preview.data.subject || "(No subject)"}
        </p>
        <p className="text-muted-foreground">
          Personalized with your account details
        </p>
      </div>
      <iframe
        title="Email preview"
        sandbox=""
        srcDoc={preview.data.html}
        className={
          "mx-auto block h-[65vh] w-full bg-white " +
          (mobile ? "max-w-[375px] border-x" : "")
        }
      />
    </>
  );
}
