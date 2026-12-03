import { ensureUploadDir } from "../../../lib/agent/read";
import { mailStatus } from "../../../lib/mail";

/**
 * Liveness for Render. Does not call SIE or Postgres.
 * Probes the uploads disk so a missing/unwritable mount fails the deploy check.
 * `mail` is informational only (configured flag; never secrets) and does not affect health.
 */
export async function GET() {
  const uploads = await ensureUploadDir();
  const mail = mailStatus();
  if (!uploads.ok) {
    return Response.json(
      {
        ok: false,
        uploads: { ok: false, root: uploads.root, error: uploads.error ?? "unwritable" },
        mail: { configured: mail.configured, gap: mail.gap },
      },
      { status: 503 },
    );
  }
  return Response.json(
    {
      ok: true,
      uploads: { ok: true, root: uploads.root },
      mail: { configured: mail.configured, gap: mail.gap },
    },
    { status: 200 },
  );
}
