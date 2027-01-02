'use strict';
// Kills old static Cloudinary links by moving note files to authenticated delivery.
//   node scripts/protect-files.js                      list only, changes nothing
//   node scripts/protect-files.js --apply --limit 1    test on one note first
//   node scripts/protect-files.js --apply              all remaining notes
//   node scripts/protect-files.js --rollback --limit 1 make files public again
require('dotenv').config();
const mongoose = require('mongoose');
const Note = require('../models/note');
const { parseAsset, moveAsset, moveNoteFile } = require('../services/fileAccess');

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
  const urlOfType = type => ({ $regex: `^https://res\\.cloudinary\\.com/[^/]+/(raw|image)/${type}/` });
  // Rollback also picks up moves that stopped before the new URL was saved.
  const filter = rollback
    ? { $or: [{ fileUrl: urlOfType(from) }, { fileMoveTo: 'authenticated', fileUrl: urlOfType(to) }] }
    : { fileUrl: urlOfType(from) };
  const notes = await Note.find(filter).select('title fileUrl').lean();
  const urls = [...new Set(notes.map(n => n.fileUrl))];
  console.log(`${urls.length} file(s) to move from "${from}" to "${to}"`);

  let done = 0, failed = 0;
  for (const url of urls.slice(0, limit)) {
    const title = notes.find(n => n.fileUrl === url).title;
    if (!apply) { console.log(`  would move: ${title} (${parseAsset(url)?.cloudName})`); continue; }
    try {
      let current = url;
      // Finish a half-done move first so there is a consistent state to reverse.
      if (parseAsset(url).type === to) {
        current = await moveAsset(url, from);
        await Note.updateMany({ fileUrl: url }, { $set: { fileUrl: current } });
      }
      const next = await moveNoteFile(Note, current, to);
      done++;
      console.log(`  moved: ${title}\n    old: ${url}\n    new: ${next}`);
    } catch (err) {
      failed++;
      console.error(`  FAILED: ${title}: ${err.message || err.error?.message}`);
    }
  }
  if (apply) console.log(`moved=${done} failed=${failed}`);
  else console.log('Nothing changed. Add --apply to move files.');
  if (failed) process.exitCode = 1;
}

main()
  .catch(err => { console.error(err.message); process.exitCode = 1; })
  .finally(() => mongoose.disconnect());
