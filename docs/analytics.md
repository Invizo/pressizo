# Analytics settings

Home shows blog traffic only when all three Cloudflare Web Analytics settings are present. Without them the blog traffic area says it is not connected, names the settings and shows no figures.

| Variable                            | What it is                                                                    |
| ----------------------------------- | ----------------------------------------------------------------------------- |
| `CLOUDFLARE_API_TOKEN`              | An API token with the Account Analytics read permission.                      |
| `CLOUDFLARE_ACCOUNT_ID`             | The Cloudflare account that owns the Web Analytics site.                      |
| `CLOUDFLARE_WEB_ANALYTICS_SITE_TAG` | The site tag of the Web Analytics site that measures the store site.          |
| `CLOUDFLARE_API_URL`                | Optional. Defaults to `https://api.cloudflare.com`. Tests point it at a stub. |

The Studio sends one GraphQL request (`POST <CLOUDFLARE_API_URL>/client/v4/graphql`, bearer token) per period (7, 30, 90 days) and keeps the answer for one hour. Blog pages are the paths `/<app>/blog/` and `/<app>/blog/<post>/`. Cloudflare may sample busy sites, so the figures are estimates there.

Social metrics need no extra setting: the worker collects them from each connected network (readings at 1 hour, 24 hours and 7 days after publishing, and a daily follower count).
