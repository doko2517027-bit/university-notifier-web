import test from 'node:test';
import assert from 'node:assert/strict';
import {attendanceSaveErrorMessage as message} from '../owner2510044/attendance_save_error.mjs';
test('quota failure is explicitly unsaved, with a recovery path',()=>{
 for(const code of ['8','resource-exhausted','firestore/resource-exhausted']) {
  assert.match(message({code}),/利用上限/);
  assert.match(message({code}),/保存されていません/);
  assert.match(message({code}),/科目別の編集/);
 }
});
test('auth and network failures are distinguished',()=>{
 assert.match(message({code:'permission-denied'}),/再ログイン/);
 assert.match(message({code:'unavailable'}),/記録を確認/);
 assert.doesNotMatch(message({code:'unavailable'}),/利用上限/);
 assert.match(message({}),/保存できません/);
});
