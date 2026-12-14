'use strict';
function parseZenodo(data) {
  if (!Array.isArray(data?.hits?.hits)) throw new Error('INVALID_ZENODO_RESPONSE');
  const candidates=[];
  for (const record of data.hits.hits.slice(0,10)) {
    if(!record || typeof record!=='object')continue;
    const m=record.metadata||{};
    if (m.access_right!=='open' || !/^\d+$/.test(String(record.id))) continue;
    const sourcePageUrl='https://zenodo.org/records/'+record.id;
    for (const file of (Array.isArray(record.files)?record.files:[]).slice(0,20)) {
      if (!file || !/\.pdf$/i.test(file.key||'') || !file.links?.self) continue;
      candidates.push({title:m.title,sourcePageUrl,fileUrl:file.links.self,originalAuthor:(Array.isArray(m.creators)?m.creators:[]).slice(0,8).map(c=>c.name).filter(Boolean).join('; '),licenseHint:m.license?.id,providerRecordId:String(record.id)});
      if(candidates.length>=10)return candidates;
    }
  }
  return candidates;
}
function createZenodoAdapter({http,token}) {
  return async function search(q) {
    const phrase=q.query.replace(/[^\p{L}\p{N} .&()-]/gu,' ').trim();
    const {data}=await http.get('https://zenodo.org/api/records',{
      params:{q:'access_right:open AND "'+phrase+'" AND ("lecture notes" OR "teaching material" OR "course material")',size:10,page:1,sort:'bestmatch'},
      headers:{Accept:'application/json','User-Agent':'CampusNotesDiscovery/1.0 (+https://campusnotes.bitbros.in)',...(token?{Authorization:'Bearer '+token}:{})},
      timeout:15000,maxRedirects:0,maxContentLength:2*1024*1024
    });
    return parseZenodo(data);
  };
}
module.exports={createZenodoAdapter,parseZenodo};
