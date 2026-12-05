# Social Data API — cURL recipes

Set `RAPIDAPI_KEY`, then run the commands below.

## Profile

```bash
curl --get 'https://twitter-x-api8.p.rapidapi.com/user/by-username' \
  --data-urlencode 'username=elonmusk' \
  --header 'x-rapidapi-host: twitter-x-api8.p.rapidapi.com' \
  --header "x-rapidapi-key: $RAPIDAPI_KEY"
```

## Search

```bash
curl --get 'https://twitter-x-api8.p.rapidapi.com/explore/search-twitter-v2' \
  --data-urlencode 'q=artificial intelligence' \
  --header 'x-rapidapi-host: twitter-x-api8.p.rapidapi.com' \
  --header "x-rapidapi-key: $RAPIDAPI_KEY"
```

## Trends

```bash
curl --get 'https://twitter-x-api8.p.rapidapi.com/trends/by-location' \
  --data-urlencode 'woeid=1' \
  --header 'x-rapidapi-host: twitter-x-api8.p.rapidapi.com' \
  --header "x-rapidapi-key: $RAPIDAPI_KEY"
```
