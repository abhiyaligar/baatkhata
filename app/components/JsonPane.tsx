export function JsonPane({ payload, label = "Order JSON" }: { payload: unknown; label?: string }) {
  return (
    <pre className="json-pane" tabIndex={0} aria-label={label}>
      {JSON.stringify(payload, null, 2)}
    </pre>
  );
}
