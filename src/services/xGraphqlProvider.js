import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';

import {
  acquireAccount,
  accountStats as accountStatsImport,
  eligibleAccountCount,
  excludeAccountOperation,
  forgetOperationSuccess,
  parkingHeadroom,
  recordOperationSuccess,
  loadAccountsFromCaptures,
  loadPersistedAccounts,
  markAccountFailure,
  markAccountSuccess,
  operationExclusionLimit,
  operationProvenElsewhere,
  recordAccountRateLimit,
  persistAccounts
} from './accountPool.js';
import { normalizeResponse } from './normalizer.js';
import { requestedTweetIds, lookupTweetsIndividually } from './tweetBatchLookup.js';
import { browserRequest } from './browserClient.js';
import { noteActivity, resetBrowserSessionsForTests, typeaheadBeforeSearch } from './accountBrowserSession.js';
import { inconclusiveSearchError, noSearchResultsError } from './searchErrors.js';
import { assertSearchCircuitClosed, openSearchCircuit } from './searchCircuit.js';
import {
  isSearchOperation,
  measureSearchPhase,
  recordSearchAttempt,
  recordSearchRetry,
  recordSearchUpstreamResponse,
  searchRetryReason
} from './searchDiagnostics.js';
import {
  loadStoredOperations,
  saveStoredOperations,
  serializableOperation
} from './operationStore.js';
import {
  freshTransactionHeaders,
  invalidateLocalTransactionGenerator,
  needsFreshTransactionHeaders
} from '../browser/transactionHeaderPool.js';
import { missingFeatureNames, withMissingFeatures } from './xFeatureDefaults.js';
import { apiHeaderList, headerObject, preflightHeaderList } from './browserHeaders.js';
import { incrementMetric } from './metrics.js';
import { parseCurlCaptures } from '../utils/curlCapture.js';
import { endpointHealth } from './endpointHealth.js';
import { currentXQueryId } from './xOperationRefresh.js';
import { recordRawUpstreamResponse } from './upstreamTransferMetrics.js';

const templates = new Map();
let initialized = false;
let initializationPromise = null;
let storedOperationsLoaded = false;
const discoveredWebTemplates = new Map();

export const endpointOperations = {
  'user:info': 'UserByScreenName',
  'user:by_ids': 'UserByRestId',
  // X's profile tweets tab uses UserOriginalsTimeline, and it carries a far
  // higher allowance than UserTweets: 250 per 15 minutes per account against
  // 50, both measured live. Same variables, same timeline shape, five times the
  // fleet capacity for this endpoint — which is the one customers exhaust.
  // UserTweets stays as the fallback below, so removing the
  // UserOriginalsTimeline template from the store reverts this.
  'user:timeline': 'UserOriginalsTimeline',
  'user:followers': 'Followers',
  'user:verified_followers': 'BlueVerifiedFollowers',
  'user:followers_ids': 'Followers',
  'user:following': 'Following',
  'user:following_ids': 'Following',
  'user:replies': 'UserTweetsAndReplies',
  'user:media': 'UserMedia',
  'user:highlights': 'UserHighlightsTweets',
  'tweet:info': 'TweetDetail',
  'tweet:thread': 'TweetDetail',
  'tweet:details_by_ids': 'TweetResultsByRestIds',
  'tweet:quotes': 'QuoteTweets',
  'tweet:retweets': 'Retweeters',
  'search:search': 'SearchTimeline',
  'search:autocomplete': 'SearchTypeahead',
  'search:trends': 'ExplorePage',
  'search:trend_locations': 'AvailableTrendLocations',
  'community:explore': 'CommunitiesRankedTimeline',
  'community:posts': 'CommunityTweetsTimeline',
  'community:search': 'CommunitiesSearchQuery',
  'community:members': 'CommunityMembersTimeline',
  'community:moderators': 'CommunityModeratorsTimeline',
  'community:details': 'CommunityResultsByRestId',
  'list:search': 'ListSearchTimeline',
  'list:details': 'ListByRestId',
  'list:timeline': 'ListLatestTweetsTimeline',
  'list:members': 'ListMembers',
  'list:followers': 'ListSubscribers',
  'explore:page': 'ExplorePage',
  'timeline:home': 'HomeTimeline',
  'timeline:pinned': 'PinnedTimelines',
  'timeline:generic': 'GenericTimelineById',
  'spaces:info': 'AudioSpaceById',
  'organization:affiliates': 'OrganizationAffiliates',
  'jobs:locations': 'LocationSelectorQuery',
  'jobs:search': 'JobSearchQueryScreenJobsQuery',
  'jobs:details': 'JobDetails'
};

const endpointOperationFallbacks = {
  // If no UserOriginalsTimeline template is stored, this endpoint keeps working
  // on the operation it always used.
  'user:timeline': ['UserTweets'],
  'user:followers_ids': ['Followers'],
  // Older discovery captures used the singular operation name for this shape.
  'tweet:details_by_ids': ['TweetResultByRestId'],
  // Current quote pages issue a SearchTimeline query with quoted_tweet_id.
  'tweet:quotes': ['SearchTimeline'],
  // Current community detail captures in this workspace use CommunityQuery.
  'community:details': ['CommunityQuery'],
  // Current community member pages emit this operation name.
  'community:members': ['PeopleCommunity_Query'],
  'community:moderators': ['PeopleCommunity_Query'],
  // Current jobs pages emit these operation names.
  'jobs:locations': ['JobSearchLocationQuery'],
  'jobs:search': ['JobsSearchQuery'],
  'jobs:details': ['JobScreenQuery'],
  // X currently emits this operation for profile affiliates pages.
  'organization:affiliates': ['UserBusinessProfileTeamTimeline']
};

const endpointRestFallbacks = new Set([
  'search:autocomplete',
  'search:trend_locations'
]);

// Recovery is cheap when a 404 is a one-off and expensive when everything is
// failing: four attempts per request, exactly when upstream is least able to
// take them. After repeated whole-ladder failures for an operation, recovery is
// suppressed briefly and requests fail on their first attempt instead.
const recoveryBreaker = new Map();

function recoverySuppressed(operationName) {
  return (recoveryBreaker.get(operationName)?.until || 0) > Date.now();
}

function noteRecoveryOutcome(operationName, recovered) {
  if (!operationName) return;
  if (recovered) {
    recoveryBreaker.delete(operationName);
    return;
  }
  const entry = recoveryBreaker.get(operationName) || { failures: 0, until: 0 };
  entry.failures += 1;
  const threshold = Number(process.env.X_RECOVERY_BREAKER_FAILURES) > 0
    ? Number(process.env.X_RECOVERY_BREAKER_FAILURES) : 3;
  if (entry.failures >= threshold) {
    const windowMs = Number(process.env.X_RECOVERY_BREAKER_MS) > 0
      ? Number(process.env.X_RECOVERY_BREAKER_MS) : 60000;
    entry.until = Date.now() + windowMs;
    entry.failures = 0;
    incrementMetric('upstream_recovery_suppressed_total', { operation: operationName });
  }
  recoveryBreaker.set(operationName, entry);
}

export function resetRecoveryBreakerForTests() {
  recoveryBreaker.clear();
}

function recordRecoveryStep(domain, endpoint, operationName, reason) {
  recordSearchRetry(domain, endpoint, reason);
  incrementMetric('upstream_recovery_total', { operation: operationName, reason });
}


export async function fetchXGraphQL(domain, endpoint, params) {
  await ensureInitialized();

  const tweetIds = domain === 'tweet' && endpoint === 'details_by_ids'
    ? requestedTweetIds(params.tweet_ids || params.tweetIds || params.ids) : null;

  if (domain === 'user' && endpoint === 'by_ids') {
    return fetchUsersByIds(params);
  }

  if ((domain === 'spaces' && endpoint === 'live_video_status') || endpointRestFallbacks.has(`${domain}:${endpoint}`)) {
    return fetchXRest(domain, endpoint, params);
  }

  const operationName = endpointOperations[`${domain}:${endpoint}`];
  if (!operationName) {
    throw new Error(`No captured X GraphQL operation mapped for ${domain}:${endpoint}`);
  }

  const resolved = resolveOperationTemplate(domain, endpoint);
  const template = domain === 'community' && endpoint === 'search'
    ? await currentWebTemplate('CommunitiesSearchQuery',['CommunitiesExploreTimeline'])
    : domain === 'community' && endpoint === 'members' && params.membership_lookup === true && typeof params.membership_prefix === 'string'
      ? { ...await currentWebTemplate('CommunityMemberRelationshipTypeahead', []),
        features: { responsive_web_graphql_timeline_navigation_enabled: true },
        fieldToggles: { withAuxiliaryUserLabels: false } }
    : domain === 'community' && endpoint === 'members' && params.membership_lookup === true
      ? await currentWebTemplate('membersSliceTimeline_Query', ['PeopleCommunity_Query'])
    : domain === 'jobs' && endpoint === 'locations'
      ? await currentWebTemplate('LocationSelectorQuery',['JobSearchLocationQuery','JobSearchQueryScreenJobsQuery'])
      : resolved.template;
  if (!template) {
    const error = new Error(`Endpoint ${domain}:${endpoint} is unavailable until operation ${operationName} is discovered.`);
    error.statusCode = 501;
    error.code = 'endpoint_unavailable';
    error.operationName = operationName;
    throw error;
  }

  const protectedSearch = isSearchOperation(domain, endpoint);
  if (protectedSearch) await assertSearchCircuitClosed();

  if (tweetIds?.length > 1 && template.operationName === 'TweetResultByRestId') {
    return lookupTweetsIndividually(tweetIds, id => fetchXGraphQL(domain, endpoint, { ...params, tweet_ids: id }));
  }

  let lastError;
  let requestTemplate = template;
  let refreshAttempted = false;
  let emptySearchResponses = 0;
  let dependencyRetryUsed = false;
  let generatorRebuilt = false;
  let transactionForced = false;
  let featuresRepaired = false;
  // Each gated account costs one extra attempt, and no more than two in all, so
  // a widely gated operation cannot turn one request into a sweep of the fleet.
  let gatedRetriesLeft = 2;
  // Accounts that refused this exact request. They are parked only if another
  // account then serves it — see parkSuspects.
  const suspects = [];
  let knownGoodTemplate;
  let attempts = protectedSearch ? 1 : Math.max(template.operationName === 'SearchTimeline' ? 3 : 1,
    Number(process.env.X_GRAPHQL_ATTEMPTS || 2));

  // X answers three different problems with the same empty-bodied 404: a stale
  // transaction ID, an operation that has newly been gated behind one, or a
  // genuinely retired query ID. They are tried in that order of likelihood,
  // each at most once. Reaching for the query ID first is what wrote a bundle
  // ID over a working template and churned the operation store.
  async function recoverFrom404(attempt, carriedTransactionHeaders, account) {
    if (recoverySuppressed(requestTemplate.operationName)) return false;
    if (carriedTransactionHeaders && !generatorRebuilt) {
      generatorRebuilt = true;
      invalidateLocalTransactionGenerator(account);
      attempts = Math.max(attempts, attempt + 2);
      recordRecoveryStep(domain, endpoint, requestTemplate.operationName, 'transaction_generator_rebuild');
      return true;
    }
    if (!carriedTransactionHeaders && !transactionForced
      && process.env.X_TRANSACTION_HEADER_REFRESH_ENABLED === 'true') {
      transactionForced = true;
      attempts = Math.max(attempts, attempt + 2);
      recordRecoveryStep(domain, endpoint, requestTemplate.operationName, 'transaction_header_forced');
      return true;
    }
    if (!refreshAttempted) {
      refreshAttempted = true;
      try {
        const queryId = await measureSearchPhase(domain, endpoint, 'operation_refresh',
          () => currentXQueryId(account, template.operationName));
        if (queryId !== requestTemplate.queryId) {
          // The refreshed ID is a candidate, not a fact: it is adopted only
          // after it returns verified data.
          knownGoodTemplate = requestTemplate;
          requestTemplate = { ...template, queryId };
          attempts = Math.max(attempts, attempt + 2);
          recordRecoveryStep(domain, endpoint, requestTemplate.operationName, 'operation_refresh');
          return true;
        }
      } catch {
        // Preserve the original upstream error; the refresh is best-effort.
      }
    }
    // Everything about the request checks out, so this account may be the
    // restricted part — but "may be" is not enough to act on. Two outages came
    // from parking accounts on suspicion: the only sound evidence is another
    // account serving THIS SAME request successfully. So note the suspicion,
    // retry on a different account, and decide after the outcome is known.
    // If the retry fails too, the request or the resource was the problem and
    // nobody is parked.
    if (template.verifiedAt && suspects.length < operationExclusionLimit()
      && eligibleAccountCount(requestTemplate.operationName) > 1) {
      suspects.push(account);
      attempts = Math.max(attempts, attempt + 2);
      recordRecoveryStep(domain, endpoint, requestTemplate.operationName, 'account_suspected_retry');
      return true;
    }
    return false;
  }

  // Called once a request has actually been served: every account that refused
  // this identical request, while another account answered it, is restricted
  // rather than unlucky.
  function parkSuspects(operationName) {
    // If the ladder also changed the transaction header during this request,
    // the retry may have succeeded because of the fresh header rather than the
    // different account, so the evidence against the account is weak.
    const confidence = (generatorRebuilt || transactionForced) ? 'weak' : 'strong';
    for (const suspect of suspects) {
      if (!parkingHeadroom(operationName)) break;
      if (excludeAccountOperation(suspect, operationName, confidence)) {
        recordRecoveryStep(domain, endpoint, requestTemplate.operationName, 'account_operation_excluded');
      }
    }
    suspects.length = 0;
  }
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    let account;
    try {
      account = await measureSearchPhase(domain, endpoint, 'account_wait',
        () => acquireAccount({ operationName: requestTemplate.operationName }));
    } catch (error) {
      if (protectedSearch) await openSearchCircuit(error);
      throw error;
    }
    recordSearchAttempt(domain, endpoint);
    if (domain === 'search' && endpoint === 'search' && attempt === 0 && !params.cursor) {
      // The suggestions reach X before the search, as they do from a person typing.
      await measureSearchPhase(domain, endpoint, 'typeahead',
        () => typeaheadBeforeSearch(account, params.q || params.query));
    }
    // callXGraphQL reports back whether it actually attached a transaction
    // header, which the catch below needs to tell the causes of a 404 apart.
    // Configuration is not enough: a best-effort attach can fail quietly.
    const attemptOptions = { forceTransactionHeaders: transactionForced };
    try {
      const data = await callXGraphQL(account, requestTemplate, domain, endpoint, params,
        attemptOptions);
      if (requestTemplate !== template) {
        try {
          await upsertXGraphQLOperation({
            ...requestTemplate,
            source: 'x_web_bundle',
            discoveredAt: new Date().toISOString()
          });
        } catch (error) {
          console.warn(`X operation ${template.operationName} refreshed in memory but could not be persisted: ${error.message}`);
        }
      }
      const normalized = await measureSearchPhase(domain, endpoint, 'normalize',
        () => normalizeXResponse(domain, endpoint, params, data));
      markAccountSuccess(account);
      recordOperationSuccess(account, requestTemplate.operationName);
      // This request is served, so any account that refused the identical
      // request is genuinely restricted for this operation.
      parkSuspects(requestTemplate.operationName);
      if (domain === 'search' && endpoint === 'search' && normalized.items.length === 0 && !params.cursor) {
        if (protectedSearch) {
          lastError = noSearchResultsError(endpoint);
          break;
        }
        emptySearchResponses += 1;
        if (emptySearchResponses >= 2) {
          lastError = noSearchResultsError(endpoint);
          break;
        }
        if (attempt + 1 === attempts) {
          lastError = inconclusiveSearchError();
          break;
        }
        recordSearchRetry(domain, endpoint, 'empty_result');
        continue;
      }
      return normalized;
    } catch (error) {
      error.operationName ||= requestTemplate.operationName;
      lastError = error;
      // A 404 is the one upstream status worth retrying in place, and protected
      // search used to be thrown out of this catch before any of the recovery
      // below could run — so a stale transaction ID opened the circuit, the
      // generator was never rebuilt, and /search stayed down for three weeks.
      // Each recovery fires at most once, so a 404 costs at most three upstream
      // calls; every other status still ends search on its single attempt.
      if (error.statusCode === 404
        && await recoverFrom404(attempt, attemptOptions.attachedTransactionHeader === true, account)) {
        continue;
      }
      // X's schema gained a feature switch this template does not carry. It
      // names them in the error body, so fill them from observed browser values
      // and retry once, rather than leaving the endpoint dark until someone
      // patches the template by hand. This is the other half of template drift:
      // the query-ID refresh never touched feature sets.
      if (error.statusCode === 400 && !featuresRepaired) {
        const repaired = withMissingFeatures(requestTemplate.features,
          missingFeatureNames(error.body));
        if (repaired) {
          featuresRepaired = true;
          requestTemplate = { ...requestTemplate, features: repaired };
          attempts = Math.max(attempts, attempt + 2);
          recordRecoveryStep(domain, endpoint, requestTemplate.operationName, 'features_repaired');
          continue;
        }
      }
      // X told us outright that this account may not run this operation. That
      // is proof about the account, not about the request, so withdraw it and
      // let the next attempt pick different capacity — including on the search
      // path, which otherwise gets a single attempt and would hand the customer
      // an error one idle account could have answered. The credentials are
      // fine, so this is not an account failure and must not cost the account
      // its standing. parkingHeadroom still applies: if X ever gates an
      // operation fleet-wide, this must not withdraw every account at once.
      if (error.accountOperationGated) {
        const gatedOperation = requestTemplate.operationName;
        if (parkingHeadroom(gatedOperation)
          && excludeAccountOperation(account, gatedOperation, 'strong')) {
          recordRecoveryStep(domain, endpoint, gatedOperation, 'account_operation_gated');
        }
        if (gatedRetriesLeft > 0) {
          gatedRetriesLeft -= 1;
          attempts = Math.max(attempts, attempt + 2);
          continue;
        }
        throw error;
      }
      if (protectedSearch) {
        if (isRetryableUpstreamError(error)) await markAccountFailure(account, error);
        // If another account served this operation recently, a refusal here is
        // about this account, not about search. Set it (and any account that
        // refused earlier in this request) aside and fail only this request.
        // Pausing search for every customer is kept for when no account has
        // managed a search recently, which is when the operation itself may be
        // broken. Two refused accounts triggered ten global 15-minute pauses in
        // one night under the old rule.
        const refused = Number(error.statusCode || error.upstreamStatus) === 404
          && operationProvenElsewhere(requestTemplate.operationName, account?.accountKey);
        if (refused) {
          for (const refuser of new Set([...suspects, account])) {
            if (!parkingHeadroom(requestTemplate.operationName)) break;
            if (excludeAccountOperation(refuser, requestTemplate.operationName, 'strong')) {
              recordRecoveryStep(domain, endpoint, requestTemplate.operationName, 'account_refused_parked');
            }
          }
          throw singleAttemptSearchError(error);
        }
        await openSearchCircuit(error);
        throw singleAttemptSearchError(error);
      }
      if(error.code==='upstream_dependency_unavailable'){
        // Retry one explicitly classified server dependency failure through
        // the normal acquisition/cooldown path; never penalize credentials.
        if(!dependencyRetryUsed && attempt+1<attempts){
          dependencyRetryUsed=true;
          await new Promise(resolve=>setTimeout(resolve,500));
          continue;
        }
        throw error;
      }
      // Response decoding/identity failures do not prove an account is bad.
      if (error.code === 'upstream_invalid_user_timeline' && attempt + 1 < Math.min(attempts, 2)) continue;
      if (/^upstream_(graphql_error|identity_|invalid_|incomplete_|media_identity_)/.test(error.code || '')) throw error;
      if (error.code === 'resource_not_found') throw error;
      // Empty personalized recommendation shells are not invalid credentials.
      // Allow the existing bounded retry, without declaring an empty success.
      if (error.code === 'upstream_empty_community_explore') {
        if (attempt + 1 < attempts) continue;
        throw error;
      }
      if (knownGoodTemplate && requestTemplate !== knownGoodTemplate) {
        // The refreshed query ID failed as well; keep serving the known-good one.
        requestTemplate = knownGoodTemplate;
      }
      if (isRetryableUpstreamError(error)) {
        await markAccountFailure(account, error);
        if ([401, 403, 429].includes(error.statusCode)) throw customerSafeUpstreamError(error);
        if (attempt + 1 < attempts) recordSearchRetry(domain, endpoint, searchRetryReason(error));
        continue;
      }
      if (error.statusCode === 404 && template.operationName === 'SearchTimeline'
        && attempt + 1 < attempts) {
        // X can return a transient 404 even when the current query ID is valid.
        recordSearchRetry(domain, endpoint, 'upstream_not_found');
        continue;
      }
      if(error.upstreamStatus===404 && attempt+1<Math.min(attempts,2))continue;
      throw customerSafeUpstreamError(error);
    }
  }

  throw domain === 'search' && endpoint === 'search'
    ? lastError
    : customerSafeUpstreamError(lastError);
}

async function currentWebTemplate(operationName, baseNames) {
  const cached=discoveredWebTemplates.get(operationName);
  if (cached && Date.now()-cached.at<300000) return cached.promise;
  const promise = (async () => {
    const account = await acquireAccount({ operationName });
    const queryId = await currentXQueryId(account, operationName);
    const base = baseNames.map(name=>templates.get(name)).find(Boolean);
    return { ...base, operationName, queryId, variables: {},
      features: base?.features || {}, headers: base?.headers || {}, source: 'x_web_bundle' };
  })().catch(error => { discoveredWebTemplates.delete(operationName); throw error; });
  discoveredWebTemplates.set(operationName,{at:Date.now(),promise});
  return promise;
}

async function fetchUsersByIds(params) {
  if (process.env.X_USERS_BY_IDS_ENABLED !== 'true') {
    const error = new Error('X currently rejects the web UserByRestId operation. Configure an approved user-lookup provider before enabling this endpoint.');
    error.statusCode = 503;
    error.code = 'upstream_operation_blocked';
    error.operationName = 'UserByRestId';
    throw error;
  }

  const ids = listParam(params.user_ids || params.userIds || params.ids);
  const maxIds = Number(process.env.X_USERS_BY_IDS_MAX || 100);
  if (ids.length === 0 || ids.length > maxIds) {
    const error = new Error(`user_ids must contain between 1 and ${maxIds} IDs.`);
    error.statusCode = 400;
    error.code = 'bad_request';
    throw error;
  }

  // X refuses UserByRestId and UsersByRestIds with 403 on every session, so the
  // direct route does not exist. Two working calls replace it: a REST lookup
  // turns ids into handles in one request, then UserByScreenName - which does
  // work - returns each full profile.
  //
  // The cost is honest: one call per user rather than one per batch. It is paid
  // because the alternative is the 503 that produced three quarters of all
  // customer errors.
  const template = resolveOperationTemplate('user', 'info').template;
  if (!template) {
    const error = new Error('Endpoint user:by_ids is unavailable until operation UserByScreenName is discovered.');
    error.statusCode = 501;
    error.code = 'endpoint_unavailable';
    error.operationName = 'UserByScreenName';
    throw error;
  }

  const handles = await resolveHandlesForIds(ids);
  const missing = ids.filter(id => !handles.has(id));
  if (missing.length === ids.length) {
    const error = new Error('X did not resolve any of the requested user IDs.');
    error.statusCode = 404;
    error.code = 'resource_not_found';
    error.publicMessage = true;
    throw error;
  }

  const results = [];
  for (const userId of ids) {
    const handle = handles.get(userId);
    // An id X will not resolve is a deleted or suspended account, not a failure
    // of ours: skip it rather than failing the whole batch.
    if (!handle) continue;
    let lastError;
    for (let attempt = 0; attempt < Number(process.env.X_GRAPHQL_ATTEMPTS || 2); attempt += 1) {
      const account = await acquireAccount({ operationName: template.operationName });
      try {
        results.push(await callXGraphQL(account, template, 'user', 'info', { username: handle }));
        markAccountSuccess(account);
        recordOperationSuccess(account, template.operationName);
        lastError = null;
        break;
      } catch (error) {
        error.operationName ||= template.operationName;
        lastError = error;
        if (isRetryableUpstreamError(error)) {
          if (error.statusCode !== 403) await markAccountFailure(account, error);
          if ([401, 403, 429].includes(error.statusCode)) throw customerSafeUpstreamError(error);
          continue;
        }
        throw error;
      }
    }
    if (lastError) throw customerSafeUpstreamError(lastError);
  }
  return normalizeXResponse('user', 'by_ids', params, { results });
}

// ids -> handles, in one REST call per 100 ids. Returns only what X resolved:
// an id it does not return is a deleted or suspended account.
async function resolveHandlesForIds(ids) {
  const handles = new Map();
  for (let offset = 0; offset < ids.length; offset += 100) {
    const batch = ids.slice(offset, offset + 100);
    let lastError;
    for (let attempt = 0; attempt < Number(process.env.X_GRAPHQL_ATTEMPTS || 2); attempt += 1) {
      const account = await acquireAccount({ operationName: 'user:id_lookup' });
      try {
        const payload = await callXRest(account, 'user', 'id_lookup', { user_ids: batch });
        markAccountSuccess(account);
        for (const entry of Array.isArray(payload) ? payload : []) {
          const id = String(entry.id_str || entry.id || '');
          if (id && entry.screen_name) handles.set(id, entry.screen_name);
        }
        lastError = null;
        break;
      } catch (error) {
        lastError = error;
        if (isRetryableUpstreamError(error)) {
          if (error.statusCode !== 403) await markAccountFailure(account, error);
          // A denial is about the request, not the account: spending a second
          // account on it only burns credentials, exactly as the GraphQL path
          // already refuses to do.
          if ([401, 403, 429].includes(error.statusCode)) throw customerSafeUpstreamError(error);
          continue;
        }
        throw error;
      }
    }
    if (lastError) throw customerSafeUpstreamError(lastError);
  }
  return handles;
}

export async function loadXGraphQLCaptureFile(filePath) {
  const text = await readFile(filePath, 'utf8');
  const captures = parseCurlCaptures(text);
  for (const capture of captures) {
    templates.set(capture.operationName, capture);
  }
  loadAccountsFromCaptures(captures);
  await persistAccounts();
  return { templates: templates.size, captures: captures.length };
}

export async function loadXGraphQLCaptureDirectory(dirPath) {
  const files = await captureFiles(dirPath);
  let captures = 0;
  for (const filePath of files) {
    const result = await loadXGraphQLCaptureFile(filePath);
    captures += result.captures;
  }
  return { templates: templates.size, captures, files: files.length };
}

export function resetXGraphQLProviderForTests() {
  templates.clear();
  initialized = false;
  initializationPromise = null;
  storedOperationsLoaded = false;
  resetBrowserSessionsForTests();
}

export async function warmupXGraphQLProvider() {
  await ensureInitialized();
  return xGraphQLReadiness();
}

export function xGraphQLReadiness() {
  const mappedOperations = new Set(Object.entries(endpointOperations).flatMap(([key, operationName]) => [
    operationName,
    ...(endpointOperationFallbacks[key] || [])
  ]));
  const loadedOperations = Array.from(mappedOperations).filter((operationName) => templates.has(operationName));
  const missingEndpointOperations = Object.entries(endpointOperations)
    .filter(([key]) => !endpointRestFallbacks.has(key))
    .filter(([key]) => !resolveOperationTemplateByKey(key).template)
    .map(([, operationName]) => operationName);
  return {
    initialized,
    accounts: accountStatsSafe().length,
    operations: templates.size,
    mapped_operations: mappedOperations.size,
    loaded_mapped_operations: loadedOperations.length,
    missing_mapped_operations: Array.from(new Set(missingEndpointOperations)),
    ready: initialized && accountStatsSafe().length > 0 && loadedOperations.length > 0
  };
}

async function ensureInitialized() {
  if (initialized) return;
  if (initializationPromise) {
    await initializationPromise;
    return;
  }

  initializationPromise = initializeProvider().finally(() => {
    initializationPromise = null;
  });

  await initializationPromise;
}

async function initializeProvider() {
  const persistedAccounts = await loadPersistedAccounts();

  const capturePath = process.env.X_CURL_CAPTURE_PATH;
  const captureDir = process.env.X_CURL_CAPTURE_DIR;
  if (persistedAccounts === 0 && !capturePath && !captureDir && process.env.REQUIRE_X_CURL_CAPTURE !== 'false') {
    throw new Error('X_CURL_CAPTURE_PATH or X_CURL_CAPTURE_DIR is required when UPSTREAM_PROVIDER=x_graphql');
  }

  if (capturePath) {
    await loadXGraphQLCaptureFile(capturePath);
  }
  if (captureDir) {
    await loadXGraphQLCaptureDirectory(captureDir);
  }
  await loadPersistedOperations();
  initialized = true;
}

function accountStatsSafe() {
  try {
    return accountStatsImport();
  } catch {
    return [];
  }
}

function routeFor(domain, endpoint) {
  const routes = {
    'user:info': '/user/info',
    'user:by_ids': '/users/by-ids',
    'user:timeline': '/user/timeline',
    'user:followers': '/user/followers',
    'user:verified_followers': '/user/verified-followers',
    'user:followers_ids': '/user/followers-ids',
    'user:following': '/user/following',
    'user:following_ids': '/user/following-ids',
    'user:replies': '/user/replies',
    'user:media': '/user/media',
    'user:highlights': '/user/highlights',
    'tweet:info': '/tweet/info',
    'tweet:thread': '/tweet/thread',
    'tweet:details_by_ids': '/posts/details-by-ids',
    'tweet:quotes': '/post/quotes',
    'tweet:retweets': '/tweet/retweets',
    'search:search': '/search',
    'search:autocomplete': '/explore/autocomplete',
    'search:trends': '/trends',
    'search:trend_locations': '/trends/locations',
    'community:explore': '/community/explore',
    'community:posts': '/community/posts',
    'community:search': '/community/search',
    'community:members': '/community/members',
    'community:moderators': '/community/moderators',
    'community:details': '/community/details',
    'list:search': '/list/search',
    'list:details': '/list/details',
    'list:timeline': '/list/timeline',
    'list:members': '/list/members',
    'list:followers': '/list/followers',
    'explore:page': '/explore/page',
    'timeline:home': '/timeline/home',
    'timeline:pinned': '/timeline/pinned',
    'timeline:generic': '/timeline/generic',
    'spaces:info': '/spaces/info',
    'organization:affiliates': '/organization/affiliates',
    'jobs:locations': '/jobs/locations',
    'jobs:search': '/jobs/search',
    'jobs:details': '/jobs/details'
  };
  return routes[`${domain}:${endpoint}`] || `/${domain}/${endpoint}`;
}

function routesFor(domain, endpoint) {
  const key = `${domain}:${endpoint}`;
  const aliases = {
    'user:info': ['/user/info', '/user/by-username', '/user/about'],
    'user:timeline': ['/user/timeline', '/user/tweets'],
    'user:following': ['/user/following', '/user/followings'],
    'user:replies': ['/user/replies', '/user/replies-v2'],
    'tweet:info': ['/tweet/info', '/post/details-v2'],
    'tweet:thread': ['/tweet/thread', '/post/comments', '/post/comments-v2'],
    'tweet:details_by_ids': ['/posts/details-by-ids', '/posts/details-by-ids-v2'],
    'tweet:retweets': ['/tweet/retweets', '/post/retweets'],
    'search:search': ['/search', '/explore/search-twitter', '/explore/search-twitter-v2', '/explore/search-twitter-v3'],
    'search:trends': ['/trends', '/trends/by-location'],
    'community:explore': ['/community/explore', '/community/popular'],
    'community:posts': ['/community/posts', '/community/timeline', '/community/tweets'],
    'community:members': ['/community/members', '/community/members-v2'],
    'community:details': ['/community/details', '/community/about'],
    'spaces:live_video_status': ['/spaces/live-video-status', '/live-video/status']
  };
  return aliases[key] || [routeFor(domain, endpoint)];
}

export async function upsertXGraphQLOperation(template) {
  if (!template?.operationName || !template?.queryId) {
    return false;
  }

  await ensureStoredOperationsLoaded();

  templates.set(template.operationName, {
    headers: {},
    ...template,
    source: template.source || 'discovery',
    discoveredAt: template.discoveredAt || new Date().toISOString()
  });
  await persistXGraphQLOperations();
  return true;
}

export async function persistXGraphQLOperations() {
  await saveStoredOperations(Array.from(templates.values()).map(serializableOperation));
  return templates.size;
}

export function operationStats() {
  return Array.from(templates.values()).map((template) => ({
    operationName: template.operationName,
    queryId: template.queryId,
    source: template.source || 'capture',
    discoveredAt: template.discoveredAt,
    hasFeatures: Boolean(template.features),
    hasFieldToggles: Boolean(template.fieldToggles)
  }));
}

export function endpointCapabilityStats() {
  const graphql = Object.entries(endpointOperations).flatMap(([key, operationName]) => {
    const [domain, endpoint] = key.split(':');
    const { template, resolvedOperationName } = resolveOperationTemplateByKey(key);
    const restAvailable = endpointRestFallbacks.has(key) && accountStatsSafe().length > 0;
    const configuredBlocked = key === 'user:by_ids' && process.env.X_USERS_BY_IDS_ENABLED !== 'true';
    const health = configuredBlocked
      ? {
          key,
          status: 'blocked',
          lastStatusCode: 503,
          lastErrorCode: 'upstream_operation_blocked',
          lastErrorMessage: 'X currently rejects the web UserByRestId operation.',
          lastCheckedAt: null,
          consecutiveFailures: 0
        }
      : endpointHealth(key);
    return routesFor(domain, endpoint).map((route) => ({
      domain,
      endpoint,
      route,
      operationName,
      resolvedOperationName,
      available: !configuredBlocked && (Boolean(template) || restAvailable),
      source: template?.source || (restAvailable ? 'x_rest' : null),
      discoveredAt: template?.discoveredAt || null,
      ...health
    }));
  });

  const rest = [
    {
      domain: 'spaces',
      endpoint: 'live_video_status',
      route: '/spaces/live-video-status',
      operationName: 'live_video_stream/status',
      available: process.env.X_LIVE_VIDEO_STATUS_AVAILABLE === 'true' || accountStatsSafe().length > 0,
      source: 'x_rest',
      discoveredAt: null
    },
    {
      domain: 'spaces',
      endpoint: 'live_video_status',
      route: '/live-video/status',
      operationName: 'live_video_stream/status',
      available: process.env.X_LIVE_VIDEO_STATUS_AVAILABLE === 'true' || accountStatsSafe().length > 0,
      source: 'x_rest',
      discoveredAt: null
    }
  ];

  const tweetInfo = resolveOperationTemplateByKey('tweet:info').template;
  const derived = ['/tweet/media', '/posts/media', '/media/download'].map((route) => ({
    domain: 'media',
    endpoint: route === '/media/download' ? 'download' : 'details',
    route,
    operationName: 'TweetDetail',
    resolvedOperationName: tweetInfo?.operationName || null,
    available: Boolean(tweetInfo),
    source: 'derived',
    discoveredAt: tweetInfo?.discoveredAt || null,
    ...endpointHealth('tweet:info')
  }));
  const retired = [{
    domain: 'community',
    endpoint: 'topics',
    route: '/community/topics',
    operationName: 'CommunityTopicsTimeline',
    resolvedOperationName: null,
    available: false,
    source: null,
    discoveredAt: null,
    status: 'retired',
    lastStatusCode: 410,
    lastErrorCode: 'endpoint_retired',
    lastErrorMessage: 'X no longer exposes CommunityTopicsTimeline.',
    lastCheckedAt: null,
    consecutiveFailures: 0
  }];

  return [
    ...graphql,
    ...rest.map((item) => ({
      ...item,
      ...endpointHealth(`${item.domain}:${item.endpoint}`)
    })),
    ...derived,
    ...retired
  ];
}

function resolveOperationTemplate(domain, endpoint) {
  return resolveOperationTemplateByKey(`${domain}:${endpoint}`);
}

function resolveOperationTemplateByKey(key) {
  const candidates = [
    endpointOperations[key],
    ...(endpointOperationFallbacks[key] || [])
  ].filter(Boolean);

  for (const candidate of candidates) {
    const template = templates.get(candidate);
    if (template) {
      return { template, resolvedOperationName: candidate };
    }
  }

  return { template: null, resolvedOperationName: null };
}

async function loadPersistedOperations() {
  const operations = await loadStoredOperations();
  for (const operation of operations) {
    templates.set(operation.operationName, {
      headers: {},
      ...operation,
      source: operation.source || 'store'
    });
  }
  storedOperationsLoaded = true;
}

async function ensureStoredOperationsLoaded() {
  if (storedOperationsLoaded) return;
  await loadPersistedOperations();
}

// Operations X will only answer when the request carries a valid
// x-client-transaction-id. The configured and hardcoded names are a starting
// point, not the truth: X extends this requirement to new operations over time,
// and each one it adds starts returning an empty-bodied 404 that is
// indistinguishable from a retired query ID. `requiresTransactionHeaders` is
// learned at runtime and persisted, so the list repairs itself instead of
// leaving an endpoint dark. Both the request builder and the 404 recovery path
// read this, so they cannot drift apart.
function usesTransactionHeaders(template) {
  const operationName = typeof template === 'string' ? template : template?.operationName;
  if (typeof template === 'object' && template?.requiresTransactionHeaders) return true;
  return needsFreshTransactionHeaders(operationName)
    || ['Followers', 'CommunitiesSearchQuery', 'LocationSelectorQuery'].includes(operationName);
}

async function callXGraphQL(account, template, domain, endpoint, params, options = {}) {
  const referer = params.referer || refererFor(domain, endpoint, params) || template.headers.referer || 'https://x.com/';
  let requestTemplate = template;
  let url = buildXGraphQLUrl(requestTemplate, domain, endpoint, params);
  // A signed-in browser attaches x-client-transaction-id to every GraphQL
  // request — all 21 operations captured in reports/browser-templates-*.json do.
  // X answers a request missing one with an empty-bodied 404 that reads exactly
  // like a retired query ID, which is the trap this whole class of outage came
  // from. So the header goes on everything.
  //
  // Required operations keep the strict behaviour: if the header cannot be made,
  // the request fails loudly rather than going out in a state X will refuse.
  // For the rest it is best-effort, so a generator problem degrades those
  // operations instead of taking every endpoint down at once.
  const strictTransactionHeaders = usesTransactionHeaders(template)
    || options.forceTransactionHeaders === true;
  // Still subject to the pool's master switch: where transaction headers are
  // turned off entirely, nothing here starts fetching documents or acquiring
  // accounts to build them.
  const attachToEveryOperation = process.env.X_TRANSACTION_HEADER_ALL_OPERATIONS !== 'false'
    && process.env.X_TRANSACTION_HEADER_REFRESH_ENABLED === 'true';
  let dynamicHeaders = {};
  if (strictTransactionHeaders) {
    dynamicHeaders = await measureSearchPhase(domain, endpoint, 'transaction_header',
      () => freshTransactionHeaders(template.operationName, referer, new URL(url).pathname, account));
  } else if (attachToEveryOperation) {
    try {
      dynamicHeaders = await measureSearchPhase(domain, endpoint, 'transaction_header',
        () => freshTransactionHeaders(template.operationName, referer, new URL(url).pathname, account));
    } catch {
      // Best-effort: continue without it. A 404 that follows is handled by the
      // recovery ladder, which will force the header and retry.
      dynamicHeaders = {};
    }
  }
  options.attachedTransactionHeader = Boolean(dynamicHeaders['x-client-transaction-id']);
  if (dynamicHeaders._queryId && dynamicHeaders._queryId !== template.queryId && !template.verifiedAt) {
    // X's web bundle advertises query IDs that its own API still rejects with 404.
    // Only a template that has never served a verified response may be displaced here.
    requestTemplate = { ...template, queryId: dynamicHeaders._queryId };
    url = buildXGraphQLUrl(requestTemplate, domain, endpoint, params);
  }
  const { response, body } = await measureSearchPhase(domain, endpoint, 'upstream_http', async () => {
    const response = await browserRequest(account, url, {
      headers: xHeaderList(account, requestTemplate, domain, endpoint, params, dynamicHeaders)
    });
    return { response, body: response.body };
  });
  noteActivity(account, referer);
  recordRawUpstreamResponse({ provider: 'x_web_graphql', domain, endpoint,
    status: response.statusCode, body });
  recordSearchUpstreamResponse(domain, endpoint, response.statusCode);
  recordAccountRateLimit(account, requestTemplate.operationName, response.headers);
  if (response.statusCode >= 400) {
    const error = new Error(`X upstream failed with HTTP ${response.statusCode}`);
    error.statusCode = response.statusCode;
    error.upstreamStatus = response.statusCode;
    error.body = body;
    error.rateLimitResetAt = rateLimitResetAt(response.headers);
    throw error;
  }

  const payload = JSON.parse(body);
  const verified = Boolean(payload?.data && Object.keys(payload.data).length) && !payload?.errors?.length;
  if (verified) {
    // If the request only worked because a transaction header was forced onto
    // it, record that: the next request then carries one from the start instead
    // of spending a 404 to rediscover the same thing.
    const learnedRequirement = options.forceTransactionHeaders === true
      && !template.requiresTransactionHeaders;
    if (requestTemplate !== template || !template.verifiedAt || learnedRequirement) {
      const queryIdChanged = template.queryId !== requestTemplate.queryId;
      template.queryId = requestTemplate.queryId;
      template.verifiedAt = new Date().toISOString();
      if (learnedRequirement) template.requiresTransactionHeaders = true;
      await upsertXGraphQLOperation(template);
      // Proof of who could serve the old query ID says nothing about the new
      // one, so it is dropped rather than used to park accounts that have not
      // been tried against this template.
      if (queryIdChanged) forgetOperationSuccess(template.operationName);
    }
  }

  return payload;
}

async function fetchXRest(domain, endpoint, params) {
  let lastError;
  let emptyAutocompleteResponses = 0;
  const protectedSearch = isSearchOperation(domain, endpoint);
  if (protectedSearch) await assertSearchCircuitClosed();
  const attempts = protectedSearch ? 1 : Math.max(endpoint === 'autocomplete' && domain === 'search' ? 2 : 1,
    Number(process.env.X_GRAPHQL_ATTEMPTS || 2));
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    const operationName = endpointOperations[`${domain}:${endpoint}`] || `${domain}:${endpoint}`;
    let account;
    try {
      account = await measureSearchPhase(domain, endpoint, 'account_wait',
        () => acquireAccount({ operationName }));
    } catch (error) {
      if (protectedSearch) await openSearchCircuit(error);
      throw error;
    }
    recordSearchAttempt(domain, endpoint);
    try {
      const data = await callXRest(account, domain, endpoint, params);
      const normalized = await measureSearchPhase(domain, endpoint, 'normalize',
        () => normalizeXResponse(domain, endpoint, params, data));
      markAccountSuccess(account);
      if (domain === 'search' && endpoint === 'autocomplete' && normalized.items.length === 0) {
        emptyAutocompleteResponses += 1;
        if (emptyAutocompleteResponses >= 2) {
          lastError = noSearchResultsError(endpoint);
          break;
        }
        if (attempt + 1 === attempts) {
          lastError = inconclusiveSearchError();
          break;
        }
        recordSearchRetry(domain, endpoint, 'empty_result');
        continue;
      }
      return normalized;
    } catch (error) {
      error.operationName ||= operationName;
      lastError = error;
      if (protectedSearch) {
        if (isRetryableUpstreamError(error)) await markAccountFailure(account, error);
        await openSearchCircuit(error);
        throw singleAttemptSearchError(error);
      }
      if (isRetryableUpstreamError(error)) {
        await markAccountFailure(account, error);
        if ([401, 403, 429].includes(error.statusCode)) throw customerSafeUpstreamError(error);
        if (attempt + 1 < attempts) recordSearchRetry(domain, endpoint, searchRetryReason(error));
        continue;
      }
      throw error;
    }
  }

  throw lastError;
}

async function callXRest(account, domain, endpoint, params) {
  const url = buildXRestUrl(domain, endpoint, params);
  const referer = params.referer || refererFor(domain, endpoint, params) || 'https://x.com/';
  const crossSite = new URL(url).hostname !== 'x.com';
  let transactionId;
  if (!crossSite) {
    try {
      transactionId = (await freshTransactionHeaders(endpointOperations[`${domain}:${endpoint}`] || `${domain}:${endpoint}`,
        referer, new URL(url).pathname, account))['x-client-transaction-id'];
    } catch {
      // Best-effort, as for GraphQL operations that do not require one.
    }
  }
  const headers = apiHeaderList(account, { referer, transactionId, site: crossSite ? 'same-site' : 'same-origin' });
  const { response, body } = await measureSearchPhase(domain, endpoint, 'upstream_http', async () => {
    // From x.com, a call to api.x.com with these headers is preceded by a CORS
    // preflight. Chrome caches preflights per URL, and each lookup URL is new.
    if (crossSite) {
      const requestHeaders = headers.map(([name]) => name)
        .filter((name) => name.startsWith('x-') || ['authorization', 'content-type'].includes(name)).sort().join(',');
      await browserRequest(account, url, { method: 'OPTIONS',
        headers: preflightHeaderList(account, { requestHeaders, referer }) }).catch(() => null);
    }
    const response = await browserRequest(account, url, { headers });
    return { response, body: response.body };
  });
  noteActivity(account);
  recordRawUpstreamResponse({ provider: 'x_web_rest', domain, endpoint,
    status: response.statusCode, body });
  recordSearchUpstreamResponse(domain, endpoint, response.statusCode);
  recordAccountRateLimit(account, endpointOperations[`${domain}:${endpoint}`] || `${domain}:${endpoint}`, response.headers);
  if (response.statusCode >= 400) {
    const error = new Error(`X upstream failed with HTTP ${response.statusCode}`);
    error.statusCode = response.statusCode;
    error.upstreamStatus = response.statusCode;
    error.body = body;
    error.rateLimitResetAt = rateLimitResetAt(response.headers);
    throw error;
  }

  return JSON.parse(body);
}

function rateLimitResetAt(headers) {
  const seconds = Number(headers?.['x-rate-limit-reset']);
  return Number.isFinite(seconds) && seconds > 0 ? seconds * 1000 : null;
}

function isRetryableUpstreamError(error = {}) {
  if ([401, 403, 429].includes(error.statusCode)) return true;
  if (Number(error.statusCode) >= 500) return true;
  return new Set([
    'UND_ERR_HEADERS_TIMEOUT',
    'UND_ERR_BODY_TIMEOUT',
    'UND_ERR_CONNECT_TIMEOUT',
    'ECONNRESET',
    'ETIMEDOUT'
  ]).has(error.code);
}

function customerSafeUpstreamError(error = {}) {
  if(error.upstreamStatus===404){
    const publicError=new Error('X rejected the upstream operation (HTTP 404). This does not establish that the requested account or resource is missing.');
    Object.assign(publicError,{statusCode:503,code:'upstream_operation_unavailable',upstreamStatus:404,operationName:error.operationName,publicMessage:true});
    return publicError;
  }
  if (![401,403,429].includes(error.statusCode) || !error.upstreamStatus) return error;
  const rateLimited = error.statusCode === 429;
  const publicError = new Error(rateLimited
    ? 'The upstream operation has exhausted its current allowance.'
    : 'The upstream operation is currently rejecting server-side requests.');
  publicError.statusCode = 503;
  publicError.code = rateLimited ? 'upstream_rate_limited' : 'upstream_operation_blocked';
  publicError.upstreamStatus = error.upstreamStatus;
  publicError.publicMessage = true;
  publicError.operationName = error.operationName;
  publicError.rateLimitResetAt = error.rateLimitResetAt;
  return publicError;
}

function singleAttemptSearchError(error = {}) {
  if (error.statusCode === 429 || error.upstreamStatus === 429) {
    const publicError = new Error('One upstream search account reached its current allowance. This request was not retried automatically; submit a new request to use other available capacity.');
    Object.assign(publicError, {
      statusCode: 503,
      code: 'search_attempt_rate_limited',
      upstreamStatus: 429,
      operationName: error.operationName,
      publicMessage: true
    });
    return publicError;
  }
  if ([401, 403].includes(Number(error.statusCode || error.upstreamStatus))) {
    const publicError = new Error('One upstream search account rejected this attempt. It was quarantined and this request was not retried automatically; submit a new request to try remaining eligible capacity.');
    Object.assign(publicError, {
      statusCode: 503,
      code: 'search_attempt_rejected',
      upstreamStatus: Number(error.statusCode || error.upstreamStatus),
      operationName: error.operationName,
      publicMessage: true
    });
    return publicError;
  }
  return customerSafeUpstreamError(error);
}

function buildXRestUrl(domain, endpoint, params) {
  if (domain === 'search' && endpoint === 'autocomplete') {
    const url = new URL('https://x.com/i/api/1.1/search/typeahead.json');
    url.searchParams.set('include_ext_is_blue_verified', '1');
    url.searchParams.set('include_ext_verified_type', '1');
    url.searchParams.set('include_ext_profile_image_shape', '1');
    url.searchParams.set('q', params.q || params.query || '');
    url.searchParams.set('src', params.src || 'search_box');
    url.searchParams.set('result_type', params.result_type || 'cashtags,events,users,topics,lists');
    return url.toString();
  }

  if (domain === 'search' && endpoint === 'trend_locations') {
    return 'https://x.com/i/api/1.1/trends/available.json';
  }

  // X answers UserByRestId and UsersByRestIds with 403 for every session we
  // have, with or without a transaction header. This REST route still resolves
  // ids to handles - 200, up to 100 ids per call, 500 per 15 minutes - and it is
  // the only working way into /users/by-ids. Note the api.x.com host: the
  // x.com/i/api equivalent is 403 like the GraphQL pair.
  if (domain === 'user' && endpoint === 'id_lookup') {
    const ids = Array.isArray(params.user_ids) ? params.user_ids : String(params.user_ids || '').split(',');
    const url = new URL('https://api.x.com/1.1/friendships/lookup.json');
    url.searchParams.set('user_id', ids.map(id => String(id).trim()).filter(Boolean).join(','));
    return url.toString();
  }

  if (domain === 'spaces' && endpoint === 'live_video_status') {
    const videoId = params.video_id || params.videoId || params.id;
    const url = new URL(`https://x.com/i/api/1.1/live_video_stream/status/${encodeURIComponent(videoId)}`);
    url.searchParams.set('client', params.client || 'web');
    url.searchParams.set('use_syndication_guest_id', String(params.use_syndication_guest_id || false));
    url.searchParams.set('cookie_set_host', params.cookie_set_host || 'x.com');
    return url.toString();
  }

  throw new Error(`No X REST endpoint mapped for ${domain}:${endpoint}`);
}

function buildXGraphQLUrl(template, domain, endpoint, params) {
  const url = new URL(`https://x.com/i/api/graphql/${template.queryId}/${template.operationName}`);
  url.searchParams.set('variables', JSON.stringify(buildVariables(template, domain, endpoint, params)));

  if (template.features) {
    url.searchParams.set('features', JSON.stringify(template.features));
  }

  if (template.fieldToggles) {
    url.searchParams.set('fieldToggles', JSON.stringify(template.fieldToggles));
  }

  return url.toString();
}

export function buildVariables(template, domain, endpoint, params) {
  const variables = { ...(template.variables || {}) };

  // Captured cursors belong to the captured subject/query, never a new request.
  delete variables.cursor;
  if (params.cursor !== undefined && params.cursor !== '') variables.cursor = params.cursor;

  if (domain === 'search') {
    if (endpoint === 'trend_locations') {
      return variables;
    }
    variables.rawQuery = params.q || params.query || variables.rawQuery || '';
    if (template.operationName !== 'SearchTimeline') {
      variables.query = params.q || params.query || variables.query;
    } else {
      delete variables.query;
    }
    variables.count = numberParam(params.count, variables.count || 20);
    variables.querySource = params.querySource || 'typed_query';
    variables.product = params.product || 'Top';
  }

  if (domain === 'user' && endpoint === 'info') {
    variables.screen_name = params.username || params.screen_name || variables.screen_name;
  }

  if (domain === 'user' && endpoint === 'by_ids') {
    variables.userIds = listParam(params.user_ids || params.userIds || params.ids || variables.userIds);
  }

  if (domain === 'user' && endpoint === 'by_id_single') {
    variables.userId = params.user_id || params.userId || params.id || variables.userId;
  }

  if (domain === 'user' && [
    'timeline',
    'replies',
    'media',
    'followers',
    'verified_followers',
    'followers_ids',
    'following',
    'following_ids',
    'highlights'
  ].includes(endpoint)) {
    variables.userId = params.user_id || params.userId || variables.userId;
    variables.count = numberParam(params.count, variables.count || 20);
    if (['followers_ids', 'following_ids'].includes(endpoint)) {
      variables.count = numberParam(params.count, variables.count || 20);
    }
  }

  if (domain === 'user' && endpoint === 'media') {
    // X's media grid can reject tiny page sizes. Fetch a normal grid page;
    // the media normalizer applies the caller's maximum to verified posts.
    variables.count = Math.max(40, variables.count);
  }

  if (domain === 'tweet' && endpoint === 'media') {
    variables.userId = params.user_id || params.userId || variables.userId;
    variables.count = numberParam(params.count, variables.count || 20);
  }

  if (domain === 'tweet' && endpoint === 'retweets') {
    variables.tweetId = params.tweet_id || params.id || variables.tweetId;
    variables.count = numberParam(params.count, variables.count || 20);
  }

  if (domain === 'tweet' && endpoint === 'details_by_ids') {
    variables.tweetIds = listParam(params.tweet_ids || params.tweetIds || params.ids || variables.tweetIds);
    variables.tweetId = variables.tweetIds[0] || params.tweet_id || params.id || variables.tweetId;
  }

  if (domain === 'tweet' && endpoint === 'quotes') {
    if (template.operationName === 'SearchTimeline') {
      variables.rawQuery = `quoted_tweet_id:${params.tweet_id || params.id || variables.tweetId || ''}`;
      variables.count = numberParam(params.count, variables.count || 20);
      variables.querySource = params.querySource || variables.querySource || 'tdqt';
      variables.product = params.product || variables.product || 'Top';
      variables.withQuickPromoteEligibilityTweetFields = variables.withQuickPromoteEligibilityTweetFields ?? false;
    } else {
      variables.tweetId = params.tweet_id || params.id || variables.tweetId;
      variables.count = numberParam(params.count, variables.count || 20);
    }
  }

  if (domain === 'tweet' && !['media', 'retweets', 'details_by_ids', 'quotes'].includes(endpoint)) {
    variables.focalTweetId = params.tweet_id || params.id || variables.focalTweetId;
  }

  if (domain === 'community') {
    variables.communityId = params.community_id || params.communityId || variables.communityId;
    if (template.operationName === 'membersSliceTimeline_Query') {
      return { communityId: variables.communityId, cursor: params.cursor ?? null };
    }
    if (template.operationName === 'CommunityMemberRelationshipTypeahead') {
      return { communityId: variables.communityId, prefix: params.membership_prefix };
    }
    variables.query = params.q || params.query || variables.query;
    variables.count = numberParam(params.count, variables.count || 20);
  }

  if (domain === 'list') {
    variables.listId = params.list_id || params.listId || variables.listId;
    variables.query = params.q || params.query || variables.query;
    if (endpoint === 'search' && template.operationName === 'ListSearchTimeline') {
      variables.rawQuery = params.q || params.query || '';
    }
    variables.timelineId = params.timeline_id || params.timelineId || variables.timelineId;
    variables.count = numberParam(params.count, variables.count || 20);
  }

  if (domain === 'timeline') {
    variables.timelineId = params.timeline_id || params.timelineId || variables.timelineId;
    variables.count = numberParam(params.count, variables.count || 20);
  }

  if (domain === 'spaces') {
    variables.id = params.space_id || params.spaceId || params.id || variables.id;
    variables.spaceId = params.space_id || params.spaceId || params.id || variables.spaceId;
  }

  if (domain === 'organization') {
    variables.organizationId = params.organization_id || params.organizationId || variables.organizationId;
    variables.userId = params.user_id || params.userId || variables.userId;
    variables.screenName = params.username || params.screen_name || variables.screenName;
    variables.count = numberParam(params.count, variables.count || 20);
    if (template.operationName === 'UserBusinessProfileTeamTimeline') {
      variables.userId = params.user_id || params.userId || params.organization_id || params.organizationId || variables.userId;
      variables.teamName = params.teamName || params.team_name || variables.teamName || 'NotAssigned';
      variables.includePromotedContent = variables.includePromotedContent ?? false;
      variables.withClientEventToken = variables.withClientEventToken ?? false;
      variables.withVoice = variables.withVoice ?? true;
    }
  }

  if (domain === 'jobs') {
    variables.query = params.q || params.query || variables.query;
    variables.location = params.location || null;
    variables.jobId = params.job_id || params.jobId || params.id || variables.jobId;
    variables.count = numberParam(params.count, variables.count || 20);
    if (template.operationName === 'JobSearchQueryScreenJobsQuery') {
      variables.count = numberParam(params.count, variables.count || 25);
      variables.searchParams = {
        ...Object.fromEntries(Object.entries(variables.searchParams || {}).map(([key,value]) => [key, Array.isArray(value) ? [] : null])),
        keyword: params.q || params.query || '',
        job_location: params.location || null
      };
    }
    if (template.operationName === 'JobScreenQuery') {
      variables.jobId = params.job_id || params.jobId || params.id || variables.jobId;
      variables.loggedIn = variables.loggedIn ?? true;
    }
  }

  return variables;
}

// The request exactly as this account's Chrome sends it, in Chrome's order.
// Client hints come from the account's own user agent, never from a template
// captured on another account, and the transaction ID only from this request:
// replaying a captured one sent the same stale ID on every call.
export function xHeaderList(account, template, domain, endpoint, params, dynamicHeaders = {}) {
  return apiHeaderList(account, {
    referer: params.referer || refererFor(domain, endpoint, params) || template.headers?.referer || 'https://x.com/',
    transactionId: dynamicHeaders['x-client-transaction-id']
  });
}

export function buildXHeaders(account, template, domain, endpoint, params, dynamicHeaders = {}) {
  return headerObject(xHeaderList(account, template, domain, endpoint, params, dynamicHeaders));
}

function refererFor(domain, endpoint, params) {
  if (domain === 'search') {
    const product = params.product || 'Top';
    const tab = product === 'Latest' ? '&f=live' : product === 'People' ? '&f=user' : '';
    return `https://x.com/search?q=${encodeURIComponent(params.q || params.query || '')}&src=typed_query${tab}`;
  }
  if (domain === 'user' && params.username) {
    return `https://x.com/${encodeURIComponent(params.username)}`;
  }
  if (domain === 'tweet' && params.tweet_id) {
    if (endpoint === 'retweets') {
      return `https://x.com/i/web/status/${encodeURIComponent(params.tweet_id)}/retweets`;
    }
    if (endpoint === 'quotes') {
      return `https://x.com/i/web/status/${encodeURIComponent(params.tweet_id)}/quotes`;
    }
    return `https://x.com/i/web/status/${encodeURIComponent(params.tweet_id)}`;
  }
  if (domain === 'community' && params.community_id) {
    return `https://x.com/i/communities/${encodeURIComponent(params.community_id)}`;
  }
  if (domain === 'list' && params.list_id) {
    if (endpoint === 'members') {
      return `https://x.com/i/lists/${encodeURIComponent(params.list_id)}/members`;
    }
    if (endpoint === 'followers') {
      return `https://x.com/i/lists/${encodeURIComponent(params.list_id)}/followers`;
    }
    return `https://x.com/i/lists/${encodeURIComponent(params.list_id)}`;
  }
  if (domain === 'spaces' && params.space_id) {
    return `https://x.com/i/spaces/${encodeURIComponent(params.space_id)}`;
  }
  if (domain === 'spaces' && endpoint === 'live_video_status') {
    return params.referer || 'https://x.com/';
  }
  if (domain === 'jobs') {
    return 'https://x.com/jobs';
  }
  return null;
}

function normalizeXResponse(domain, endpoint, params, data) {
  return normalizeResponse(domain, endpoint, params, 'x_graphql', data);
}

function numberParam(value, fallback) {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

function listParam(value) {
  if (Array.isArray(value)) return value.map(String).filter(Boolean);
  if (typeof value === 'string') {
    return value.split(',').map((item) => item.trim()).filter(Boolean);
  }
  return value || [];
}

async function captureFiles(dirPath) {
  const entries = await readdir(dirPath, { withFileTypes: true });
  return entries
    .filter((entry) => entry.isFile() && /\.(txt|curl|har)$/i.test(entry.name))
    .map((entry) => join(dirPath, entry.name));
}
