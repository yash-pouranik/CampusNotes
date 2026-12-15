'use strict';
const {resolveCommons}=require('../resourceMetadata');
function createTavilyAdapter({http,apiKey}) {
  if (!apiKey) throw new Error('TAVILY_API_KEY_REQUIRED');
  return async function search(q) {
    const {data}=await http.post('https://api.tavily.com/search',{
      query:q.query, search_depth:'basic', auto_parameters:false, topic:'general',
      max_results:10, include_domains:q.domains, include_answer:false,
      include_raw_content:false, include_images:false
    },{headers:{Authorization:'Bearer '+apiKey,'Content-Type':'application/json'},timeout:15000,maxRedirects:0,maxContentLength:1024*1024});
    if (!Array.isArray(data?.results)) throw new Error('INVALID_TAVILY_RESPONSE');
    return resolveCommons(http,data.results.slice(0,10));
  };
}
module.exports={createTavilyAdapter};
