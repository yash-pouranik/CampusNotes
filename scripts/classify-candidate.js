'use strict';
require('dotenv').config();
const mongoose=require('mongoose');
const {classifyValidated}=require('../services/ingestion/classification.service');
async function main(){
 const [id,...rest]=process.argv.slice(2);
 if(!id||rest.length||!process.env.MONGODB_URI)throw new Error('INVALID_CONFIGURATION');
 await mongoose.connect(process.env.MONGODB_URI,{serverSelectionTimeoutMS:10000});
 console.log(JSON.stringify(await classifyValidated(id)));
}
main().catch(e=>{console.error('Classification deferred:',typeof e?.code==='string'&&/^AI_[A-Z_]+$/.test(e.code)?e.code:'AI_CLASSIFICATION_FAILED');process.exitCode=1;}).finally(()=>mongoose.disconnect());
