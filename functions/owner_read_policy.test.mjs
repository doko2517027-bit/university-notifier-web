import test from 'node:test';
import assert from 'node:assert/strict';
import {createOwnerReadPolicy} from '../owner2510044/owner_read_policy.mjs';
import {personalCurriculum,matchesPersonalCurriculum} from '../owner2510044/owner_curriculum_fallback.mjs';
test('reads return data and preserve denied access',async()=>{
 const policy=createOwnerReadPolicy();assert.equal(await policy.read(()=>42),42);
 await assert.rejects(policy.read(()=>Promise.reject({code:'permission-denied'})),e=>e.code==='permission-denied');
});
test('stalled read ends, allowing retry',async()=>{
 const policy=createOwnerReadPolicy({timeoutMs:10});
 await assert.rejects(policy.read(()=>new Promise(()=>{})),e=>e.code==='deadline-exceeded');
 assert.equal(await policy.read(()=>9),9);
});
test('quota stops repeat reads until explicit retry',async()=>{
 let calls=0,stored=0;const policy=createOwnerReadPolicy({getBlocked:()=>stored,setBlocked:v=>stored=v});
 await assert.rejects(policy.read(()=>{calls++;throw {code:8};}));
 await assert.rejects(policy.read(()=>{calls++;}),e=>e.code==='resource-exhausted');assert.equal(calls,1);
 policy.clear();assert.equal(stored,0);assert.equal(await policy.read(()=>5),5);
});
test('missing curriculum retains identity without inventing graduation rules',()=>{
 const c=personalCurriculum({user:{curriculumId:'saved'},department:'nursing',major:'a'});
 assert.equal(c.curriculumId,'saved');assert.equal(c.graduationCredits,0);assert.equal(c.personalFallback,true);
 assert.equal(matchesPersonalCurriculum({department:'other'},c),false);
 assert.equal(matchesPersonalCurriculum({department:'nursing',major:'a'},c),true);
});
