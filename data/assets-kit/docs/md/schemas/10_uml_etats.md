# UML — États-transitions


Syntaxe d'une transition : `événement [garde] / action`

```mermaid
stateDiagram-v2
    [*] --> Etat1
    Etat1: [État 1]
    Etat1: entry / [action]
    Etat1: do / [activité]
    Etat2: [État 2]
    Etat3: [État 3]
    Etat4: [État 4]
    Etat1 --> Etat2 : évt1 [garde] / action
    Etat2 --> Etat3 : évt2
    Etat3 --> Etat4 : évt3
    Etat4 --> Etat1 : évt4
    Etat4 --> [*] : [annulation]
```

| De | Vers | Transition |
|---|---|---|
| ● (initial) | `[État 1]` | — |
| `[État 1]` | `[État 2]` | `évt1 [garde] / action` |
| `[État 2]` | `[État 3]` | `évt2` |
| `[État 3]` | `[État 4]` | `évt3` |
| `[État 4]` | `[État 1]` | `évt4` |
| `[État 4]` | ◉ (final) | `[annulation]` |

Activités internes de `[État 1]` : `entry / [action]`, `do / [activité]`.

---

*`[Organisation]` — `[Titre du schéma]` · Modèle de schéma · version `[0.1]`*
