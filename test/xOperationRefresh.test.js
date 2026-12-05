import assert from 'node:assert/strict';
import test from 'node:test';

import { mainBundleUrl, queryIdFromBundle, communityBundleUrl, jobSearchBundleUrl } from '../src/services/xWebBundle.js';

test('finds only the current X main bundle on the expected host', () => {
  assert.equal(
    mainBundleUrl('<script src="https://abs.twimg.com/responsive-web/client-web/main.abc123.js"></script>'),
    'https://abs.twimg.com/responsive-web/client-web/main.abc123.js'
  );
  assert.equal(mainBundleUrl('<script src="https://example.com/responsive-web/client-web/main.abc123.js">'), null);
  assert.equal(mainBundleUrl('<script src="https://abs.twimg.com/responsive-web/client-web/main.abc123.js?x=1">'), null);
});

test('discovers community lazy-bundle URL from current runtime metadata and Relay query IDs',()=>{
  const html='<script src="https://abs.twimg.com/responsive-web/client-web/main.abc123.js"></script><script>t.u=e=>(({90966:"bundle.Communities"}[e]||e)+"."+{90966:"bf2b60b8f8673b5a"})[e]+"a.js"</script>';
  assert.equal(communityBundleUrl(html),'https://abs.twimg.com/responsive-web/client-web/bundle.Communities.bf2b60b8f8673b5aa.js');
  assert.equal(communityBundleUrl(html.replace('bundle.Communities','bundle.Other')),null);
  assert.equal(jobSearchBundleUrl(html.replace('bundle.Communities','bundle.JobSearch')),'https://abs.twimg.com/responsive-web/client-web/bundle.JobSearch.bf2b60b8f8673b5aa.js');
  assert.equal(queryIdFromBundle('params:{id:"live_id",metadata:t,name:"CommunitiesSearchQuery",operationKind:"query",text:null}','CommunitiesSearchQuery'),'live_id');
  assert.equal(queryIdFromBundle('params:{id:"other",metadata:t,name:"OtherQuery",operationKind:"query",text:null}','CommunitiesSearchQuery'),null);
});

test('extracts the requested operation query ID without matching similarly named operations', () => {
  const bundle = 'queryId:"other",operationName:"BookmarkSearchTimeline";queryId:"new_123-A",operationName:"SearchTimeline"';
  assert.equal(queryIdFromBundle(bundle, 'SearchTimeline'), 'new_123-A');
  assert.equal(queryIdFromBundle(bundle, 'OtherOperation'), null);
  assert.equal(queryIdFromBundle(bundle, 'SearchTimeline|.*'), null);
});
