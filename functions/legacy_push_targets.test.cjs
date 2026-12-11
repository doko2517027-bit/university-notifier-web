const test=require('node:test'),assert=require('node:assert/strict');const {collectPushTargets}=require('./owner2510044/push_targets.cjs');
const subscription=id=>({endpoint:'https://web.push.apple.com/'+id,keys:{p256dh:'key',auth:'secret'}});
const device=id=>({id,data:()=>subscription(id),ref:{id}});
test('a valid old iPhone registration remains a target even when another device exists',()=>{const rows=collectPushTargets([device('device')],{subscription:subscription('old-phone')});assert.deepEqual(rows.map(x=>x.deviceId),['device','legacy-subscription']);});
test('same endpoint in different storage formats receives only one notification',()=>{assert.equal(collectPushTargets([device('phone')],{subscription:subscription('phone'),pushSubscription:subscription('other')}).length,2);});
test('exclusions and malformed subscriptions remain filtered',()=>{assert.equal(collectPushTargets([device('phone')],{subscription:{endpoint:'http://bad'}},['phone']).length,0);});
