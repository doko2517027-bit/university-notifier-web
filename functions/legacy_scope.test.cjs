const test=require('node:test');const assert=require('node:assert/strict');
const {initializeApp}=require('firebase-admin/app');initializeApp({projectId:'demo-legacy-scope'});
const {withLegacyScope,legacyNumber}=require('./legacy_scope.cjs');const scoped=require('./owner2510044/owner_admin.cjs');
test('concurrent requests retain separate account namespaces across async work',async()=>{
 const read=number=>withLegacyScope(number,async()=>{await new Promise(r=>setImmediate(r));return [legacyNumber(),scoped.getFirestore().doc('users/'+number).path];});
 assert.deepEqual(await Promise.all([read('2510044'),read('2510058')]),[['2510044','legacyCareMate/2510044/users/2510044'],['2510058','legacyCareMate/2510058/users/2510058']]);
 assert.throws(()=>withLegacyScope('2510099',()=>{}));
});
test('member cannot target owner Authentication identity',()=>withLegacyScope('2510058',()=>{assert.throws(()=>scoped.getAuth().updateUser('caremate-2510044',{}));}));
