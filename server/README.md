# Cambot server

Lets the Claude app read your notes and change your tasks, as a custom connector. It runs the plugin's own task code on its own copy of the vault, and saves each change to GitHub, where Obsidian picks it up.

## Deploy with NSM

1. Make a [fine-grained GitHub token](https://github.com/settings/personal-access-tokens/new) for the vault repo only, with **Contents: Read and write**.
2. In NSM, create a project from this repo on `main`. NSM's GitHub App needs access to the repo.
3. In the project's **Config > Keys**, make an API key with Read, Configure and Deploy.
4. Point the domain's DNS record at the NSM leader.
5. On your computer, in this repo, run `node server/nsm-deploy.mjs`. It asks for the key, the domain, the token and a password, fills in everything else, deploys, and checks the result. Run it again to change something or redeploy.
6. In Claude, add a custom connector with the address it prints, press Connect and type the password.

To do it by hand instead, add the domain with one **API service** at `/`, then set:

| Variable | Value |
| --- | --- |
| `API_PORT` | the domain's **Port** variable |
| `PUBLIC_URL` | the domain's **URL** variable |
| `VOLUME_PATH` | the **Volume** variable |
| `SIGN_IN_PASSWORD` | 16 or more letters and digits |
| `VAULT_GITHUB_TOKEN` | the token from step 1 |
| `NODE_ENV` | `production` |
| `VAULT_REPO`, `VAULT_BRANCH`, `TZ` | as in `.env.sample` |

## Good to know

- Reading tools: `list_tasks`, `find_notes`, `read_note`. Changing tools: `change_tasks`, `confirm_changes`, `undo_last`. It can't delete a task or rewrite a note.
- Changing 4 or more existing tasks comes back as a plan that needs a yes.
- If another device changed the same lines first, nothing is saved and Claude says so.
- To sign everything out, delete `cambot/tokens.json` in the project's volume.
- Logs hold tool names and timings, not what was said.

## Work on it

`npm ci`, then `npm test`, `npm run check` and `npm run build` in this folder.
