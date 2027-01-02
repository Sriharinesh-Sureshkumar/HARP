# Putting HARP online

HARP has two parts, on two hosts:

| Part | Host | Settings file |
|---|---|---|
| Planning server (`api`, `harp`) | [Render](https://render.com), free | `render.yaml` |
| Website (`web`) | [Vercel](https://vercel.com), free | `web/vercel.json` |

Each needs the other's address, so the order is: server, website, then the server again. Neither needs a password or a
key in the code. Never put one in these files.

## 1. The planning server, on Render

1. Sign up on Render with GitHub, and give it access to this repository only.
2. **New > Blueprint**, then **Connect** next to the repository.
3. Give it a name, and choose the branch: `build` for the trial, `main` after the launch.
4. If it asks for `HARP_WEBSITES`, type `http://localhost:5173` for now.
5. Check that the plan is **Free**, then **Deploy Blueprint**.
6. When it is live, copy its address, such as `https://harp-api.onrender.com`. Render adds letters if the name is taken.
7. Open that address with `/api/health` after it. It should say `"ready":true`.

## 2. The website, on Vercel

1. Sign up on Vercel with GitHub, and import the repository.
2. Vercel starts with `main`. Until the launch `main` has no `web` folder, so for the trial the first deployment fails or
   shows nothing useful. That is expected. The next steps fix it.
3. **Settings > Build and Deployment > Root Directory**: type `web`. Keep **Include files outside the root directory in the
   Build Step** on, because the website also reads `harp/data` and `examples`.
4. **Settings > Environments > Production > Branch Tracking**: `build` for the trial, `main` after the launch.
5. **Environment variables**: add `VITE_API_URL` with the Render address, for Production. Without it the build stops and says so.
6. Start a deployment by pushing to that branch. If there is nothing to push, an empty commit does it:

   ```powershell
   git commit --allow-empty -m "chore: start a deployment"
   git push origin build
   ```
7. Copy the project's main address, such as `https://harp.vercel.app`. The longer addresses of single deployments ask
   visitors to log in to Vercel, and the server does not let them in.

`VITE_API_URL` is built into the website, so after changing it, deploy again.

## 3. Let the website use the server

On Render, open the service, then **Environment**. Set `HARP_WEBSITES` to the website's main address and save. For more than one,
put commas between them.

## 4. Check it

```powershell
.venv\Scripts\python tools\speed_test.py https://YOUR-SERVER.onrender.com --website https://YOUR-SITE.vercel.app
```

It times the usual questions and says whether the server lets the website in. Add `--long` for the two long searches.
To time waking up, wait 20 minutes first. Then open the website: plan a route, play a shift, open the example map, try 3D.
Memory is on the service's **Metrics** page on Render.

## Good to know

- The free server sleeps after 15 minutes without visitors and takes about a minute to wake. The website keeps trying.
- It has a tenth of a processor and 512 MB of memory. Its disk is emptied each time it sleeps.
- It plays one shift or search at a time. Others wait in line, up to 200 seconds, then are asked to try again.
- Online, a changed setup plays 10 random shifts, not 30 (`online_shifts` in `harp/data/variation.json`).
- Render's free plan sends 5 GB a month. The map is 130 KB and a shift about 120 KB.
- Render deploys a push only after the tests on GitHub have passed, and only if the server's files changed. Vercel deploys every push.

## The saved answers

The website keeps the answers for its usual setup in `web/src/usual`, so they show without waiting for the server. After a change
to the simulator, the map or a price, `tests/test_usual.py` fails. Make them again (about 2 minutes) and push them:

```powershell
.venv\Scripts\python tools\save_usual.py
```

## Going back

- **Render:** service > **Deploys** > **Rollback** next to an older one. This switches automatic deploys off. Switch them on again
  in **Settings** when it is fixed.
- **Vercel:** project > **Deployments**, open an older one and make it the production one again.

After the launch, change the branch on both from `build` to `main`:

- **Vercel:** change **Branch Tracking** before pushing `main`, so that push is deployed.
- **Render:** after pushing `main`, change the branch on the Blueprint's page, because `render.yaml` names none. Then check that
  the service's **Settings** show `main` too.
