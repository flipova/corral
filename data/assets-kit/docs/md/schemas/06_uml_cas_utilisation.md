# UML — Cas d'utilisation


*Mermaid n'a pas de diagramme de cas d'utilisation natif : représentation en flowchart (acteurs = stades, cas = ellipses, système = cadre).*

```mermaid
flowchart LR
    Utilisateur(["Acteur<br/>[Utilisateur]"])
    Admin(["Acteur<br/>[Administrateur]"])
    Ext(["Acteur<br/>[Système externe]"])
    subgraph SYS["[Nom du système]"]
        UC1(["[Cas d'utilisation 1]"])
        UC2(["[Cas d'utilisation 2]"])
        UC3(["[Cas d'utilisation 3]"])
        UC4(["[Cas d'utilisation 4]"])
        UC5(["[Cas d'utilisation 5]"])
    end
    Utilisateur --- UC1
    Utilisateur --- UC2
    Admin --- UC3
    Admin --- UC2
    Ext --- UC4
    UC3 -.->|"«include»"| UC4
    UC5 -.->|"«extend»"| UC2
```

| Acteur | Cas d'utilisation associés |
|---|---|
| `[Utilisateur]` | `[Cas d'utilisation 1]`, `[Cas d'utilisation 2]` |
| `[Administrateur]` | `[Cas d'utilisation 3]`, `[Cas d'utilisation 2]` |
| `[Système externe]` | `[Cas d'utilisation 4]` |

| Relation | Source | Cible |
|---|---|---|
| «include» | `[Cas d'utilisation 3]` | `[Cas d'utilisation 4]` |
| «extend» | `[Cas d'utilisation 5]` | `[Cas d'utilisation 2]` |

---

*`[Organisation]` — `[Titre du schéma]` · Modèle de schéma · version `[0.1]`*
