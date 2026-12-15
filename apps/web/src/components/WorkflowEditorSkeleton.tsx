export function WorkflowEditorSkeleton() {
  return (
    <section
      aria-label="Loading workflow editor"
      aria-busy="true"
      className="space-y-5"
    >
      <div aria-hidden="true" className="space-y-5 motion-safe:animate-pulse">
        <div className="h-5 w-48 rounded-xs bg-border" />
        <div className="flex gap-2 border-b pb-3">
          <div className="h-7 w-24 rounded bg-border" />
          <div className="h-7 w-20 rounded bg-border" />
        </div>
        <div className="space-y-4 rounded-lg border p-5">
          <div className="h-4 w-2/5 rounded-xs bg-border" />
          <div className="h-8 border-y" />
          <div className="min-h-64 space-y-3">
            {["w-3/4", "w-5/6", "w-1/2"].map((width) => (
              <div
                key={width}
                className={`h-3 rounded-xs bg-border ${width}`}
              />
            ))}
          </div>
        </div>
      </div>
    </section>
  );
}
