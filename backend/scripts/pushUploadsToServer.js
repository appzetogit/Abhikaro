// One-time backfill: push every local public/uploads file to the server (server skips existing).
// Usage (from backend/): node scripts/pushUploadsToServer.js
import 'dotenv/config';
import fs from 'fs';
import path from 'path';
import { uploadsRoot } from '../shared/utils/cloudinaryService.js';

const origin = (process.env.UPLOADS_SYNC_ORIGIN || '').replace(/\/+$/, '');
const secret = process.env.UPLOADS_SYNC_SECRET;
if (!origin || !secret) {
  console.error('Set UPLOADS_SYNC_ORIGIN and UPLOADS_SYNC_SECRET in backend/.env');
  process.exit(1);
}

let sent = 0, skipped = 0, failed = 0;
for (const entry of fs.readdirSync(uploadsRoot, { recursive: true, withFileTypes: true })) {
  if (!entry.isFile()) continue;
  const abs = path.join(entry.parentPath, entry.name);
  const rel = '/uploads/' + path.relative(uploadsRoot, abs).split(path.sep).join('/');
  try {
    // Already on server → skip without re-uploading the bytes
    const head = await fetch(`${origin}${rel.split('/').map(encodeURIComponent).join('/')}`, { method: 'HEAD' });
    if (head.ok) { skipped++; continue; }
    const res = await fetch(`${origin}/api/uploads-sync?path=${encodeURIComponent(rel)}`, {
      method: 'POST',
      headers: { 'x-sync-secret': secret, 'Content-Type': 'application/octet-stream' },
      body: fs.readFileSync(abs),
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) { failed++; console.warn(`✗ ${res.status} ${rel}`); }
    else if (json.skipped) skipped++;
    else { sent++; console.log(`✓ ${rel}`); }
  } catch (err) {
    failed++; console.warn(`✗ ${rel}: ${err.message}`);
  }
}
console.log(`Done. sent=${sent} skipped=${skipped} failed=${failed}`);
process.exit(failed ? 1 : 0);
