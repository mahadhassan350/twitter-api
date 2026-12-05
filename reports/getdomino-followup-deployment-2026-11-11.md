# Getdomino follow-up deployment — 11 November 2026

Release `getdomino-followup-20261111-1240` was activated in production from the previously running image with only `src/services/normalizer.js` and `src/api/routes/community.js` replaced. Production image: `sha256:600144d3741c1d1774c681bd66b7accc4647bcbdf76ed3878237759474a0063f`.

The complete local suite passed 198 tests before deployment. The candidate image passed readiness and the following redacted staging checks before activation; the same checks passed again against the newly recreated production container:

- Long post `2120097663794483601`: HTTP 200, text length 298, `display_text_range: [0, 298]`.
- Missing community subject: HTTP 404 with `resource_not_found`.
- Known community member control: HTTP 200 with `member: true`.

The production container reported `running` after verification. Existing source backups and the pre-release image tag remain on the server for rollback. No pricing, plan, OpenAPI, account-store, upstream-pool, or other endpoint files were changed.
