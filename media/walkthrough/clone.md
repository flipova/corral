# Clone the fleet

The **Repositories** screen shows each line of repos.txt: cloned or not, branch, changes, how far behind and ahead.

- **Clone what is missing** clones every enabled repository that is not there.
- **Fetch / Pull everywhere** updates the fleet (fast-forward only, never an implicit merge).
- Add, remove, enable, disable, reorder: repos.txt is written again cleanly, comments kept.
- **Create on the forge** creates the remote repository (GitHub, GitLab, Gitea, Forgejo), then adds it to repos.txt.
- **From the forge** lists the repositories of the namespace that repos.txt lacks.
