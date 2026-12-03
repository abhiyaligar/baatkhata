import { ensureUploadDir } from "../../../lib/agent/read";

/**
 * Liveness for Render. Does not call SIE or Postgres.
 * Probes the uploads disk so a missing/unwritable mount fails the deploy check.
 */
export async function GET() {
  const uploads = await ensureUploadDir();
  if (!uploads.ok) {
    return Response.json(
      {
        ok: false,
        uploads: { ok: false, root: uploads.root, error: uploads.error ?? "unwritable" },
      },
      { status: 503 },
    );
  }
  return Response.json(
    { ok: true, uploads: { ok: true, root: uploads.root } },
    { status: 200 },
  );
}
