# Cambot server

Lets the Claude app read your notes and change your tasks, as a custom connector. It runs the plugin's own task code on its own copy of the vault, and saves each change to GitHub, where Obsidian picks it up.

## Deploy with NSM

1. Make a [fine-grained GitHub token](https://github.com/settings/personal-access-tokens/new) for the vault repo only, with **Contents: Read and write**.
2. In NSM, create a project from this repo on `main`. NSM's GitHub App needs access to the repo.
3. In the project's **Config > Keys**, make an API key with Read, Configure and Deploy.
4. Point the domain's DNS record at the NSM leader.
5. Make a [GitHub OAuth app](https://github.com/settings/applications/new). Homepage: `https://YOUR-DOMAIN`. Callback: `https://YOUR-DOMAIN/auth/callback/github`. Then make a client secret on its page.
6. On your computer, in this repo, run `node server/nsm-deploy.mjs`. It asks for the key, the domain, the vault token, the OAuth app's ID and secret, and which GitHub account to allow. It fills in everything else, deploys, and checks the result. Run it again to change something or redeploy.
7. In Claude, add a custom connector with the address it prints, press Connect and sign in with GitHub.

To do it by hand instead, add the domain with one **API service** at `/`, then set:

| Variable | Value |
| --- | --- |
| `API_PORT` | the domain's **Port** variable |
| `PUBLIC_URL` | the domain's **URL** variable |
| `VOLUME_PATH` | the **Volume** variable |
| `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET` | from the OAuth app in step 5 |
| `ALLOWED_GITHUB_ID` | the `id` at `https://api.github.com/users/YOUR-NAME` |
| `AUTH_SECRET` | 32 or more random characters |
| `VAULT_GITHUB_TOKEN` | the token from step 1 |
| `NODE_ENV` | `production` |
| `VAULT_REPO`, `VAULT_BRANCH`, `TZ` | as in `.env.sample` |

## Signing in

[Better Auth](https://better-auth.com) does all of it. The settings are in `src/auth.ts`.

- GitHub proves who you are. The OAuth app asks for no permissions, so it can't see your repos or email.
- Only the account in `ALLOWED_GITHUB_ID` gets in. It's a number because a GitHub name can be changed, then taken by someone else. It's checked again on every call.
- Only the Claude apps can connect. They're known by a page on claude.ai, and people are only ever sent back to claude.ai.
- Claude's pass lasts an hour and renews itself. After 90 days unused, you sign in again.

## Good to know

- Reading tools: `list_tasks`, `find_notes`, `read_note`. Changing tools: `change_tasks`, `confirm_changes`, `undo_last`. It can't delete a task or rewrite a note.
- Changing 4 or more existing tasks comes back as a plan that needs a yes.
- If another device changed the same lines first, nothing is saved and Claude says so.
- To sign everything out, change `AUTH_SECRET` and redeploy.
- Logs hold tool names and timings, not what was said.

## Work on it

`npm ci`, then `npm test`, `npm run check` and `npm run build` in this folder.
