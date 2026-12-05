# Deployment & Branch Flow

Single reference for humans and coding agents working in this repo.

## Branch model

- `main` — production. Never commit directly.
- `dev` — integration. Never commit directly.
- `feature/<name>` — every build / change set lives here first.

Flow for every build:

```
feature/<name> → dev → main
```

1. Agent creates `feature/<name>` from `dev`.
2. Agent commits all work on the feature branch.
3. Feature branch is merged into `dev` and pushed.
4. `dev` is merged into `main` and pushed (release).

## Rules for agents making changes

- Always `git status` and `git log --oneline -5` first so you know where you are.
- Never work on `main` or `dev` directly. If the worktree is dirty on
  `main`/`dev`, create the feature branch first — uncommitted changes carry
  over — then commit there.
- One feature branch per build, named after the work:
  `feature/<short-slug>`, e.g. `feature/locations-matrix`.
- Name every file in `git add` explicitly (no bare `git add -A` in a tree
  you did not clean). Include the deployment file only when it changed.
- Commit message format: `<scope>: <what changed>`.
- Push the feature branch with `-u` on first push so it tracks
  `origin/feature/<name>`.
- Merge order matters: feature → dev → main. Push after each merge.
- Never force-push, rebase, amend, or `reset --hard` shared branches
  (`dev`, `main`) without an explicit human ask.
- Verify with `git status` and `git log --oneline --graph -8` at the end.

## Standard sequence (run from repo root)

```powershell
# 0. Orient
git status
git branch --show-current
git log --oneline -5

# 1. Feature branch from dev (dirty files carry over)
git checkout dev
git pull origin dev
git checkout -b feature/<name>

# 2. Commit the build (list files explicitly)
git add <path-1> <path-2> <dir-3> ...
git commit -m "<scope>: <what changed>"
git push -u origin feature/<name>

# 3. Integrate into dev
git checkout dev
git merge --no-ff feature/<name> -m "Merge feature/<name> into dev"
git push origin dev

# 4. Release to main
git checkout main
git merge --no-ff dev -m "Merge dev into main: <release note>"
git push origin main

# 5. Confirm sync
git status
git log --oneline --graph -8
```

## Current branches

| Branch | Purpose |
|---|---|
| `main` | Production releases |
| `dev` | Integration of feature builds |
| `feature/*` | One branch per build (app-shell, explore-workspace, timeline-hierarchy, locations-matrix, …) |

## Deploy notes

- This repo has no CI deploy gate configured yet; pushing `main` is the
  release step until one is added.
- If a deploy pipeline is added later, document its trigger here
  (branch, tag, or manual) and keep the feature → dev → main order.
