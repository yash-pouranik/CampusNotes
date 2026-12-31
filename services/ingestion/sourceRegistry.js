'use strict';
// This registry authorizes metadata discovery only, NEVER fetching or republication.
const SOURCES = Object.freeze([
  { id:'mit-ocw', name:'MIT OpenCourseWare', hosts:['ocw.mit.edu'], policyUrl:'https://ocw.mit.edu/pages/privacy-and-terms-of-use/', rightsHint:'item_specific_nc_review', provider:'tavily' },
  { id:'openstax', name:'OpenStax', hosts:['openstax.org','www.openstax.org'], policyUrl:'https://help.openstax.org/s/article/Licensing-information-of-OpenStax-textbooks', rightsHint:'item_specific_review', provider:'tavily' },
  { id:'open-textbook-library', name:'Open Textbook Library', hosts:['open.umn.edu'], policyUrl:'https://open.umn.edu/opentextbooks', rightsHint:'item_specific_review', provider:'tavily' },
  { id:'oer-commons', name:'OER Commons', hosts:['oercommons.org','www.oercommons.org'], policyUrl:'https://oercommons.org/', rightsHint:'item_specific_review', provider:'tavily' },
  { id:'wikimedia', name:'Wikimedia Commons', hosts:['commons.wikimedia.org','upload.wikimedia.org'], policyUrl:'https://commons.wikimedia.org/wiki/Commons:Licensing', rightsHint:'item_specific_review', provider:'tavily' },
  { id:'zenodo', name:'Zenodo', hosts:['zenodo.org','www.zenodo.org'], policyUrl:'https://developers.zenodo.org/', rightsHint:'item_specific_review', provider:'zenodo' },
  { id:'svvv', name:'SVVV', hosts:['svvv.edu.in','www.svvv.edu.in','campusscout.svvv.edu.in'], policyUrl:'https://svvv.edu.in/', rightsHint:'link_only_default', provider:'tavily' },
  { id:'rgpv', name:'RGPV', hosts:['rgpv.ac.in','www.rgpv.ac.in'], policyUrl:'https://www.rgpv.ac.in/', rightsHint:'link_only_default', provider:'tavily' },
  { id:'nptel', name:'NPTEL', hosts:['nptel.ac.in','www.nptel.ac.in','archive.nptel.ac.in'], policyUrl:'https://nptel.ac.in/', rightsHint:'link_only_default', provider:'tavily' }
].map(s => Object.freeze({...s, hosts:Object.freeze(s.hosts), allowFileFetch:false, allowAutoPublish:false})));

function sourceForUrl(value) {
  try {
    const u = new URL(value);
    if (u.protocol !== 'https:' || u.username || u.password || u.port) return null;
    return SOURCES.find(s => s.hosts.includes(u.hostname)) || null;
  } catch { return null; }
}
function getEnabledSources(disabled = '') {
  const ids = new Set(String(disabled).split(',').map(x=>x.trim()).filter(Boolean));
  return SOURCES.filter(s => !ids.has(s.id));
}
module.exports = { SOURCES, sourceForUrl, getEnabledSources };
