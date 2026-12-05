import test from 'node:test';
import assert from 'node:assert/strict';
import {assess} from '../scripts/auditDeployedSemantics.js';
test('audit never accepts an HTTP-success-shaped error, empty collection or placeholder',()=>{
  assert.equal(assess('/search',{data:{items:[],source:'x_graphql'}}).verdict,'empty_unverified');
  assert.equal(assess('/search',{data:{items:[{source:'x_graphql'}]}}).verdict,'invalid_payload');
  assert.equal(assess('/search',{error:{code:'failed'}}).verdict,'application_error');
});
test('audit rejects unrelated identity records and incomplete requested sets',()=>{
  assert.equal(assess('/user/info',{data:{user:{id:'12',username:'other'}}},{username:'wanted'}).verdict,'identity_mismatch');
  assert.equal(assess('/posts/details-by-ids',{data:{tweets:[{id:'12',text:'real'}]}},{tweet_ids:'12,13'}).verdict,'identity_mismatch');
});
test('audit distinguishes genuinely exhausted smaller batches from premature partial batches',()=>{
  const body={ids:['12','13'],count:2,complete:true};
  assert.equal(assess('/batch/follow-ids',body,{limit:5000}).verdict,'data_verified');
  assert.equal(assess('/batch/follow-ids',{...body,complete:false},{limit:5000}).verdict,'invalid_payload');
  assert.equal(assess('/batch/follow-ids',{ids:['12','12'],count:2,complete:true},{limit:5000}).verdict,'invalid_payload');
});
test('audit verifies relationship source, targets, flags and uniqueness',()=>{
  const input={source_user_id:'1',target_user_ids:['2','3']};
  const relationship=id=>({target_user_id:id,following:false,followed_by:true});
  const good={source_user_id:'1',relationships:[relationship('2'),relationship('3')]};
  assert.equal(assess('/batch/relationships',good,input).verdict,'data_verified');
  assert.equal(assess('/batch/relationships',{...good,relationships:[relationship('2'),relationship('2')]},input).verdict,'identity_mismatch');
});
test('mixed timeline cards require actual posts and reject unknown placeholders',()=>{
  const cards=[{type:'tweet',id:'1',text:'post'},{type:'user',id:'2',username:'author'}];
  assert.equal(assess('/community/posts',{data:{items:cards}}).verdict,'data_verified');
  assert.equal(assess('/community/posts',{data:{items:[cards[1]]}}).verdict,'empty_unverified');
  assert.equal(assess('/community/posts',{data:{items:[...cards,{source:'x_graphql'}]}}).verdict,'response_quality_issue');
});
