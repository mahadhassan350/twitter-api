import test from 'node:test';
import assert from 'node:assert/strict';
import {buildVariables} from '../src/services/xGraphqlProvider.js';
import {normalizeResponse} from '../src/services/normalizer.js';

function tweet(id,author='123'){
 return {__typename:'Tweet',rest_id:id,core:{user_results:{result:{__typename:'User',rest_id:author,legacy:{id_str:author,screen_name:'sample'}}}},
  legacy:{id_str:id,full_text:'media post',extended_entities:{media:[{type:'photo',media_url_https:'https://pbs.twimg.com/media/sample.jpg'}]}}};
}
const cell=result=>({entryId:'media-entry',item:{itemContent:{itemType:'TimelineTweet',tweet_results:{result}}}});
const page=instructions=>({data:{user:{result:{__typename:'User',timeline:{timeline:{instructions}}}}}});
const normalize=(data,params={user_id:'123'})=>normalizeResponse('user','media',params,'x_graphql',data);

test('initial media requests drop captured cursors and caller cursors are used explicitly',()=>{
 const template={operationName:'UserMedia',variables:{userId:'999',count:40,cursor:'old-account-end-page'}};
 const first=buildVariables(template,'user','media',{user_id:'123',count:'40'});
 assert.equal(first.userId,'123');assert.equal(first.count,40);assert.equal(Object.hasOwn(first,'cursor'),false);
 assert.equal(template.variables.cursor,'old-account-end-page');
 assert.equal(buildVariables(template,'user','media',{user_id:'123',cursor:'caller-page'}).cursor,'caller-page');
 assert.equal(Object.hasOwn(buildVariables(template,'user','media',{user_id:'123',cursor:''}),'cursor'),false);
 assert.equal(buildVariables(template,'user','media',{user_id:'123',count:'1'}).count,40);
});

test('media grid and continuation modules return primary media posts without quoted posts or duplicates',()=>{
 const main=tweet('10');main.quoted_status_result={result:tweet('99','999')};
 const data=page([{type:'TimelineAddEntries',entries:[{content:{items:[cell({__typename:'TweetWithVisibilityResults',tweet:main})]}}]},
  {type:'TimelineAddToModule',moduleItems:[cell(main),cell(tweet('11'))]}]);
 assert.deepEqual(normalize(data).items.map(t=>t.id),['10','11']);
 assert.equal(normalize(data,{user_id:'123',count:'1'}).items.length,1);
});

test('media rejects upstream error bodies and missing timelines rather than accepting an empty success',()=>{
 assert.throws(()=>normalize({errors:[{code:88}]}),{statusCode:502,code:'upstream_graphql_error'});
 for(const data of [{},{data:{user:{result:{__typename:'User'}}}}])assert.throws(()=>normalize(data),{statusCode:502,code:'upstream_invalid_media_response'});
 assert.throws(()=>normalize(page([{type:'TimelineAddEntries',entries:[]}])) ,{statusCode:404,code:'no_user_media_results'});
});

test('media rejects undecodable entries and the wrong account rather than inventing media',()=>{
 assert.throws(()=>normalize(page([{entries:[{content:{items:[cell(tweet('10','456'))]}}]}])),{statusCode:502,code:'upstream_media_identity_mismatch'});
 const noMedia=tweet('10');delete noMedia.legacy.extended_entities;
 assert.throws(()=>normalize(page([{entries:[{content:{items:[cell(noMedia)]}}]}])),{statusCode:502,code:'upstream_invalid_media_response'});
});

test('media grid posts with real legacy card images retain their card without invented attachments',()=>{
 const post=tweet('10');delete post.legacy.extended_entities;
 post.card={legacy:{name:'summary_large_image',binding_values:[{key:'thumbnail_image',value:{image_value:{url:'https://pbs.twimg.com/card_img/sample.jpg'}}}]}};
 const result=normalize(page([{entries:[{content:{items:[cell(post)]}}]}]));
 assert.equal(result.items.length,1);assert.equal(result.items[0].media,undefined);
 assert.equal(result.items[0].card.image_url,'https://pbs.twimg.com/card_img/sample.jpg');
});
