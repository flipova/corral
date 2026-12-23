[![Translate](https://img.shields.io/badge/translate-this_page-555?style=flat-square&logo=googletranslate&logoColor=white)](https://translate.google.com/translate?sl=auto&u=https%3A%2F%2Fgithub.com%2Fflipova%2Fcorral%2Fblob%2Fmain%2Fdocs%2Fscripts.md)

# Scripts

A script is a sequence of `corral` commands, saved for this workspace and replayed with one click or one command. The commands run in order; an error stops the sequence.

## The Scripts screen

- **New script**: a name and one command per line (the `corral` prefix is optional).
- **Run** opens the terminal and shows the output of each step.
- The **library** offers starting points: morning sync (`fetch ; pull ; status`), fleet audit (`doctor`), new machine (`bootstrap ; doctor`). **Use** copies them into the editor to adapt them.

## As commands

```
corral script save morning -- fetch ; pull ; status
corral script list
corral script run morning
corral script rm morning
```

Scripts are stored in the state of the VS Code workspace, not in a file of the repository. A script can only hold `corral` commands: no arbitrary shell (for a git command on every clone, use `corral exec -- …`). Steps that ask for a confirmation or a hidden value ask for it in a script too.
