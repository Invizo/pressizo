# LinkedIn setup

In the Studio, an Owner enters the client values on the Accounts page with Set up LinkedIn: the page shows the steps and the exact callback address with a copy button, and the values are stored encrypted. The environment variables in this file are an optional override: when both are set on the server, they win and the form says "Set by the server".

Studio posts as a member or as a company page through the LinkedIn Posts API, with the three-legged OAuth 2.0 authorization code flow. Official docs: https://learn.microsoft.com/en-us/linkedin/shared/authentication/authorization-code-flow and https://learn.microsoft.com/en-us/linkedin/marketing/community-management/shares/posts-api. Checked 2026-12-21; products and permissions checked 2026-12-23.

## Two kinds of app

LinkedIn gives personal profiles and company pages different products, and refuses the whole sign-in when the Studio asks for one permission the app does not have. The Owner therefore says in the setup form (or with `LINKEDIN_ACCESS`) which kind of app it is:

| Choice    | Products on the app                                               | Posts to                          | Review by LinkedIn |
| --------- | ----------------------------------------------------------------- | --------------------------------- | ------------------ |
| `profile` | Sign In with LinkedIn using OpenID Connect, and Share on LinkedIn | The member's own profile          | None               |
| `pages`   | Community Management API, on a new app that has no other product  | Company pages and the own profile | Yes                |

"Only request Community Management API Development Tier access with new developer applications that don't have access to other API products" (community-management-overview, question 4). That is why the two cannot be one new app. The Advertising API grants the same page permissions (increasing-access) and may share an app with other products; LinkedIn reviews that request as well. An app that has it works as a `pages` app. To move from `profile` to `pages`, make a second app and save its values in the same form. Accounts that are already connected keep working until their access has to be renewed.

## Create the developer app

1. Sign in at https://www.linkedin.com/developers/apps and choose Create app.
2. LinkedIn requires the app to be associated with a LinkedIn Page for the company. Pick or create that page; the page's admin must verify the association.
3. On the Products tab add the products of one of the two kinds above, not both.
4. On the Auth tab copy the Client ID and Client Secret.

## Redirect URL

On the Auth tab, under OAuth 2.0 settings, add exactly:

`https://studio.example.com/api/accounts/callback/linkedin`

LinkedIn compares the address exactly. For a local run use a separate development app with `http://localhost:3010/api/accounts/callback/linkedin`.

## Scopes

For a `profile` app Studio asks for `openid profile w_member_social`. For a `pages` app it asks for `r_basicprofile w_member_social r_organization_social w_organization_social rw_organization_admin`.

- `openid` and `profile`, or `r_basicprofile`, identify the member (`/v2/userinfo` and `/v2/me`).
- `w_member_social` posts as the member.
- `rw_organization_admin`, `r_organization_social` and `w_organization_social` list and post for company pages the member administers, and read their posts and numbers. LinkedIn has a read-only variant of the first one, but the Community Management API does not grant it. Studio changes nothing on the page itself.

With a `pages` app, a member who is not a page administrator can still connect their profile.

## Environment

| Variable                 | Purpose                                                                                           |
| ------------------------ | ------------------------------------------------------------------------------------------------- |
| `LINKEDIN_CLIENT_ID`     | Client ID (required)                                                                              |
| `LINKEDIN_CLIENT_SECRET` | Client Secret (required)                                                                          |
| `LINKEDIN_ACCESS`        | What the app set here can do: `profile` (default) or `pages`.                                     |
| `LINKEDIN_VERSION`       | `Linkedin-Version` header as `YYYYMM`, default `202611`. LinkedIn retires old versions over time. |
| `LINKEDIN_API_URL`       | API host, default `https://api.linkedin.com`. Change only for the mock.                           |
| `LINKEDIN_AUTH_URL`      | Sign-in host, default `https://www.linkedin.com`. Change only for the mock.                       |

## Review

Sign In with LinkedIn and Share on LinkedIn are self-service products in the developer portal. LinkedIn reviews every request for the Community Management API (community-management-app-review):

- It is open to registered legal organizations for commercial use only.
- The form asks for a business email address, the legal name, registered address, website and privacy policy. A personal email address does not pass, and a super admin of the LinkedIn Page has to verify the app.
- After a refusal the same app cannot ask again; make a new one.
- The first approval (Development tier) limits the number of calls, and integration and testing have to be finished within twelve months. The Standard tier needs a second form and a screen recording.

The pages read give no processing time, so none is stated here. Check the product's status on the app's Products tab.

## Things to know

- First comment: the Studio tries it with the permission it has. The docs name `w_member_social_feed` and `w_organization_social_feed`, so LinkedIn may refuse it. The post stays published, and Compose shows the reason.
- With a `profile` app Studio cannot read the member's posts back: `r_member_social` is closed to new requests. When it is unclear after a crash whether a post went out, the check for it is refused, and Studio does not send the post again by itself.
- Access tokens last 60 days. Most apps get no refresh token, so the member reconnects when the account shows "Reconnect needed". Studio refreshes only when LinkedIn issued a refresh token.
- Post text is "little text": Studio escapes `\ | { } @ [ ] ( ) < > * _ ~` so the post is not cut short.
- LinkedIn has no idempotency key. After a crash Studio looks for the post before sending again.
