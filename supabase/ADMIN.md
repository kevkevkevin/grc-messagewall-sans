The admin page is `admin.html`, linked from the public message wall.

Setup:

1. Apply `admin-schema.sql` in the Supabase SQL editor after the main `schema.sql`.
2. Deploy `functions/message-wall-admin/index.ts` as `message-wall-admin`. The function implements its own session authentication, so its platform JWT check must be off (`config.toml`).
3. Set the production Edge Function secret `SANS_ADMIN_PASSKEY` to the admin passkey. Keep this value out of browser code and source control.

Admin sessions expire after four hours and are revoked on sign-out. Only token hashes are stored in `wall_admin_sessions`; public roles have no access to session or login-limit tables. Each list, delete, and import request checks the session on the server. Public guest permissions stay read/insert only.

CSV export respects the dashboard search. It includes `id`, `name`, `mode`, `content`, `created_at`, and a `csv_escaped_fields` column that makes spreadsheet formula escaping reversible on re-import. CSV import previews the first five messages, validates every row, ignores original IDs, and inserts the entire file in one transaction. It adds new messages rather than replacing existing ones. Imports are limited to 5 MB / 5,000 messages, and date values must include a timezone. The dashboard displays times in Asia/Riyadh.

Run the dependency-free security and CSV checks in PowerShell:

```powershell
Get-Content -Raw tests/admin.test.mjs | node --experimental-vm-modules --input-type=module
```
