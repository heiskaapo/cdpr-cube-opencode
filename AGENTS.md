# Workspace Rules

## Automatic Git Commit & Push

- Whenever you create, edit, or delete files in this repository, stage the relevant changes, commit them with a clear, concise commit message, and push to GitHub (`origin` on the current branch) before finishing your response.
- Always check `git status` before staging and never commit secrets, credentials, temporary/cache files, or editor/KiCad lock files (such as `*.lck`, `fp-info-cache`, or `*.kicad_prl`).
- Verify that `git push` succeeds before reporting completion; if the remote has new commits, pull with rebase (`git pull --rebase`) when safe, or report any conflict or push error clearly.

## Workspace Skills Preference

- Always store and update skills as workspace skills under `.agents/skills/` (committed and pushed to GitHub) rather than machine-local global skills, so they stay accessible across the user's PCs.
