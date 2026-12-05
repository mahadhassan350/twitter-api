/* Generated from openapi.rapidapi.json — do not edit by hand. */
window.SP_ENDPOINTS = [
 {
  "tag": "User Endpoint",
  "label": "User",
  "endpoints": [
   {
    "m": "GET",
    "p": "/user/info",
    "s": "Get user info",
    "d": "Returns a normalized public profile for the supplied X username, including identity, bio, verification state, and public metrics.",
    "params": [
     {
      "n": "username",
      "r": true,
      "ex": "elonmusk"
     }
    ]
   },
   {
    "m": "GET",
    "p": "/user/by-username",
    "s": "Get user info by username",
    "d": "Looks up a normalized public X profile by username. This is an alias of the profile lookup route for integrations that use this naming.",
    "params": [
     {
      "n": "username",
      "r": true,
      "ex": "elonmusk"
     }
    ]
   },
   {
    "m": "GET",
    "p": "/user/about",
    "s": "Get user info about a username",
    "d": "Returns the public profile details and account metadata for an X username.",
    "params": [
     {
      "n": "username",
      "r": true,
      "ex": "elonmusk"
     }
    ]
   },
   {
    "m": "GET",
    "p": "/user/timeline",
    "s": "Get a user's timeline",
    "d": "Returns recent public timeline posts published by the supplied X user ID.",
    "params": [
     {
      "n": "user_id",
      "r": true,
      "ex": "44196397"
     }
    ]
   },
   {
    "m": "GET",
    "p": "/user/tweets",
    "s": "Get a user's tweets",
    "d": "Returns recent public posts authored by the supplied X user ID, in normalized chronological timeline form.",
    "params": [
     {
      "n": "user_id",
      "r": true,
      "ex": "44196397"
     }
    ]
   },
   {
    "m": "GET",
    "p": "/user/followers",
    "s": "Get user followers",
    "d": "Returns public profile records for accounts following the supplied X user ID.",
    "params": [
     {
      "n": "user_id",
      "r": true,
      "ex": "44196397"
     }
    ]
   },
   {
    "m": "GET",
    "p": "/user/verified-followers",
    "s": "Get verified followers",
    "d": "Returns public follower profiles that are verified for the supplied X user ID.",
    "params": [
     {
      "n": "user_id",
      "r": true,
      "ex": "44196397"
     }
    ]
   },
   {
    "m": "GET",
    "p": "/user/followers-ids",
    "s": "Get follower IDs",
    "d": "Returns follower account IDs for the supplied X user ID. Use count to limit the page size.",
    "params": [
     {
      "n": "user_id",
      "r": true,
      "ex": "44196397"
     },
     {
      "n": "count",
      "r": false,
      "ex": "20"
     }
    ]
   },
   {
    "m": "GET",
    "p": "/user/following",
    "s": "Get following list",
    "d": "Returns public profile records for accounts followed by the supplied X user ID.",
    "params": [
     {
      "n": "user_id",
      "r": true,
      "ex": "44196397"
     }
    ]
   },
   {
    "m": "GET",
    "p": "/user/followings",
    "s": "Get followings list",
    "d": "Returns public profile records for accounts followed by the supplied X user ID. This route is retained for compatibility.",
    "params": [
     {
      "n": "user_id",
      "r": true,
      "ex": "44196397"
     }
    ]
   },
   {
    "m": "GET",
    "p": "/user/following-ids",
    "s": "Get following IDs",
    "d": "Returns account IDs followed by the supplied X user ID. Use count to limit the page size.",
    "params": [
     {
      "n": "user_id",
      "r": true,
      "ex": "44196397"
     },
     {
      "n": "count",
      "r": false,
      "ex": "20"
     }
    ]
   },
   {
    "m": "GET",
    "p": "/user/replies",
    "s": "Get user replies",
    "d": "Returns recent public posts and replies from the supplied X user ID.",
    "params": [
     {
      "n": "user_id",
      "r": true,
      "ex": "44196397"
     }
    ]
   },
   {
    "m": "GET",
    "p": "/user/replies-v2",
    "s": "Get user replies v2",
    "d": "Returns recent public posts and replies from the supplied X user ID using the v2 upstream operation.",
    "params": [
     {
      "n": "user_id",
      "r": true,
      "ex": "44196397"
     }
    ]
   },
   {
    "m": "GET",
    "p": "/user/media",
    "s": "Get user media",
    "d": "Returns recent public posts containing media from the supplied X user ID.",
    "params": [
     {
      "n": "user_id",
      "r": true,
      "ex": "44196397"
     },
     {
      "n": "count",
      "r": false,
      "ex": "40"
     }
    ]
   },
   {
    "m": "GET",
    "p": "/user/highlights",
    "s": "Get user highlights",
    "d": "Returns public highlighted posts curated on the supplied X user profile when the feature is available.",
    "params": [
     {
      "n": "user_id",
      "r": true,
      "ex": "44196397"
     }
    ]
   }
  ]
 },
 {
  "tag": "Posts Endpoint",
  "label": "Posts",
  "endpoints": [
   {
    "m": "GET",
    "p": "/tweet/info",
    "s": "Get tweet details",
    "d": "Returns one normalized public post by its X post ID, including author, text, timestamps, metrics, media, and links.",
    "params": [
     {
      "n": "tweet_id",
      "r": true,
      "ex": "2081803897883046220"
     }
    ]
   },
   {
    "m": "GET",
    "p": "/post/details-v2",
    "s": "Get tweet details v2",
    "d": "Returns one normalized public post by ID using the v2 details operation.",
    "params": [
     {
      "n": "tweet_id",
      "r": true,
      "ex": "2081803897883046220"
     }
    ]
   },
   {
    "m": "GET",
    "p": "/posts/details-by-ids",
    "s": "Get tweet details by IDs",
    "d": "Returns normalized details for one or more comma-separated public X post IDs.",
    "params": [
     {
      "n": "tweet_ids",
      "r": true,
      "ex": "2081803897883046220,2081973255296934043"
     }
    ]
   },
   {
    "m": "GET",
    "p": "/posts/details-by-ids-v2",
    "s": "Get tweet details by IDs v2",
    "d": "Returns normalized details for one or more comma-separated public X post IDs using the v2 details operation.",
    "params": [
     {
      "n": "tweet_ids",
      "r": true,
      "ex": "2081803897883046220,2081973255296934043"
     }
    ]
   },
   {
    "m": "GET",
    "p": "/tweet/thread",
    "s": "Get tweet thread",
    "d": "Returns the public conversation thread surrounding a supplied X post ID.",
    "params": [
     {
      "n": "tweet_id",
      "r": true,
      "ex": "2081803897883046220"
     }
    ]
   },
   {
    "m": "GET",
    "p": "/post/comments",
    "s": "Get post comments",
    "d": "Returns public replies to a supplied X post ID.",
    "params": [
     {
      "n": "tweet_id",
      "r": true,
      "ex": "2081803897883046220"
     }
    ]
   },
   {
    "m": "GET",
    "p": "/post/comments-v2",
    "s": "Get post comments v2",
    "d": "Returns public replies to a supplied X post ID using the v2 comments operation.",
    "params": [
     {
      "n": "tweet_id",
      "r": true,
      "ex": "2081803897883046220"
     }
    ]
   },
   {
    "m": "GET",
    "p": "/post/quotes",
    "s": "Get post quotes",
    "d": "Returns public quote posts for a supplied X post ID.",
    "params": [
     {
      "n": "tweet_id",
      "r": true,
      "ex": "2081803897883046220"
     }
    ]
   },
   {
    "m": "GET",
    "p": "/tweet/retweets",
    "s": "Get retweets",
    "d": "Returns public accounts that reposted a supplied X post ID.",
    "params": [
     {
      "n": "tweet_id",
      "r": true,
      "ex": "2049244695218340159"
     }
    ]
   },
   {
    "m": "GET",
    "p": "/post/retweets",
    "s": "Get post retweets",
    "d": "Returns public accounts that reposted a supplied X post ID.",
    "params": [
     {
      "n": "tweet_id",
      "r": true,
      "ex": "2049244695218340159"
     }
    ]
   }
  ]
 },
 {
  "tag": "Search Endpoint",
  "label": "Search",
  "endpoints": [
   {
    "m": "GET",
    "p": "/search",
    "s": "Search",
    "d": "Searches public X posts using X search syntax, such as keywords, usernames, hashtags, or operators.",
    "params": [
     {
      "n": "q",
      "r": true,
      "ex": "from:elonmusk"
     }
    ]
   },
   {
    "m": "GET",
    "p": "/explore/search-twitter",
    "s": "Search Twitter",
    "d": "Searches public X posts with the standard search timeline operation.",
    "params": [
     {
      "n": "q",
      "r": true,
      "ex": "from:elonmusk"
     }
    ]
   },
   {
    "m": "GET",
    "p": "/explore/search-twitter-v2",
    "s": "Search Twitter v2",
    "d": "Searches public X posts with the v2 search timeline operation.",
    "params": [
     {
      "n": "q",
      "r": true,
      "ex": "from:elonmusk"
     }
    ]
   },
   {
    "m": "GET",
    "p": "/explore/search-twitter-v3",
    "s": "Search Twitter v3",
    "d": "Searches public X posts with the v3 search timeline operation.",
    "params": [
     {
      "n": "q",
      "r": true,
      "ex": "elon musk"
     }
    ]
   },
   {
    "m": "GET",
    "p": "/explore/autocomplete",
    "s": "Search autocomplete",
    "d": "Returns public account, topic, and query suggestions matching the supplied text.",
    "params": [
     {
      "n": "q",
      "r": true,
      "ex": "elon musk"
     }
    ]
   }
  ]
 },
 {
  "tag": "Media Endpoint",
  "label": "Media",
  "endpoints": [
   {
    "m": "GET",
    "p": "/tweet/media",
    "s": "Get Tweet Media",
    "d": "Returns media metadata attached to a supplied public X post ID.",
    "params": [
     {
      "n": "tweet_id",
      "r": true,
      "ex": "2045317075783020756"
     }
    ]
   },
   {
    "m": "GET",
    "p": "/posts/media",
    "s": "Get Post Media",
    "d": "Returns media metadata attached to a supplied public X post ID.",
    "params": [
     {
      "n": "tweet_id",
      "r": true,
      "ex": "2045317075783020756"
     }
    ]
   },
   {
    "m": "GET",
    "p": "/media/download",
    "s": "Redirect to an X media CDN download",
    "d": "Returns a redirect to the selected public X media asset for the supplied post ID. Follow the Location header to download it.",
    "params": [
     {
      "n": "tweet_id",
      "r": true,
      "ex": "2045317075783020756"
     }
    ]
   }
  ]
 },
 {
  "tag": "Trends Endpoint",
  "label": "Trends",
  "endpoints": [
   {
    "m": "GET",
    "p": "/trends",
    "s": "Get trends",
    "d": "Returns currently trending public topics from the default X trends location.",
    "params": []
   },
   {
    "m": "GET",
    "p": "/trends/by-location",
    "s": "Get trends by location",
    "d": "Returns currently trending public topics for the supplied Yahoo Where On Earth ID (WOEID).",
    "params": [
     {
      "n": "woeid",
      "r": false,
      "ex": "1"
     }
    ]
   },
   {
    "m": "GET",
    "p": "/trends/locations",
    "s": "Get trend locations",
    "d": "Returns available trend locations and their WOEIDs for use with the location-specific trends endpoint.",
    "params": []
   }
  ]
 },
 {
  "tag": "Community Endpoint",
  "label": "Community",
  "endpoints": [
   {
    "m": "GET",
    "p": "/community/explore",
    "s": "Explore communities",
    "d": "Returns discoverable public X communities.",
    "params": []
   },
   {
    "m": "GET",
    "p": "/community/popular",
    "s": "Popular communities",
    "d": "Returns popular public X communities.",
    "params": []
   },
   {
    "m": "GET",
    "p": "/community/posts",
    "s": "Community posts",
    "d": "Returns public posts published in the supplied X community ID.",
    "params": [
     {
      "n": "community_id",
      "r": true,
      "ex": "2039269294920618048"
     }
    ]
   },
   {
    "m": "GET",
    "p": "/community/timeline",
    "s": "Community timeline",
    "d": "Returns the public timeline for the supplied X community ID.",
    "params": [
     {
      "n": "community_id",
      "r": true,
      "ex": "2039269294920618048"
     }
    ]
   },
   {
    "m": "GET",
    "p": "/community/tweets",
    "s": "Community tweets",
    "d": "Returns public posts in the supplied X community ID.",
    "params": [
     {
      "n": "community_id",
      "r": true,
      "ex": "2039269294920618048"
     }
    ]
   },
   {
    "m": "GET",
    "p": "/community/search",
    "s": "Search communities",
    "d": "Searches discoverable public X communities by name or topic.",
    "params": [
     {
      "n": "q",
      "r": true,
      "ex": "technology"
     }
    ]
   },
   {
    "m": "GET",
    "p": "/community/about",
    "s": "Get Community About",
    "d": "Returns public metadata about the supplied X community ID.",
    "params": [
     {
      "n": "community_id",
      "r": true,
      "ex": "2039269294920618048"
     }
    ]
   },
   {
    "m": "GET",
    "p": "/community/details",
    "s": "Get Community Details",
    "d": "Returns detailed public metadata and membership information for the supplied X community ID.",
    "params": [
     {
      "n": "community_id",
      "r": true,
      "ex": "2039269294920618048"
     }
    ]
   }
  ]
 },
 {
  "tag": "Lists Endpoint",
  "label": "Lists",
  "endpoints": [
   {
    "m": "GET",
    "p": "/list/search",
    "s": "Search lists",
    "d": "Searches public X lists by keyword.",
    "params": [
     {
      "n": "q",
      "r": true,
      "ex": "SpaceX"
     }
    ]
   },
   {
    "m": "GET",
    "p": "/list/details",
    "s": "Get list details",
    "d": "Returns public metadata for the supplied X list ID.",
    "params": [
     {
      "n": "list_id",
      "r": true,
      "ex": "2054218736182219171"
     }
    ]
   },
   {
    "m": "GET",
    "p": "/list/timeline",
    "s": "Get list timeline",
    "d": "Returns public posts from accounts included in the supplied X list ID.",
    "params": [
     {
      "n": "list_id",
      "r": true,
      "ex": "2054218736182219171"
     }
    ]
   },
   {
    "m": "GET",
    "p": "/list/members",
    "s": "Get list members",
    "d": "Returns public profile records for members of the supplied X list ID.",
    "params": [
     {
      "n": "list_id",
      "r": true,
      "ex": "2054218736182219171"
     }
    ]
   },
   {
    "m": "GET",
    "p": "/list/followers",
    "s": "Get list followers",
    "d": "Returns public profile records for subscribers to the supplied X list ID.",
    "params": [
     {
      "n": "list_id",
      "r": true,
      "ex": "2054218736182219171"
     }
    ]
   }
  ]
 },
 {
  "tag": "Explore Endpoint",
  "label": "Explore",
  "endpoints": [
   {
    "m": "GET",
    "p": "/explore/page",
    "s": "Explore page",
    "d": "Returns public content featured on the X Explore page.",
    "params": []
   },
   {
    "m": "GET",
    "p": "/timeline/home",
    "s": "Home timeline",
    "d": "Returns the available public home-style timeline feed.",
    "params": []
   }
  ]
 },
 {
  "tag": "Jobs Endpoint",
  "label": "Jobs",
  "endpoints": [
   {
    "m": "GET",
    "p": "/jobs/locations",
    "s": "Search job locations",
    "d": "Searches supported X Jobs locations by keyword.",
    "params": [
     {
      "n": "q",
      "r": true,
      "ex": "software engineer"
     }
    ]
   },
   {
    "m": "GET",
    "p": "/jobs/search",
    "s": "Search jobs",
    "d": "Searches public X Jobs listings by keyword and optional location.",
    "params": [
     {
      "n": "q",
      "r": true,
      "ex": "engineer"
     },
     {
      "n": "location",
      "r": false,
      "ex": "remote"
     }
    ]
   },
   {
    "m": "GET",
    "p": "/jobs/details",
    "s": "Get job details",
    "d": "Returns public details for one X Jobs listing.",
    "params": [
     {
      "n": "job_id",
      "r": true,
      "ex": "1899522870042382336"
     }
    ]
   }
  ]
 },
 {
  "tag": "Live Endpoint",
  "label": "Live",
  "endpoints": [
   {
    "m": "GET",
    "p": "/live/capabilities",
    "s": "List endpoint data-plane strategies",
    "d": "Lists the live-data strategy and observed availability for each supported endpoint.",
    "params": []
   }
  ]
 }
];
window.SP_ENDPOINT_COUNT = 55;
