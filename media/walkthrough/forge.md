# The forge

Corral works with **GitHub** (github.com and Enterprise), **GitLab** (gitlab.com and self-hosted), **Gitea** and **Forgejo** (Codeberg included). It goes through the API of the forge: no forge CLI is needed.

| Setting in corral.env | Role |
|---|---|
| `CORRAL_HOST` | the host of the forge (default: the one of the origin of the starter folder, otherwise github.com) |
| `CORRAL_ORG` | the organization, the group or the user |
| `CORRAL_FORGE` | github, gitlab, gitea or forgejo, when the host is not enough to tell |
| `CORRAL_API_URL` | the address of the API when it is elsewhere |
| `CORRAL_GIT_PROTOCOL` | https (default) or ssh to clone |

**Sign in** offers to type a token (kept in the secret storage of VS Code), to open the token page of the forge with the right permissions, or, on GitHub, to go through GitHub CLI when it is installed.
