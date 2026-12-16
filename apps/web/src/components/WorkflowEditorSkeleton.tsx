export function EditorSkeleton({ workflow = false }: { workflow?: boolean }) {
  return (
    <section
      role="status"
      aria-label={workflow ? "Loading workflow editor" : "Loading broadcast"}
      aria-busy="true"
      className="flex min-h-full flex-1 flex-col"
    >
      <div
        aria-hidden="true"
        className="flex min-h-full flex-1 flex-col motion-safe:animate-pulse"
      >
        <div className="flex flex-wrap items-center justify-between gap-3 border-b px-5 py-4 md:px-6">
          <div className="h-4 w-52 rounded-xs bg-border" />
          <div className="h-[34px] w-60 max-w-full rounded-md bg-border" />
        </div>
        <div className="flex flex-1">
          <div className="min-w-0 flex-1 px-5 py-6 md:px-6 lg:px-8">
            <div
              className={
                workflow ? "space-y-5" : "mx-auto max-w-[960px] space-y-5"
              }
            >
              {workflow && (
                <>
                  <div className="border-b pb-3">
                    <div className="h-4 w-36 rounded-xs bg-border" />
                  </div>
                  <div className="h-4 w-28 rounded-xs bg-border" />
                </>
              )}
              <div className="divide-y border-b">
                {[1, 2].map((i) => (
                  <div key={i} className="py-[18px]">
                    <div className="h-3 w-2/5 rounded-xs bg-border" />
                  </div>
                ))}
              </div>
              <div className="h-6 w-44 rounded bg-border" />
              <div className="min-h-[420px] space-y-4 rounded-lg border p-6">
                {["w-3/4", "w-5/6", "w-1/2"].map((width) => (
                  <div
                    key={width}
                    className={"h-3 rounded-xs bg-border " + width}
                  />
                ))}
              </div>
            </div>
          </div>
          <div className="hidden w-80 shrink-0 space-y-6 border-l px-5 py-6 min-[1100px]:block">
            <div className="h-4 w-20 rounded-xs bg-border" />
            {[1, 2, 3, 4].map((i) => (
              <div key={i} className="space-y-2">
                <div className="h-3 w-2/3 rounded-xs bg-border" />
                <div className="h-3 w-1/3 rounded-xs bg-border" />
              </div>
            ))}
          </div>
        </div>
      </div>
    </section>
  );
}

export function WorkflowEditorSkeleton() {
  return <EditorSkeleton workflow />;
}
