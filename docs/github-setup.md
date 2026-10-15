# GitHub setup

GitHub integration is **optional**. With it enabled you can browse repositories and deploy
private repositories. Without it you can still deploy any **public** repository by pasting its
URL into the project form.

## What GitHub integration enables

- Browse your repositories from **Project → Import from GitHub**.
- Validate that a repository exists and that the connected account can access it.
- Supply a token to the worker so it can clone **private** repositories.

Scopes requested: `read:user`, `user:email`, `repo`.

---

## Create a GitHub OAuth App

1. Go to **GitHub → Settings → Developer settings → OAuth Apps → New OAuth App**
   (<https://github.com/settings/developers>).
2. Fill in:
   - **Application name**: `VISABEL (local)` (anything you like).
   - **Homepage URL**: `http://localhost:5173`
   - **Authorization callback URL**: `http://localhost:5000/api/github/callback`
3. Click **Register application**.
4. Copy the **Client ID**.
5. Click **Generate a new client secret** and copy the value.

> The callback URL must match `GITHUB_CALLBACK_URL` exactly, including port and path. If you
> change the API port, update both the OAuth App and your `.env`.

---

## Configure VISABEL

Add the credentials to `.env` (repository root):

```ini
GITHUB_CLIENT_ID=Iv1.xxxxxxxxxxxxxxxx
GITHUB_CLIENT_SECRET=xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx
GITHUB_CALLBACK_URL=http://localhost:5000/api/github/callback
```

Restart the API server. The integration is considered **configured** once both the client ID
and secret are present (`githubService.isConfigured()`).

---

## Connect your account

1. Sign in to VISABEL and open **Settings → GitHub**.
2. Click **Connect GitHub**. You are redirected to GitHub to authorise the app.
3. After authorising, GitHub redirects back to `/api/github/callback`, which exchanges the code
   for an access token, stores it **encrypted**, and returns you to
   `Settings?github=connected`.
4. The section now shows your `@login`, avatar and connection time.

If something goes wrong you are returned to Settings with an explanatory message
(`?github=error&message=…` or `?github=expired`).

### How the token is stored

The access token is encrypted with AES-256-GCM (`envCipher.encrypt`) using a key derived from
`ENCRYPTION_KEY`, and stored as `user.github.tokenCipher`. It is:

- never returned to the browser,
- never logged,
- decrypted only when calling GitHub, or when building a worker payload so the worker can clone
  a private repository.

### Disconnecting

**Settings → GitHub → Disconnect** clears the stored token. Deployments that need private
repository access will fail until you reconnect.

---

## Not configured / without GitHub

If `GITHUB_CLIENT_ID` and `GITHUB_CLIENT_SECRET` are empty:

- **Settings → GitHub** shows step-by-step setup instructions instead of a Connect button.
- The **Import from GitHub** button is hidden in the project form.
- `POST /api/github/validate` returns `{ "ok": false, "checked": false, "message": "…" }`.
- You can still create projects with a public `https://github.com/owner/repo` URL.

---

## Troubleshooting GitHub

| Symptom | Cause / fix |
| --- | --- |
| `redirect_uri_mismatch` from GitHub | The OAuth App callback URL differs from `GITHUB_CALLBACK_URL`. Make them identical. |
| `GitHub OAuth state mismatch` | The state cookie expired or was blocked. Try connecting again in the same browser. |
| `GitHub integration is not configured` | Empty client ID/secret, or the server was not restarted after editing `.env`. |
| `GitHub access token is no longer valid` | The token was revoked or expired. Disconnect and reconnect. |
| `Stored GitHub credentials could not be decrypted` | `ENCRYPTION_KEY` changed after connecting. Reconnect GitHub. |
| Private repo clone fails in the worker | The connected account lacks access, or no account is connected (worker has no token). |
