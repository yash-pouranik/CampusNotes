'use strict';
const { createHash } = require('node:crypto');
const { sourceForUrl } = require('./sourceRegistry');
const TRACKING = /^(utm_[a-z0-9_]+|gclid|fbclid|msclkid)$/i;
const sha = value => createHash('sha256').update(value).digest('hex');
const clean = (value,max=300) => typeof value === 'string' ? value.replace(/[\u0000-\u001f\u007f]/g,' ').trim().slice(0,max) : '';
function normalizeUrl(value) {
  if (typeof value !== 'string' || value.length > 2048) return null;
  try {
    const u = new URL(value);
    if (!['http:','https:'].includes(u.protocol) || u.username || u.password || u.port) return null;
    u.hash = '';
    // Keep original parameter ordering and all meaningful parameters.
    for (const key of [...u.searchParams.keys()]) {
      if (TRACKING.test(key)) u.searchParams.delete(key);
    }
    return u.href;
  } catch { return null; }
}
function makeCandidate(raw, query, enabledSources) {
  const sourcePageUrl = normalizeUrl(raw.sourcePageUrl);
  const fileUrl = normalizeUrl(raw.fileUrl);
  const source = sourceForUrl(sourcePageUrl);
  if (!source || !enabledSources.some(s=>s.id===source.id)) return null;
  if (!fileUrl || sourceForUrl(fileUrl)?.id !== source.id || source.rightsHint==='link_only_default') return null;
  const title = clean(raw.title);
  if (!title) return null;
  const canonicalUrl = fileUrl || sourcePageUrl;
  return {
    _id: sha(canonicalUrl), canonicalUrl, sourcePageUrl, ...(fileUrl ? {fileUrl} : {}),
    title, sourceId: source.id, sourceName: source.name, provider: query.provider,
    subjectHint: clean(query.subjectName,150), subjectId: query.subjectId,
    queryKey: query.key, originalAuthor: clean(raw.originalAuthor,500),
    licenseHint: clean(raw.licenseHint,120), metadataVerified:raw.metadataVerified===true, metadataBytes:Number.isSafeInteger(raw.metadataBytes)?raw.metadataBytes:undefined, metadataEvidenceUrl:normalizeUrl(raw.metadataEvidenceUrl)||undefined, metadataEvidenceExcerpt:clean(raw.metadataEvidenceExcerpt,1000), providerRecordId: clean(raw.providerRecordId,120),
    status: 'discovered', rightsStatus: 'review_required',
    deliveryHint: source.rightsHint === 'link_only_default' ? 'external' : 'undecided',
    discoveredAt: new Date()
  };
}
// Subject names are DB data, not query syntax. Do not send student requests or personal data.
function planQueries(subjects, histories, enabledSources, {limit=20, now=Date.now(), zenodoEnabled=false, tavilyEnabled=true}={}) {
  const cooldown = 30*86400000;
  const history = new Map(histories.map(h=>[h._id,new Date(h.lastAttemptAt).getTime()]));
  const domains = enabledSources.flatMap(s=>s.hosts);
  const localDomains = enabledSources.filter(s=>['svvv','rgpv'].includes(s.id)).flatMap(s=>s.hosts);
  const academicDomains = enabledSources.filter(s=>s.id==='wikimedia').flatMap(s=>s.hosts);
  const choices = [];
  for (const subject of subjects) {
    const name=clean(subject.name,100).replace(/[^\p{L}\p{N} .&()+-]/gu,' ').replace(/\s+/g,' ').trim();
    if (!name || !subject._id || /^(all subjects|syllabus|miscellaneous|other|others)$/i.test(name)) continue;
    const coverage = Math.max(0,Number(subject.coverage)||0);
    const variants = [
      ...(tavilyEnabled && academicDomains.length ? [{provider:'tavily',kind:'lecture',query:name+' filetype:pdf teaching lecture notes Wikimedia Commons',domains:academicDomains},{provider:'tavily',kind:'tutorial',query:name+' filetype:pdf course textbook Wikimedia Commons',domains:academicDomains}] : []),
      ...(zenodoEnabled && enabledSources.some(s=>s.id==='zenodo') ? [{provider:'zenodo',kind:'teaching',query:name}] : [])
    ];
    for (const v of variants) {
      const key=sha(JSON.stringify([String(subject._id),v.provider,v.kind,v.query]));
      const last=history.get(key)||0;
      if (last && now-last<cooldown) continue;
      choices.push({...v,key,subjectId:String(subject._id),subjectName:name,coverage,last});
    }
  }
  choices.sort((a,b)=>a.coverage-b.coverage||a.last-b.last||a.kind.localeCompare(b.kind)||a.subjectId.localeCompare(b.subjectId));
  // One query per subject per round; avoid spending the whole run on a single subject.
  const selected=[], seen=new Map(); let zenodo=0;
  if(zenodoEnabled&&tavilyEnabled&&Math.min(20,limit)>1){const first=choices.find(c=>c.provider==='zenodo');if(first){selected.push(first);seen.set(first.subjectId,1);zenodo++;}}
  for(let round=0;round<4 && selected.length<Math.min(20,limit);round++) {
    for (const item of choices) {
      if (selected.some(x=>x.key===item.key) || (seen.get(item.subjectId)||0)>round || (item.provider==='zenodo' && zenodo>=5)) continue;
      selected.push(item);seen.set(item.subjectId,(seen.get(item.subjectId)||0)+1);
      if(item.provider==='zenodo')zenodo++;
      if(selected.length>=Math.min(20,limit))break;
    }
  }
  return selected;
}
module.exports={sha,clean,normalizeUrl,makeCandidate,planQueries};
