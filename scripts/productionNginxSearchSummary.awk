# Aggregate today's public search statuses without printing queries, IPs, or headers.
$7 ~ /^\/(search|explore\/search-twitter|explore\/autocomplete)(\?|$)/ {
  status[$9]++;
  time = $4;
  sub(/^\[/, "", time);
  split(time, parts, ":");
  date = parts[1];
  hour = parts[2];
  if ($9 != 200) by_hour[hour ":" $9]++;
  by_date[date ":" $9]++;
  if ($9 == 503) {
    if (first_503 == "") first_503 = time;
    last_503 = time;
  }
}
END {
  for (code in status) print "status", code, status[code];
  for (bucket in by_date) print "date_status", bucket, by_date[bucket];
  for (bucket in by_hour) print "hour_status", bucket, by_hour[bucket];
  if (first_503 != "") print "first_last_503", first_503, last_503;
}
