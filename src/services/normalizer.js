export function normalizeResponse(domain, endpoint, params, provider, data) {
  if (provider !== 'x_graphql') {
    return data?.normalized || data;
  }

  // GraphQL may send HTTP 200 alongside errors or partial data. Such a body
  // must not turn into a successful empty collection in any normalizer branch.
  const optionalListAssetErrors = domain === 'list' && Array.isArray(data?.errors) && data.errors.length > 0
    && data.errors.every(error=>Number(error.code)===214 && Array.isArray(error.path)
      && error.path.slice(-3).join('.')==='list.default_banner_media_results.result')
    && listsFromGraphQL(data).some(list=>/^[0-9]{1,19}$/.test(String(list.id)) && list.name);
  if (domain === 'user' && endpoint === 'info') {
    const user = data?.data?.user;
    const unavailable = user === null || (user && (Object.keys(user).length === 0 ||
      user.result === null || ['UserUnavailable', 'UserTombstone'].includes(user.result?.__typename)));
    const emptyData = data?.data && typeof data.data === 'object' && !Array.isArray(data.data)
      && Object.keys(data.data).length === 0;
    if (!data?.errors?.length && (emptyData || unavailable)) {
      resourceNotFound('account');
    }
  }
  if (!optionalListAssetErrors) throwOnSearchUpstreamErrors(data);

  if (domain === 'user' && endpoint === 'info') {
    const wanted=String(params.username || params.screen_name || '').toLowerCase();
    const users=usersFromGraphQL(data);
    const user=wanted ? users.find(item=>item.username.toLowerCase()===wanted) : users[0];
    if(!user) identityFailure('account');
    return { user, source: provider };
  }

  if (domain === 'user' && endpoint === 'by_ids') {
    return { users: usersFromGraphQL(data), source: provider };
  }

  if (domain === 'user' && endpoint === 'media') {
    return { items: userMediaFromGraphQL(data, params), source: provider };
  }

  if (domain === 'user' && ['timeline', 'replies', 'highlights'].includes(endpoint)) {
    const instructions=userTimelineInstructions(data,params);
    const items=[];
    for(const cell of timelineCells(instructions)){
      if(cell.promotedMetadata)continue;
      const result=cell.tweet_results?.result;
      const root=result?.__typename==='TweetWithVisibilityResults'?result.tweet:result;
      const id=String(root?.rest_id||root?.legacy?.id_str||'');
      const tweet=result && tweetsFromGraphQL({result}).find(item=>item.id===id);
      const unavailable = cell.tweet_results && Object.keys(cell.tweet_results).length === 0;
      if(!tweet && !unavailable && !['TweetUnavailable','TweetTombstone'].includes(result?.__typename)
        && (result || cell.itemType==='TimelineTweet'))invalidUserTimeline();
      if(tweet && !items.some(item=>item.id===tweet.id))items.push(tweet);
    }
    if(!items.length && tweetsFromGraphQL({instructions}).length)invalidUserTimeline();
    const next_cursor = timelineNextCursor(instructions);
    return { items: next_cursor ? items : limitResults(items,params.count), next_cursor, source: provider };
  }

  if (domain === 'user' && ['followers', 'following', 'verified_followers'].includes(endpoint)) {
    return { users:userCollection(data,params), source: provider };
  }

  if (domain === 'user' && ['followers_ids', 'following_ids'].includes(endpoint)) {
    const users = userCollection(data,params);
    return { ids: users.map((user) => user.id).filter(Boolean), users, source: provider };
  }

  if (domain === 'tweet' && ['info', 'thread', 'quotes'].includes(endpoint)) {
    const tweets = tweetsFromGraphQL(data);
    const wanted=String(params.tweet_id || params.id || '');
    const tweet=endpoint==='quotes' ? undefined : tweets.find(item=>item.id===wanted);
    const instructions = data?.data?.threaded_conversation_with_injections_v2?.instructions;
    if (endpoint !== 'quotes' && !tweet && !(endpoint === 'thread' && params.cursor && Array.isArray(instructions))) {
      const unavailable = Array.isArray(instructions) && instructions.some(instruction => {
        return (instruction.entries || (instruction.entry ? [instruction.entry] : [])).some(entry => {
          const results = entry.content?.itemContent?.tweet_results;
          return entry.entryId === `tweet-${wanted}` && results && (Object.keys(results).length === 0
            || ['TweetUnavailable', 'TweetTombstone'].includes(results.result?.__typename));
        });
      });
      if ((unavailable && !tweets.length) || (Array.isArray(instructions) && instructions.length === 0)) resourceNotFound('post');
      identityFailure('post');
    }
    return {
      tweet: endpoint === 'quotes'
        ? undefined
        : tweet,
      thread: endpoint === 'thread' ? tweets : undefined,
      quotes: endpoint === 'quotes' ? tweets : undefined,
      ...(endpoint === 'thread' && Array.isArray(instructions) ? { next_cursor: timelineNextCursor(instructions) } : {}),
      source: provider
    };
  }

  if (domain === 'tweet' && endpoint === 'details_by_ids') {
    throwOnSearchUpstreamErrors(data);
    const wanted = (Array.isArray(params.tweet_ids) ? params.tweet_ids : String(params.tweet_ids || params.tweetIds || params.ids || '').split(','))
      .map(String).map(id=>id.trim()).filter(Boolean);
    const byId = new Map(tweetsFromGraphQL(data).map(tweet=>[tweet.id,tweet]));
    if (!wanted.length || wanted.some(id=>!byId.has(id))) {
      const error = new Error('X did not return every requested post.');
      error.statusCode=502;error.code='upstream_incomplete_post_lookup';error.publicMessage=true;throw error;
    }
    return { tweets: wanted.map(id=>byId.get(id)), source: provider };
  }

  if (domain === 'tweet' && endpoint === 'retweets') {
    const users = usersFromGraphQL(data);
    return { users, count: users.length, source: provider };
  }

  if (domain === 'search' && endpoint === 'autocomplete') {
    const sections = ['users', 'topics', 'lists', 'events', 'cashtags', 'hashtags'];
    throwOnSearchUpstreamErrors(data);
    if (!sections.some((section) => Array.isArray(data?.[section]))) {
      const error = new Error('X returned no usable autocomplete response.');
      error.statusCode = 502;
      error.code = 'upstream_invalid_search_response';
      throw error;
    }
    return { items: autocompleteItems(data), source: provider };
  }

  if (domain === 'search' && endpoint === 'search') {
    return { items: searchTimelineItems(data),
      next_cursor: timelineNextCursor(data.data.search_by_raw_query.search_timeline.timeline.instructions), source: provider };
  }

  if (domain === 'search' && endpoint === 'trends') {
    return { trends: trendsFromGraphQL(data), source: provider };
  }

  if (domain === 'search' && endpoint === 'trend_locations') {
    return { locations: locationsFromGraphQL(data), source: provider };
  }

  if (domain === 'community' && endpoint === 'search') {
    throwOnSearchUpstreamErrors(data);
    const slice = data?.data?.communities_search_slice;
    if (!Array.isArray(slice?.items_results)) {
      const error=new Error('X returned no verifiable community search result collection.');
      error.statusCode=502;error.code='upstream_invalid_community_search_response';error.publicMessage=true;throw error;
    }
    const communities=communitiesFromGraphQL({results:slice.items_results});
    if (!communities.length) {
      const error=new Error(slice.items_results.length ? 'X community search results could not be decoded.' : 'X community search completed but returned no matching communities.');
      error.statusCode=slice.items_results.length?502:404;
      error.code=slice.items_results.length?'upstream_invalid_community_search_response':'no_community_search_results';error.publicMessage=true;throw error;
    }
    return { items:communities.map(item=>({type:'community',...item})),communities,source:provider };
  }

  if (domain === 'community' && endpoint === 'members' && params.membership_lookup === true && typeof params.membership_prefix === 'string') {
    const rows = data?.data?.communityResults?.result?.member_relationship_typeahead;
    const expected = params.membership_prefix.toLowerCase();
    const matches = Array.isArray(rows) ? rows.filter(row => {
      const username = row?.user_results?.result?.core?.screen_name;
      return typeof username === 'string' && username.toLowerCase() === expected;
    }) : [];
    if (matches.length === 1) {
      const { role, user_results: { result: user } } = matches[0];
      if (/^\d+$/.test(user.rest_id || '') && ['Admin', 'Moderator', 'Member', 'NonMember'].includes(role)) {
        return { member: role !== 'NonMember', user_id: user.rest_id, source: provider };
      }
    }
    return { member: null, source: provider };
  }

  if (domain === 'community' && endpoint === 'members' && params.membership_lookup === true) {
    const community = data?.data?.communityResults?.result;
    const slice = community?.members_slice;
    const next = slice?.slice_info?.next_cursor;
    if (community?.__typename !== 'Community' || !Array.isArray(slice?.items_results)
      || (next !== null && typeof next !== 'string')) {
      throw Object.assign(new Error('X did not provide a verifiable member roster.'),
        { statusCode: 503, code: 'community_membership_unverified', publicMessage: true });
    }
    const users = slice.items_results.map(row => {
      const user = row?.result;
      if (!/^\d+$/.test(user?.rest_id || '') || !user.core?.screen_name) return null;
      return { id: user.rest_id, username: user.core.screen_name };
    }).filter(Boolean);
    return { users, complete: next === null || next === '', page_verified: users.length === slice.items_results.length,
      next_cursor: next || null, source: provider };
  }

  if (domain === 'spaces' && endpoint === 'info') {
    const space=spacesFromGraphQL(data).find(item=>item.id===String(params.space_id || params.spaceId || params.id));
    if(!space)identityFailure('Space');
    return { space, source: provider };
  }

  if (domain === 'spaces' && endpoint === 'live_video_status') {
    return { live_video: normalizeLiveVideoStatus(data), source: provider };
  }

  if (domain === 'jobs') {
    const jobs = jobsFromGraphQL(data);
    if (endpoint === 'details') {
      const job = jobs.find((item) => item.id === String(params.job_id || params.id));
      if(!job && jobs.length)identityFailure('job');
      if (!job) {
        const error = new Error('No job was found for the supplied job_id.');
        error.statusCode = 404;
        error.code = 'resource_not_found';
        throw error;
      }
      return { job, source: provider };
    }
    if (endpoint === 'locations') {
      throwOnSearchUpstreamErrors(data);
      const rows=data?.data?.location_type_ahead;
      if (!Array.isArray(rows)||rows.some(row=>!row?.location_id||typeof row.display_name!=='string'||!row.display_name)) {
        const error=new Error('X returned no verifiable location autocomplete collection.');
        error.statusCode=502;error.code='upstream_invalid_job_location_response';error.publicMessage=true;throw error;
      }
      if(!rows.length){const error=new Error('X location search completed but returned no matching places.');error.statusCode=404;error.code='no_job_locations';error.publicMessage=true;throw error;}
      return { locations:dedupeBy(rows.map(row=>({id:String(row.location_id),name:row.display_name,remote:/\bremote\b/i.test(row.display_name)})),row=>row.id),source:provider };
    }
    return { jobs, source: provider };
  }

  if (
    ['community', 'explore', 'timeline', 'organization'].includes(domain)
    || (domain === 'list' && ['search', 'details', 'timeline', 'members', 'followers'].includes(endpoint))
  ) {
    const items = timelineItems(data);
    let trends;
    if (domain === 'explore' && endpoint === 'page') {
      const trendNodes=[];
      visit(data,node=>{if(node?.__typename==='TimelineTrend'||node?.itemType==='TimelineTrend')trendNodes.push(node);});
      trends=trendsFromGraphQL(trendNodes);
      items.push(...trends.map(trend=>({type:'trend',...trend})));
      if (!items.length) {
        const error=new Error('X returned no verifiable Explore content.');
        error.statusCode=502;error.code='upstream_empty_explore_response';error.publicMessage=true;throw error;
      }
    }
    const users = usersFromGraphQL(data);
    const lists = listsFromGraphQL(data);
    const communities = communitiesFromGraphQL(data);
    const list = domain === 'list' && endpoint === 'details'
      ? lists.find(item=>item.id===String(params.list_id || params.listId)) : undefined;
    const community = domain === 'community' && ['details','about'].includes(endpoint)
      ? communities.find(item=>item.id===String(params.community_id || params.communityId)) : undefined;
    if(domain==='list'&&endpoint==='details'&&!list)identityFailure('list');
    if(domain==='community'&&['details','about'].includes(endpoint)&&!community)identityFailure('community');
    if (domain === 'community' && endpoint === 'explore') {
      throwOnSearchUpstreamErrors(data);
      if (!communities.length) {
        const error=new Error('X did not provide any verifiable community recommendations. Please retry.');
        error.statusCode=502;error.code='upstream_empty_community_explore';error.publicMessage=true;throw error;
      }
    }
    const jobs = jobsFromGraphQL(data);
    const spaces = spacesFromGraphQL(data);
    return {
      items,
      users: users.length > 0 ? users : undefined,
      lists: lists.length > 0 ? lists : undefined,
      list,
      communities: communities.length > 0 ? communities : undefined,
      community,
      jobs: jobs.length > 0 ? jobs : undefined,
      spaces: spaces.length > 0 ? spaces : undefined,
      trends: trends?.length ? trends : undefined,
      source: provider,
      ...(optionalListAssetErrors ? {warnings:[{code:'upstream_optional_asset_unavailable',field:'list_default_banner'}]} : {}),
      raw: process.env.RETURN_RAW_PROVIDER_DATA === 'true' ? data : undefined
    };
  }

  return {
    source: provider,
    raw: process.env.RETURN_RAW_PROVIDER_DATA === 'true' ? data : undefined
  };
}

export function tweetsFromGraphQL(data) {
  const tweets = new Map();
  const usersById = userMapFromGraphQL(data);

  visit(data, (node) => {
    const legacy = node?.legacy;
    const restId = node?.rest_id || node?.restId;
    // conversation_id identifies the thread, not this individual post.
    const tweetId = legacy?.id_str || restId;

    if (!tweetId || !isTweetLegacy(legacy)) return;

    tweets.set(String(tweetId), normalizeTweet(node, usersById));
  });

  return Array.from(tweets.values());
}

function invalidUserTimeline(){
  const error=new Error('X did not return a verifiable timeline for the requested account.');
  Object.assign(error,{statusCode:502,code:'upstream_invalid_user_timeline',publicMessage:true});throw error;
}

function userTimelineInstructions(data,params){
  const subject=data?.data?.user?.result;
  if(['UserUnavailable','UserTombstone'].includes(subject?.__typename)){
    const error=new Error('X reports that this account is unavailable.');
    Object.assign(error,{statusCode:404,code:'x_user_unavailable',publicMessage:true});throw error;
  }
  if(!subject || (subject.rest_id && String(subject.rest_id)!==String(params.user_id||params.userId)))invalidUserTimeline();
  const instructions=subject.timeline?.timeline?.instructions||subject.timeline_v2?.timeline?.instructions||subject.timeline?.instructions;
  if(!Array.isArray(instructions))invalidUserTimeline();
  return instructions;
}

function timelineCells(instructions){
  const content=[];
  for(const instruction of instructions){
    for(const entry of instruction.entries||(instruction.entry?[instruction.entry]:[])){
      if(entry.content?.itemContent)content.push(entry.content.itemContent);
      for(const cell of entry.content?.items||[])if(cell.item?.itemContent)content.push(cell.item.itemContent);
    }
    for(const cell of instruction.moduleItems||[])if(cell.item?.itemContent)content.push(cell.item.itemContent);
  }
  return content;
}

function timelineNextCursor(instructions) {
  let cursor = null;
  for (const instruction of instructions) {
    for (const entry of instruction.entries || (instruction.entry ? [instruction.entry] : [])) {
      const content = entry.content;
      if (content?.cursorType === 'Bottom' && typeof content.value === 'string') cursor = content.value || null;
    }
    if (instruction.type === 'TimelineTerminateTimeline' && instruction.direction === 'Bottom') cursor = null;
  }
  return cursor;
}

function limitResults(items,count){const max=Number(count);return Number.isInteger(max)&&max>0?items.slice(0,max):items;}

function userCollection(data,params){
  const users=new Map();
  let describable=0;
  for(const cell of timelineCells(userTimelineInstructions(data,params))){
    if(cell.promotedMetadata)continue;
    const result=cell.user_results?.result;
    if(['UserUnavailable','UserTombstone'].includes(result?.__typename))continue;
    const id=String(result?.rest_id||result?.legacy?.id_str||'');
    const user=result && usersFromGraphQL({result}).find(item=>item.id===id);
    if(result || cell.itemType==='TimelineUser')describable+=1;
    // One account on the page that X will not describe — a shape we cannot read,
    // or a field it has moved — used to fail the whole request. A follower list
    // is not invalid because one of its entries is: skip that entry and return
    // the rest. Only a page where nothing at all could be read is a real signal
    // that the timeline is not what we asked for.
    if(user)users.set(user.id,user);
  }
  if(describable&&!users.size)invalidUserTimeline();
  return limitResults([...users.values()],params.count);
}

function userMediaFromGraphQL(data, params) {
  const fail = (statusCode,code,message) => {
    const error=new Error(message);Object.assign(error,{statusCode,code,publicMessage:true});throw error;
  };
  if (data?.errors?.length) fail(502,'upstream_graphql_error','X returned an error while loading this account’s media.');
  const subject=data?.data?.user?.result;
  if (['UserUnavailable','UserTombstone'].includes(subject?.__typename)) fail(404,'x_user_unavailable','X reports that this account is unavailable.');
  if (!subject || (subject.rest_id && subject.rest_id!==String(params.user_id||params.userId))) {
    fail(502,'upstream_invalid_media_response','X did not return a verifiable media timeline for the requested account.');
  }
  const instructions=subject.timeline?.timeline?.instructions||subject.timeline_v2?.timeline?.instructions||subject.timeline?.instructions;
  if (!Array.isArray(instructions)) fail(502,'upstream_invalid_media_response','X did not return a verifiable media timeline.');
  const content=timelineCells(instructions);
  const items=new Map();
  for(const cell of content){
    if(cell.promotedMetadata)continue;
    const result=cell.tweet_results?.result;
    if(!result){
      if(cell.itemType==='TimelineTweet'||cell.__typename==='TimelineTweet')fail(502,'upstream_invalid_media_response','An X media entry could not be decoded.');
      continue;
    }
    if(['TweetUnavailable','TweetTombstone'].includes(result.__typename))continue;
    const root=result.__typename==='TweetWithVisibilityResults'?result.tweet:result;
    const id=String(root?.rest_id||root?.legacy?.id_str||'');
    const tweet=tweetsFromGraphQL({result}).find(item=>item.id===id);
    const cardImage=typeof tweet?.card?.image_url==='string' && tweet.card.image_url.startsWith('https://');
    if(!/^[0-9]{1,19}$/.test(id)||!tweet||(!tweet.media?.length&&!cardImage))fail(502,'upstream_invalid_media_response','X returned a media entry without verifiable media content.');
    if(tweet.author?.id && tweet.author.id!==String(params.user_id||params.userId))fail(502,'upstream_media_identity_mismatch','X returned media from a different account.');
    items.set(id,tweet);
  }
  if(!items.size)fail(404,'no_user_media_results','X returned no accessible media posts for this account and page.');
  const requested=Number(params.count);
  const result=[...items.values()];
  return Number.isInteger(requested)&&requested>0?result.slice(0,requested):result;
}

export function timelineItems(data) {
  const tweets = tweetsFromGraphQL(data).map((tweet) => ({ type: 'tweet', ...tweet }));
  const users = usersFromGraphQL(data).map((user) => ({ type: 'user', ...user }));
  const lists = listsFromGraphQL(data).map((list) => ({ type: 'list', ...list }));
  const communities = communitiesFromGraphQL(data).map((community) => ({ type: 'community', ...community }));
  const jobs = jobsFromGraphQL(data).map((job) => ({ type: 'job', ...job }));
  const spaces = spacesFromGraphQL(data).map((space) => ({ type: 'space', ...space }));

  return [...tweets, ...lists, ...communities, ...jobs, ...spaces, ...users];
}

export function searchTimelineItems(data) {
  throwOnSearchUpstreamErrors(data);
  const instructions = data?.data?.search_by_raw_query?.search_timeline?.timeline?.instructions;
  if (!Array.isArray(instructions)) {
    const error = new Error('X returned no usable search timeline.');
    error.statusCode = 502;
    error.code = 'upstream_invalid_search_response';
    throw error;
  }

  const items = [];
  const seen = new Set();
  let resultEntryCount = 0;
  for (const instruction of instructions) {
    for (const entry of Array.isArray(instruction?.entries) ? instruction.entries : []) {
      if (/^(tweet|user)-/.test(String(entry?.entryId || ''))) resultEntryCount += 1;
      const content = entry?.content?.itemContent;
      const tweetResult = content?.tweet_results?.result;
      const userResult = content?.user_results?.result;
      const item = tweetResult
        ? tweetsFromGraphQL({ result: tweetResult })[0]
        : userResult ? usersFromGraphQL({ result: userResult })[0] : null;
      if (!item?.id) continue;
      const type = tweetResult ? 'tweet' : 'user';
      const key = `${type}:${item.id}`;
      if (seen.has(key)) continue;
      seen.add(key);
      items.push({ type, ...item });
    }
  }
  if (resultEntryCount > 0 && items.length === 0) {
    const error = new Error('X returned search result entries that could not be decoded.');
    error.statusCode = 502;
    error.code = 'upstream_invalid_search_response';
    throw error;
  }
  return items;
}

function identityFailure(resource) {
  const error=new Error(`X did not return the requested ${resource}; no substitute result was returned.`);
  Object.assign(error,{statusCode:502,code:'upstream_identity_mismatch',publicMessage:true});throw error;
}

function resourceNotFound(resource) {
  const error = new Error(`X could not find the requested ${resource} or it is unavailable.`);
  Object.assign(error, { statusCode: 404, code: 'resource_not_found', publicMessage: true });
  throw error;
}

function throwOnSearchUpstreamErrors(data) {
  if (!Array.isArray(data?.errors) || data.errors.length === 0) return;
  if(data.errors.every(item=>item.extensions?.kind==='Operational' && item.extensions?.name==='DependencyError'
    && item.extensions?.source==='Server')){
    const error=new Error('X reported a temporary failure in its upstream service. Please retry.');
    Object.assign(error,{statusCode:503,code:'upstream_dependency_unavailable',publicMessage:true});throw error;
  }
  // A suspended account is refused with an empty 404. A *restricted* one is
  // refused differently: HTTP 200, a body with a data object, and a
  // ProductDisabled error naming the gate it tripped ("Closed gate stopped
  // execution of the pipeline (LatestTab)"). Both mean the same thing — this
  // account may not run this operation — but only the 404 was ever recognised
  // as account-scoped. The 200 fell through to upstream_graphql_error below,
  // which the provider treats as a decoding failure and refuses to retry, so
  // every request that happened to pick a gated account returned an error to
  // the customer while other accounts sat idle and able to serve it.
  if (data.errors.some((item) => /ProductDisabled|Closed gate stopped execution/i
    .test(String(item?.message || '')))) {
    const gated = new Error('One upstream account is not permitted to run the requested operation.');
    Object.assign(gated, {
      statusCode: 503,
      code: 'upstream_account_operation_gated',
      accountOperationGated: true,
      publicMessage: true
    });
    throw gated;
  }
  const error = new Error('X returned an upstream error; the response could not be verified.');
  error.statusCode = 502;
  error.code = 'upstream_graphql_error';
  error.publicMessage = true;
  const rawCode = data.errors[0]?.code;
  if ((typeof rawCode === 'string' || typeof rawCode === 'number')
    && /^[\w.-]{1,40}$/.test(String(rawCode))) {
    error.upstreamErrorCode = String(rawCode);
  }
  throw error;
}

export function usersFromGraphQL(data) {
  return Array.from(userMapFromGraphQL(data).values());
}

function userMapFromGraphQL(data) {
  const users = new Map();
  visit(data, (node) => {
    const legacy = userLegacy(node);
    const restId = node?.rest_id || node?.restId;
    const userId = legacy?.id_str || node?.id_str || restId || node?.id;

    if (!/^[0-9]{1,19}$/.test(String(userId || '')) || !isUserNode(node)) return;
    const normalized = normalizeUser({ ...node, rest_id: userId, legacy });
    if (typeof normalized.username !== 'string' || !normalized.username) return;
    mergeUser(users, normalized);
  });

  return users;
}

export function firstUser(data) {
  return usersFromGraphQL(data)[0] || null;
}

export function trendsFromGraphQL(data) {
  const trends = [];
  visit(data, (node) => {
    const name = node?.name || node?.trend_name || node?.trendName;
    const url = node?.url || node?.trend_url;
    if (!name || typeof name !== 'string') return;

    if (node.tweet_volume || node.tweetVolume || url || name.startsWith('#')) {
      trends.push(compactObject({
        id: stringValue(node.id, node.rest_id, node.trend_id, node.trendId),
        name: name.trim(),
        url,
        query: stringValue(node.query, node.normalized_query, node.normalizedQuery),
        domain_context: stringValue(node.domain_context, node.domainContext, node.context),
        promoted_content: node.promoted_content || node.promotedContent,
        tweet_volume: numberValueOrNull(node.tweet_volume, node.tweetVolume)
      }));
    }
  });
  return dedupeBy(trends, (trend) => trend.name);
}

export function locationsFromGraphQL(data) {
  const locations = [];
  visit(data, (node) => {
    const name = node?.name || node?.displayName || node?.locationName || node?.location;
    const id = node?.woeid || node?.id || node?.locationId;
    if (!name || typeof name !== 'string' || name.trim() === '') return;
    locations.push(compactObject({
      id: id ? String(id) : null,
      name: name.trim(),
      country: stringValue(node.country, node.countryName),
      place_type: stringValue(node.placeType, node.place_type, node.type)
    }));
  });
  return dedupeBy(locations, (location) => `${location.id || ''}:${location.name}`);
}

export function autocompleteItems(data) {
  const items = [];

  for (const user of data?.users || []) {
    items.push(compactObject({
      type: 'user',
      id: stringValue(user.id_str, user.id),
      username: stringValue(user.screen_name, user.username),
      name: stringValue(user.name),
      verified: Boolean(user.verified || user.is_blue_verified),
      verified_type: stringValue(user.verified_type, user.verifiedType),
      profile_image_url: stringValue(user.profile_image_url_https, user.profile_image_url),
      metrics: compactObject({
        followers: numberValueOrNull(user.followers_count, user.normal_followers_count),
        tweets: numberValueOrNull(user.statuses_count)
      })
    }));
  }

  for (const topic of data?.topics || []) {
    items.push(compactObject({
      type: 'topic',
      id: stringValue(topic.topic_id, topic.id, topic.token),
      name: stringValue(topic.topic_name, topic.name, topic.title)
    }));
  }

  for (const list of data?.lists || []) {
    const normalized = normalizeListNode(list);
    if (normalized) items.push({ type: 'list', ...normalized });
  }

  for (const event of data?.events || []) {
    items.push(compactObject({
      type: 'event',
      id: stringValue(event.id, event.event_id, event.eventId),
      name: stringValue(event.name, event.title),
      description: stringValue(event.description),
      category: stringValue(event.category, event.event_category, event.eventCategory),
      start_time: stringValue(event.start_time, event.startTime),
      end_time: stringValue(event.end_time, event.endTime)
    }));
  }

  for (const cashtag of data?.cashtags || []) {
    items.push(compactObject({
      type: 'cashtag',
      symbol: stringValue(cashtag.symbol, cashtag.text, cashtag.name),
      name: stringValue(cashtag.name, cashtag.company_name, cashtag.companyName)
    }));
  }

  for (const hashtag of data?.hashtags || []) {
    items.push(compactObject({
      type: 'hashtag',
      text: stringValue(hashtag.text, hashtag.name)
    }));
  }

  return items.filter((item) => item.id || item.name || item.username || item.symbol || item.text);
}

export function listsFromGraphQL(data) {
  const lists = new Map();
  visit(data, (node) => {
    const list = normalizeListNode(node);
    if (!list?.id || !looksLikeList(node, list)) return;
    lists.set(list.id, mergeObjects(lists.get(list.id), list));
  });
  return Array.from(lists.values());
}

function normalizeListNode(node) {
  if (!node || typeof node !== 'object') return null;
  const result = node.result && typeof node.result === 'object' ? node.result : node;
  const legacy = result.legacy || node.legacy || {};
  const owner = firstUser(result.user_results || result.user || node.user_results || node.user);
  const id = firstValue(
    legacy.id_str,
    result.rest_id,
    node.rest_id,
    result.id_str,
    node.id_str,
    result.id,
    node.id,
    result.list_id,
    node.list_id,
    result.listId,
    node.listId
  );

  return compactObject({
    id: id ? String(id) : null,
    rest_id: stringValue(result.rest_id, node.rest_id),
    name: stringValue(legacy.name, result.name, node.name, result.title, node.title),
    description: stringValue(legacy.description, result.description, node.description),
    mode: stringValue(legacy.mode, result.mode, node.mode),
    private: Boolean(legacy.mode === 'Private' || result.mode === 'Private' || result.is_private || node.is_private),
    created_at: stringValue(legacy.created_at, result.created_at, node.created_at, result.createdAt, node.createdAt),
    owner,
    url: stringValue(result.url, node.url),
    metrics: compactObject({
      members: numberValueOrNull(legacy.member_count, result.member_count, node.member_count, result.memberCount, node.memberCount),
      subscribers: numberValueOrNull(legacy.subscriber_count, result.subscriber_count, node.subscriber_count, result.subscriberCount, node.subscriberCount),
      followers: numberValueOrNull(legacy.followers_count, result.followers_count, node.followers_count)
    }),
    raw_type: stringValue(result.__typename, node.__typename)
  });
}

function looksLikeList(node, list) {
  if (node?.__typename === 'Community' || node?.__typename === 'ApiCommunity' || node?.result?.__typename === 'Community' || node?.result?.__typename === 'ApiCommunity') return false;
  return node?.__typename === 'List'
    || node?.__typename === 'ApiList'
    || node?.result?.__typename === 'List'
    || node?.result?.__typename === 'ApiList'
    || Boolean(node?.list_id || node?.listId)
    || Boolean(list.name && (list.metrics?.members !== undefined || list.metrics?.subscribers !== undefined || list.mode));
}

export function communitiesFromGraphQL(data) {
  const communities = new Map();
  visit(data, (node) => {
    const community = normalizeCommunityNode(node);
    if (!community?.id || !looksLikeCommunity(node, community)) return;
    communities.set(community.id, mergeObjects(communities.get(community.id), community));
  });
  return Array.from(communities.values());
}

function normalizeCommunityNode(node) {
  if (!node || typeof node !== 'object') return null;
  const result = node.result && typeof node.result === 'object' ? node.result : node;
  const id = firstValue(
    result.rest_id,
    node.rest_id,
    result.id_str,
    node.id_str,
    result.community_id,
    node.community_id,
    result.communityId,
    node.communityId,
    result.id,
    node.id
  );
  const banner = result.custom_banner_media || result.default_banner_media || node.custom_banner_media || node.default_banner_media || {};

  return compactObject({
    id: id ? String(id) : null,
    rest_id: stringValue(result.rest_id, node.rest_id),
    name: stringValue(result.name, node.name, result.title, node.title),
    description: stringValue(result.description, node.description),
    created_at: stringValue(result.created_at, node.created_at, result.createdAt, node.createdAt),
    join_policy: stringValue(result.join_policy, node.join_policy, result.joinPolicy, node.joinPolicy),
    role: stringValue(result.role, node.role, result.viewer_relationship?.role, node.viewer_relationship?.role),
    url: stringValue(result.url, node.url),
    banner_url: stringValue(banner.media_url_https, banner.media_url, banner.url),
    metrics: compactObject({
      members: numberValueOrNull(result.member_count, node.member_count, result.memberCount, node.memberCount),
      tweets: numberValueOrNull(result.tweet_count, node.tweet_count, result.tweetCount, node.tweetCount)
    }),
    rules: normalizeCommunityRules(result.rules || node.rules),
    raw_type: stringValue(result.__typename, node.__typename)
  });
}

function looksLikeCommunity(node, community) {
  if (node?.__typename === 'List' || node?.__typename === 'ApiList' || node?.result?.__typename === 'List' || node?.result?.__typename === 'ApiList') return false;
  if (node?.mode || node?.subscriber_count !== undefined || node?.subscriberCount !== undefined) return false;

  const typedCommunity = node?.__typename === 'Community'
    || node?.__typename === 'ApiCommunity'
    || node?.result?.__typename === 'Community'
    || node?.result?.__typename === 'ApiCommunity';
  const hasCommunityId = Boolean(node?.community_id || node?.communityId);
  const hasUsefulFields = Boolean(
    community.name
    || community.description
    || community.join_policy
    || community.rules?.length
    || community.metrics?.members !== undefined
    || community.metrics?.tweets !== undefined
  );

  return (typedCommunity || hasCommunityId) && hasUsefulFields;
}

function normalizeCommunityRules(rules) {
  if (!Array.isArray(rules)) return [];
  return rules.map((rule) => compactObject({
    id: stringValue(rule.id, rule.rest_id),
    name: stringValue(rule.name, rule.title),
    description: stringValue(rule.description)
  })).filter((rule) => rule.id || rule.name || rule.description);
}

export function jobsFromGraphQL(data) {
  const jobs = new Map();
  visit(data, (node) => {
    const job = normalizeJobNode(node);
    if (!job) return;
    const key = jobKey(job);
    const previous = jobs.get(key);
    jobs.set(key, previous ? mergeJob(previous, job) : job);
  });
  return Array.from(jobs.values());
}

function jobKey(job) {
  const contentKey = [job.title, job.company, job.location, job.url].filter(Boolean).join(':');
  return contentKey || job.rest_id || job.id;
}

function normalizeJobNode(node) {
  if (!node || typeof node !== 'object') return null;

  const result = node.result && typeof node.result === 'object' ? node.result : node;
  const core = result.core || node.core || {};
  const companyProfile = result.company_profile_results?.result
    || node.company_profile_results?.result
    || result.companyProfile
    || node.companyProfile
    || {};
  const companyCore = companyProfile.core || {};
  const userResult = result.user_results?.result || node.user_results?.result;

  const title = stringValue(
    core.title,
    result.title,
    node.title,
    result.job_title,
    node.job_title,
    result.jobTitle,
    node.jobTitle
  );
  const id = firstValue(
    result.rest_id,
    node.rest_id,
    result.job_id,
    node.job_id,
    result.jobId,
    node.jobId,
    result.id,
    node.id
  );

  if (!title || !id || !looksLikeJob(result, node, core)) return null;

  const company = compactObject({
    id: stringValue(companyProfile.rest_id, companyProfile.id, result.company_id, node.company_id),
    name: stringValue(
      companyCore.name,
      companyProfile.name,
      result.company,
      node.company,
      result.company_name,
      node.company_name,
      result.companyName,
      node.companyName,
      userResult?.core?.name
    ),
    username: stringValue(userResult?.core?.screen_name, userResult?.legacy?.screen_name, userResult?.screen_name),
    logo_url: stringValue(
      companyProfile.logo?.normal_url,
      companyProfile.logo?.url,
      companyProfile.logo_url,
      companyProfile.logoUrl,
      userResult?.avatar?.image_url,
      userResult?.legacy?.profile_image_url_https
    ),
    profile_url: stringValue(companyProfile.url, companyProfile.profile_url)
  });

  return compactObject({
    id: String(id),
    rest_id: stringValue(result.rest_id, node.rest_id),
    title,
    company: company.name,
    company_profile: Object.keys(company).length > 0 ? company : null,
    location: stringValue(core.location, result.location, node.location, result.location_name, node.location_name, result.locationName, node.locationName),
    employment_type: stringValue(core.employment_type, result.employment_type, result.employmentType),
    seniority: stringValue(core.seniority_level, result.seniority_level, result.seniorityLevel),
    salary: stringValue(core.salary, result.salary, result.salary_range, result.salaryRange),
    url: stringValue(core.redirect_url, core.url, result.redirect_url, result.url, node.url, result.apply_url, node.apply_url, result.applyUrl, node.applyUrl),
    description: stringValue(core.description, result.description, node.description, result.summary, node.summary),
    source: stringValue(result.source, node.source),
    posted_at: stringValue(core.created_at, result.created_at, node.created_at, result.createdAt, node.createdAt),
    raw_type: stringValue(result.__typename, node.__typename)
  });
}

function looksLikeJob(result, node, core) {
  return result.__typename === 'ApiJob'
    || result.__isJobResult === 'ApiJob'
    || node.__typename === 'ApiJob'
    || node.__isJobResult === 'ApiJob'
    || Boolean(core.redirect_url || result.company_profile_results || node.company_profile_results)
    || Boolean((result.company || node.company || result.company_name || node.company_name) && (result.location || node.location));
}

function mergeJob(left, right) {
  const preferred = left.rest_id ? left : right.rest_id ? right : left;
  const fallback = preferred === left ? right : left;
  return compactObject({
    ...fallback,
    ...preferred,
    id: preferred.rest_id || preferred.id || fallback.rest_id || fallback.id,
    rest_id: preferred.rest_id || fallback.rest_id,
    company: preferred.company || fallback.company,
    company_profile: {
      ...(fallback.company_profile || {}),
      ...(preferred.company_profile || {})
    }
  });
}

function jobLocationsFromJobs(jobs) {
  const locations = jobs
    .map((job) => parseJobLocation(job.location))
    .filter(Boolean);
  return dedupeBy(locations, (location) => location.name);
}

function jobLocationsFromGraphQL(data) {
  const locations = [];
  visit(data, (node) => {
    if (!node || typeof node !== 'object') return;
    const type = stringValue(node.__typename, node.type);
    const explicitlyLocationTyped = type && /location|place/i.test(type);
    const name = stringValue(
      node.location_name,
      node.locationName,
      typeof node.location === 'string' ? node.location : null,
      explicitlyLocationTyped ? node.name : null,
      explicitlyLocationTyped ? node.displayName : null
    );
    if (!name) return;
    locations.push(compactObject({
      id: stringValue(node.location_id, node.locationId, explicitlyLocationTyped ? node.id : null),
      name,
      country: stringValue(node.country, node.countryName) || countryFromLocationName(name),
      remote: name.toLowerCase().includes('remote')
    }));
  });
  return locations;
}

function parseJobLocation(location) {
  if (!location || typeof location !== 'string' || location.trim() === '') return null;
  const name = location.trim();
  const lower = name.toLowerCase();
  const remote = lower.includes('remote');
  return compactObject({
    name,
    country: countryFromLocationName(name),
    remote
  });
}

function countryFromLocationName(name) {
  const lower = name.toLowerCase();
  if (/\b(united states|usa|u\.s\.| us|, us|remote us)\b/.test(lower)) return 'United States';
  if (/\bcanada\b/.test(lower)) return 'Canada';
  if (/\bunited kingdom| uk\b/.test(lower)) return 'United Kingdom';
  if (/\bindia\b|,\s*in\b/.test(lower)) return 'India';
  return null;
}

export function firstSpace(data) {
  return spacesFromGraphQL(data)[0] || null;
}

export function spacesFromGraphQL(data) {
  const spaces = new Map();
  visit(data, (node) => {
    const id = node?.id || node?.rest_id || node?.space_id || node?.spaceId;
    const title = stringValue(node?.title, node?.metadata?.title);
    const state = stringValue(node?.state, node?.metadata?.state);
    const participantCount = numberValue(node.participant_count, node.participantCount);
    const looksLikeSpace = Boolean(
      state ||
      node?.space_id ||
      node?.spaceId ||
      node?.metadata?.state ||
      node?.started_at ||
      node?.startedAt ||
      node?.participant_count !== undefined ||
      node?.participantCount !== undefined
    );
    if (!id || !looksLikeSpace || (!title && !state)) return;
    const space = compactObject({
      id: String(id),
      rest_id: stringValue(node.rest_id),
      title,
      state,
      creator: node.creator_results ? firstUser(node.creator_results) : null,
      started_at: stringValue(node.started_at, node.startedAt, node.metadata?.started_at, node.metadata?.startedAt),
      ended_at: stringValue(node.ended_at, node.endedAt, node.metadata?.ended_at, node.metadata?.endedAt),
      participant_count: participantCount,
      subscriber_count: numberValueOrNull(node.subscriber_count, node.subscriberCount),
      is_ticketed: Boolean(node.is_ticketed || node.isTicketed),
      raw_type: stringValue(node.__typename)
    });
    spaces.set(space.id, mergeObjects(spaces.get(space.id), space));
  });
  return Array.from(spaces.values());
}

export function normalizeLiveVideoStatus(data) {
  const status = data?.source || data?.status || data?.live_video_stream?.status || data;
  const stream = data?.stream || data?.live_video_stream || data;

  return compactObject({
    id: stringValue(stream.id, stream.media_key, stream.mediaKey, stream.video_id, stream.videoId),
    state: stringValue(status.state, status.status, stream.state, stream.status),
    title: stringValue(stream.title, stream.broadcast_title, stream.broadcastTitle),
    share_url: stringValue(stream.share_url, stream.shareUrl, stream.url),
    playback_url: stringValue(
      stream.playback_url,
      stream.playbackUrl,
      stream.hls_url,
      stream.hlsUrl,
      stream.location
    ),
    started_at: stringValue(stream.started_at, stream.startedAt, stream.created_at, stream.createdAt),
    ended_at: stringValue(stream.ended_at, stream.endedAt),
    raw: process.env.RETURN_RAW_PROVIDER_DATA === 'true' ? data : undefined
  });
}

function normalizeTweet(tweet, usersById = new Map()) {
  const legacy = tweet.legacy || {};
  const user = authorFromTweet(tweet, usersById);
  const unwrap = result => result?.__typename === 'TweetWithVisibilityResults' ? result.tweet : result;
  const retweeted = unwrap(legacy.retweeted_status_result?.result || tweet.retweeted_status_result?.result);
  const quoted = unwrap(tweet.quoted_status_result?.result || legacy.quoted_status_result?.result);
  const views = tweet.views?.count ?? legacy.views?.count;
  const noteText = tweet.note_tweet?.note_tweet_results?.result?.text;
  const text = noteText || legacy.full_text || legacy.text || '';
  // A note tweet replaces the legacy preview entirely. The legacy range still
  // addresses that truncated preview (and can contain a hidden reply prefix),
  // so carrying it across makes the range inconsistent with the returned text.
  const textRange = typeof noteText === 'string'
    ? [0, Array.from(text).length]
    : legacy.display_text_range;

  return compactObject({
    id: String(legacy.id_str || tweet.rest_id || tweet.restId || ''),
    text,
    author: user,
    created_at: legacy.created_at || null,
    conversation_id: legacy.conversation_id_str || null,
    language: legacy.lang || null,
    metrics: compactObject({
      likes: legacy.favorite_count ?? 0,
      replies: legacy.reply_count ?? 0,
      retweets: legacy.retweet_count ?? 0,
      quotes: legacy.quote_count ?? 0,
      bookmarks: legacy.bookmark_count ?? 0,
      views: views != null && /^\d+$/.test(String(views)) && Number.isSafeInteger(Number(views)) ? Number(views) : undefined
    }),
    media: mediaFromLegacy(legacy),
    urls: urlsFromLegacy(legacy),
    hashtags: (legacy.entities?.hashtags || []).map((tag) => tag.text).filter(Boolean),
    cashtags: (legacy.entities?.symbols || []).map((tag) => tag.text).filter(Boolean),
    mentions: (legacy.entities?.user_mentions || []).map((mention) => compactObject({
      id: mention.id_str || mention.id,
      username: mention.screen_name,
      name: mention.name
    })),
    card: normalizeCard(tweet.card || legacy.card),
    place: normalizePlace(legacy.place || tweet.place),
    quoted_tweet_id: legacy.quoted_status_id_str || quoted?.rest_id || null,
    quoted_user_id: quoted?.legacy?.user_id_str || authorFromTweet(quoted || {}, usersById)?.id,
    retweeted_tweet_id: retweeted?.rest_id || retweeted?.legacy?.id_str || legacy.retweeted_status_id_str,
    retweeted_user_id: retweeted?.legacy?.user_id_str || authorFromTweet(retweeted || {}, usersById)?.id,
    retweeted_text: retweeted?.note_tweet?.note_tweet_results?.result?.text || retweeted?.legacy?.full_text,
    display_text_range: Array.isArray(textRange) && textRange.length === 2 && textRange.every(Number.isInteger) ? textRange : undefined,
    in_reply_to_tweet_id: legacy.in_reply_to_status_id_str || null,
    in_reply_to_user_id: legacy.in_reply_to_user_id_str || null,
    possibly_sensitive: legacy.possibly_sensitive || false
  });
}

function normalizeUser(user) {
  const legacy = userLegacy(user);
  const core = user.core || {};
  const verification = user.verification_info || user.verificationInfo || user.verification || {};
  const avatar = user.avatar || {};
  const relationshipCounts = user.relationship_counts || {};
  const tweetCounts = user.tweet_counts || {};

  return compactObject({
    id: String(legacy.id_str || user.id_str || user.rest_id || user.restId || user.id || ''),
    username: stringValue(
      legacy.screen_name,
      user.screen_name,
      user.screenName,
      user.username,
      core.screen_name,
      core.screenName
    ),
    name: stringValue(
      legacy.name,
      user.name,
      core.name
    ),
    description: stringValue(user.profile_bio?.description, legacy.description, user.description, core.description) || '',
    location: stringValue(legacy.location, user.location?.location, user.location),
    created_at: stringValue(legacy.created_at, user.created_at, user.createdAt, core.created_at) || null,
    profile_image_url: stringValue(
      legacy.profile_image_url_https,
      legacy.profile_image_url,
      user.profile_image_url_https,
      user.profile_image_url,
      user.profileImageUrl,
      avatar.image_url
    ),
    banner_url: stringValue(legacy.profile_banner_url, user.profile_banner_url, user.profileBannerUrl),
    url: expandedUrl(legacy.entities?.url?.urls?.[0]) || stringValue(legacy.url, user.url),
    verified: Boolean(legacy.verified || user.is_blue_verified || user.verified || verification.is_identity_verified || verification.verified),
    verified_type: stringValue(verification.verified_type, verification.verifiedType),
    protected: Boolean(legacy.protected || user.protected || user.privacy?.protected),
    professional: user.professional || null,
    metrics: compactObject({
      followers: numberValue(legacy.followers_count, legacy.normal_followers_count, user.followers_count, relationshipCounts.followers),
      following: numberValue(legacy.friends_count, user.friends_count, user.following_count, relationshipCounts.following),
      tweets: numberValue(legacy.statuses_count, user.statuses_count, user.tweets_count, tweetCounts.tweets),
      media: numberValue(legacy.media_count, user.media_count, tweetCounts.media_tweets),
      listed: numberValue(legacy.listed_count, user.listed_count),
      favourites: numberValue(legacy.favourites_count, user.favourites_count, user.action_counts?.favorites_count)
    })
  });
}

function authorFromTweet(tweet, usersById = new Map()) {
  const legacy = tweet.legacy || {};
  const authorId = legacy.user_id_str || legacy.userId || legacy.user_id;
  const candidates = [
    tweet.core?.user_results?.result,
    tweet.core?.user_result?.result,
    tweet.core?.user_results,
    tweet.core?.user_result,
    tweet.user_results?.result,
    tweet.user_results,
    tweet.user
  ];

  for (const candidate of candidates) {
    if (isUserNode(candidate)) {
      const normalized = normalizeUser(candidate);
      if (normalized.id) {
        return bestUser(normalized, usersById.get(normalized.id));
      }
      return normalized;
    }
  }

  if (authorId && usersById.has(String(authorId))) {
    return usersById.get(String(authorId));
  }

  return null;
}

function mergeUser(users, next) {
  if (!next?.id) return;
  users.set(next.id, bestUser(users.get(next.id), next));
}

function bestUser(left, right) {
  if (!left) return right || null;
  if (!right) return left;

  return userScore(right) > userScore(left)
    ? mergeUserFields(left, right)
    : mergeUserFields(right, left);
}

function mergeUserFields(base, fallback) {
  return compactObject({
    ...base,
    username: base.username || fallback.username || null,
    name: base.name || fallback.name || null,
    description: base.description || fallback.description || '',
    location: base.location || fallback.location || null,
    created_at: base.created_at || fallback.created_at || null,
    profile_image_url: base.profile_image_url || fallback.profile_image_url || null,
    banner_url: base.banner_url || fallback.banner_url || null,
    url: base.url || fallback.url || null,
    verified: Boolean(base.verified || fallback.verified),
    verified_type: base.verified_type || fallback.verified_type || null,
    protected: Boolean(base.protected || fallback.protected),
    professional: base.professional || fallback.professional || null,
    metrics: compactObject({
      followers: Math.max(base.metrics?.followers ?? 0, fallback.metrics?.followers ?? 0),
      following: Math.max(base.metrics?.following ?? 0, fallback.metrics?.following ?? 0),
      tweets: Math.max(base.metrics?.tweets ?? 0, fallback.metrics?.tweets ?? 0),
      media: Math.max(base.metrics?.media ?? 0, fallback.metrics?.media ?? 0),
      listed: Math.max(base.metrics?.listed ?? 0, fallback.metrics?.listed ?? 0),
      favourites: Math.max(base.metrics?.favourites ?? 0, fallback.metrics?.favourites ?? 0)
    })
  });
}

function userScore(user) {
  return [
    user.username,
    user.name,
    user.profile_image_url,
    user.description,
    user.created_at,
    user.location
  ].filter(Boolean).length;
}

function mediaFromLegacy(legacy) {
  const media = legacy.extended_entities?.media || legacy.entities?.media || [];
  return media.map((item) => compactObject({
    id: item.id_str || item.id || null,
    media_key: item.media_key,
    type: item.type || null,
    url: item.media_url_https || item.media_url || item.url || null,
    expanded_url: item.expanded_url || null,
    preview_url: item.media_url_https || item.media_url || null,
    width: item.original_info?.width,
    height: item.original_info?.height,
    alt_text: item.ext_alt_text,
    video_duration_ms: item.video_info?.duration_millis,
    video_variants: (item.video_info?.variants || []).map((variant) => compactObject({
      bitrate: variant.bitrate,
      content_type: variant.content_type,
      url: variant.url
    }))
  }));
}

function urlsFromLegacy(legacy) {
  return (legacy.entities?.urls || []).map((url) => compactObject({
    url: url.url,
    expanded_url: url.expanded_url,
    display_url: url.display_url
  }));
}

function normalizeCard(card) {
  if (!card || typeof card !== 'object') return null;
  if (card.legacy && typeof card.legacy === 'object') card = { ...card, ...card.legacy };
  const values = card.binding_values || card.bindingValues || {};
  const valueFor = (key) => {
    const value = Array.isArray(values)
      ? values.find((item) => item.key === key)?.value
      : values[key];
    if (!value || typeof value !== 'object') return stringValue(value);
    return stringValue(value.string_value, value.scribe_key, value.image_value?.url, value.user_value?.id_str);
  };

  return compactObject({
    name: stringValue(card.name, card.card_name, card.cardName),
    url: valueFor('card_url') || valueFor('url') || stringValue(card.url),
    title: valueFor('title') || valueFor('vanity_url'),
    description: valueFor('description'),
    site_user_id: valueFor('site_user_id'),
    image_url: valueFor('thumbnail_image') || valueFor('photo_image_full_size') || valueFor('summary_photo_image'),
    raw_type: stringValue(card.__typename)
  });
}

function normalizePlace(place) {
  if (!place || typeof place !== 'object') return null;
  return compactObject({
    id: stringValue(place.id, place.place_id, place.placeId),
    name: stringValue(place.name, place.full_name, place.fullName),
    country: stringValue(place.country),
    country_code: stringValue(place.country_code, place.countryCode),
    place_type: stringValue(place.place_type, place.placeType)
  });
}

function expandedUrl(url) {
  return url?.expanded_url || url?.url || null;
}

function firstValue(...values) {
  for (const value of values) {
    if (value !== undefined && value !== null && value !== '') return value;
  }
  return null;
}

function compactObject(object) {
  return Object.fromEntries(
    Object.entries(object)
      .filter(([, value]) => value !== null && value !== undefined && value !== '')
      .filter(([, value]) => !Array.isArray(value) || value.length > 0)
      .filter(([, value]) => typeof value !== 'object' || Array.isArray(value) || Object.keys(value).length > 0)
  );
}

function isTweetLegacy(legacy) {
  return legacy && (
    typeof legacy.full_text === 'string' ||
    typeof legacy.text === 'string' ||
    legacy.retweet_count !== undefined ||
    legacy.favorite_count !== undefined
  );
}

function isUserLegacy(legacy) {
  return legacy && (
    typeof legacy.screen_name === 'string' ||
    typeof legacy.name === 'string' ||
    typeof legacy.description === 'string' ||
    legacy.followers_count !== undefined ||
    legacy.friends_count !== undefined
  );
}

function isUserNode(node) {
  if (!node || typeof node !== 'object') return false;
  if (isNonUserEntityNode(node)) return false;
  return isUserLegacy(userLegacy(node))
    || (node.__typename === 'User' && Boolean(node.rest_id || node.restId)
      && Boolean(node.core?.screen_name || node.core?.name))
    || typeof node.screen_name === 'string'
    || typeof node.screenName === 'string'
    || typeof node.username === 'string'
    || (typeof node.name === 'string' && (node.rest_id || node.restId || node.id_str));
}

function isNonUserEntityNode(node) {
  const type = node.__typename || node.result?.__typename;
  if (['List', 'ApiList', 'Community', 'ApiCommunity', 'CommunityRule'].includes(type)) return true;
  const id = String(node.id || node.id_str || node.rest_id || node.restId || '');
  if ((id.startsWith('Q29tbXVuaXR5Oj') || id.startsWith('Q29tbXVuaXR5UnVsZTo')) && !node.screen_name && !node.username) return true;
  if ((node.mode || node.member_count !== undefined || node.memberCount !== undefined || node.subscriber_count !== undefined || node.subscriberCount !== undefined) && !node.screen_name && !node.username) return true;
  if ((node.join_policy || node.joinPolicy || node.rules || node.community_id || node.communityId) && !node.screen_name && !node.username) return true;
  return false;
}

function userLegacy(node) {
  return node?.legacy || node?.user?.legacy || {};
}

function stringValue(...values) {
  for (const value of values) {
    if (typeof value === 'string' && value.trim() !== '') return value;
  }
  return null;
}

function numberValue(...values) {
  for (const value of values) {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return 0;
}

function numberValueOrNull(...values) {
  for (const value of values) {
    if (value === null || value === undefined || value === '') continue;
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return null;
}

function mergeObjects(left, right) {
  if (!left) return right || null;
  if (!right) return left;
  return compactObject({
    ...left,
    ...right,
    metrics: compactObject({
      ...(left.metrics || {}),
      ...(right.metrics || {})
    })
  });
}

function visit(value, fn, seen = new Set()) {
  if (!value || typeof value !== 'object' || seen.has(value)) return;
  seen.add(value);
  fn(value);

  if (Array.isArray(value)) {
    for (const item of value) visit(item, fn, seen);
    return;
  }

  for (const item of Object.values(value)) {
    visit(item, fn, seen);
  }
}

function dedupeBy(items, keyFn) {
  const map = new Map();
  for (const item of items) {
    const key = keyFn(item);
    if (!map.has(key)) map.set(key, item);
  }
  return Array.from(map.values());
}
