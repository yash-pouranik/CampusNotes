'use strict';
const {normalizeUrl}=require('../discoveryCore');
function createTavilyAdapter({http,apiKey}) {
  if (!apiKey) throw new Error('TAVILY_API_KEY_REQUIRED');
  return async function search(q) {
    const {data}=await http.post('https://api.tavily.com/search',{
      query:q.query, search_depth:'basic', auto_parameters:false, topic:'general',
      max_results:10, include_domains:q.domains, include_answer:false,
      include_raw_content:false, include_images:false
    },{headers:{Authorization:'Bearer '+apiKey,'Content-Type':'application/json'},timeout:15000,maxRedirects:0,maxContentLength:1024*1024});
    if (!Array.isArray(data?.results)) throw new Error('INVALID_TAVILY_RESPONSE');
    return data.results.slice(0,10).map(r=>{
      const url=normalizeUrl(r?.url);
      return {title:r?.title,sourcePageUrl:url,fileUrl:url && /\.pdf$/i.test(new URL(url).pathname)?url:undefined};
    });
  };
}
module.exports={createTavilyAdapter};
