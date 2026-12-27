# Release notes

Versions follow [Semantic Versioning](https://semver.org). Before 1.0.0 a new minor version may change settings; these
notes say what to do.

## 0.1.3

- **Choosing pages is choosing cards.** After you sign in to a network, each page it found is a card with its picture and
  name; click the ones to connect. The boxes for every site beside every page are gone.
- A page named like one of your sites posts for that site, every other page for the whole company. The card says which, and
  you change it on Accounts at any time.

## 0.1.2

- **"Connect with GitHub" goes to GitHub at once.** You choose your account or an organization there; the Studio no longer
  asks for a name.
- "Apps" on Integrations is now "Your sites and products", says what it is for, and stands before "Your website".
- "Your website" says that a site is needed before a key, and the guide says where the key comes from.

## 0.1.1

- **Connecting GitHub is one button.** "Connect with GitHub" asks whether the repository is on your own account or in an
  organization, and the rest happens on GitHub.
- "Where to store post data" says what each answer means for your website and recommends the database.

## 0.1.0

The first public version.

- **Blog**: a visual and a Markdown editor, drafts, review, scheduled posts and version history. Posts are kept in a GitHub
  repository or in the Studio's own database.
- **Your website**: reads the visible posts with a key of its own.
- **Social posts**: one text, adjusted for X, LinkedIn, Facebook, Instagram and YouTube, with a calendar and a queue.
- **Team**: invites, accounts you approve, roles you can edit, and an activity log.
- **API and MCP server** with the rights of the person who connected them.
- **Writing help and covers with AI**, on each person's own key.
- **Backups** to S3 storage, with an import.
- **Coolify**: `compose.coolify.yaml` runs ready-made images, and Coolify makes the keys.
