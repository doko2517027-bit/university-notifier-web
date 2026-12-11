const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const read=file=>fs.readFileSync(path.join(__dirname,'../owner2510044',file),'utf8');
for(const studentNumber of ['2510044','2510058'])test('nursing tab visibility for '+studentNumber,()=>{
 let removed=false;const nursing={remove(){removed=true}},admin={setAttribute(){},isConnected:true};
 const nav={querySelectorAll:()=>[],querySelector:selector=>selector.includes('nursing.html')?(removed?null:nursing):admin};
 const document={querySelectorAll:selector=>selector==='.bottom-nav'?[nav]:selector==='a[href="nursing.html"]'?[nursing]:[]};
 const source=read('common.js').match(/function ensureOwnerAdminNavTab\(\) \{[\s\S]*?\n\}/)[0];
 vm.runInNewContext(source+';ensureOwnerAdminNavTab();',{document,studentNumber});assert.equal(removed,studentNumber==='2510058');
});
test('nursing store rejects 2510058 before any Firestore request',()=>{
 const guard=read('nursing_store.js').match(/function owner\(\) \{[^\n]+/)[0];
 assert.throws(()=>vm.runInNewContext(guard+';owner();',{auth:{currentUser:{uid:'caremate-2510058'}}}),/2510044専用/);
 assert.doesNotThrow(()=>vm.runInNewContext(guard+';owner();',{auth:{currentUser:{uid:'caremate-2510044'}}}));
});
