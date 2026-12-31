# GitHub integration

The application can use an OAuth app or an account-provided access token. Neither is needed for local acceptance. Use fictional repository metadata during UAT. Never enter a real credential into a disposable test installation.

For a separate approved integration, use a restricted test repository and the minimum access needed to read metadata and contents. Set GITHUB_CLIENT_ID and GITHUB_CLIENT_SECRET together and review GITHUB_CALLBACK_URL. The callback path is /api/github/callback. The existing OAuth flow requests repo scope. Review its breadth before enabling it. Keep the encryption key separate from the signing and worker secrets.

Settings provides connection status, repository selection and disconnect. Import reads repository metadata and files to suggest framework and roots. Check suggestions, commands and output directory before creating a project. A tree may be truncated. Public checkouts are anonymous. The API releases a credential for private checkout only after successful account and repository checks. Inconclusive access falls back to anonymous checkout and a warning. Private cloning can fail until access is verified.

The Git client disables interactive prompts, credential helpers, redirects and hooks. It limits checkout to one branch, with no submodules. The application tests use mock GitHub responses and a fake Git transport. Real OAuth authorization, permissions, private clone and rate limiting still require approved validation.
