# Waslny static landing pages

The site is plain HTML and CSS: `index.html`, `privacy.html`, `delete-account.html` and `styles.css`. No external scripts or assets are used.

## Deploy to Firebase Hosting

Hosting is configured in the repository root `firebase.json` with `public` set to `apps/landing`. The existing `database` rules configuration is left untouched. A `.firebaserc` is expected to set `waslny-c6ffb` as the default project; create it locally if it is missing (see the final report for the suggested content).

From the repository root:

```text
npm install -g firebase-tools
firebase login
firebase deploy --only hosting --project waslny-c6ffb
```

Expected public URLs after deployment:

- https://waslny-c6ffb.web.app/
- https://waslny-c6ffb.web.app/privacy.html
- https://waslny-c6ffb.web.app/delete-account.html

These commands are documentation only; nothing was initialized or deployed from this workspace.
