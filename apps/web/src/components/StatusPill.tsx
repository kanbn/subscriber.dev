export function StatusPill({ status }: { status: string }) {
  return (
    <span className="inline-flex rounded-md border px-1.5 py-0.5 text-[11px] text-muted-foreground capitalize">
      {status}
    </span>
  );
}
