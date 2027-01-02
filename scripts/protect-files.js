'use strict';
// Kills old static Cloudinary links by moving note files to authenticated delivery.
//   node scripts/protect-files.js                      list only, changes nothing
//   node scripts/protect-files.js --apply --limit 1    test on one note first
//   node scripts/protect-files.js --apply              all remaining notes
//   node scripts/protect-files.js --rollback --limit 1 make files public again
require('dotenv').config();
const mongoose = require('mongoose');
const Note = require('../models/note');
const { parseAsset } = require('../services/fileAccess');
const { pendingFiles, moveFiles } = require('../services/protectFiles');

async function main() {
  const args = process.argv.slice(2);
  const rollback = args.includes('--rollback');
  const apply = rollback || args.includes('--apply');
  const limitAt = args.indexOf('--limit');
  const limit = limitAt === -1 ? Infinity : Number(args[limitAt + 1]);
  if (!(limit > 0)) throw new Error('--limit needs a positive number');

  await mongoose.connect(process.env.MONGODB_URI);
  const from = rollback ? 'authenticated' : 'upload';
  const to = rollback ? 'upload' : 'authenticated';
  const files = await pendingFiles(Note, { rollback });
  console.log(`${files.length} file(s) to move from "${from}" to "${to}"`);

  let failed = 0;
  if (!apply) {
    for (const f of files.slice(0, limit)) console.log(`  would move: ${f.title} (${parseAsset(f.url)?.cloudName})`);
    console.log('Nothing changed. Add --apply to move files.');
  } else {
    const results = await moveFiles(Note, files, { rollback, limit });
    for (const r of results) {
      if (r.ok) console.log(`  moved: ${r.title}\n    old: ${r.old}\n    new: ${r.next}`);
      else console.error(`  FAILED: ${r.title}: ${r.error}`);
    }
    failed = results.filter(r => !r.ok).length;
    console.log(`moved=${results.length - failed} failed=${failed}`);
  }
  if (failed) process.exitCode = 1;
}

main()
  .catch(err => { console.error(err.message); process.exitCode = 1; })
  .finally(() => mongoose.disconnect());
