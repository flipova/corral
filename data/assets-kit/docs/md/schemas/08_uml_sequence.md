# UML — Séquence


```mermaid
sequenceDiagram
    actor A as [Acteur]
    participant I as [Interface]
    participant S as [Service]
    participant D as [Base de données]
    A->>I: 1 : [demanderConnexion()]
    activate I
    I->>S: 2 : [verifier()]
    activate S
    S-->>I: 3 : [résultat]
    deactivate S
    I-->>A: 4 : [réponse]
    deactivate I
    alt [condition]
        A->>D: 5 : [message si condition vraie]
    else [sinon]
        D-->>A: 6 : [message si condition fausse]
    end
```

| N° | Émetteur | Récepteur | Message | Type |
|---|---|---|---|---|
| 1 | `[Acteur]` | `[Interface]` | `[demanderConnexion()]` | synchrone |
| 2 | `[Interface]` | `[Service]` | `[verifier()]` | synchrone |
| 3 | `[Service]` | `[Interface]` | `[résultat]` | retour |
| 4 | `[Interface]` | `[Acteur]` | `[réponse]` | retour |
| 5 | `[Acteur]` | `[Base de données]` | `[message si condition vraie]` | synchrone (bloc `alt` : condition) |
| 6 | `[Base de données]` | `[Acteur]` | `[message si condition fausse]` | retour (bloc `alt` : sinon) |

---

*`[Organisation]` — `[Titre du schéma]` · Modèle de schéma · version `[0.1]`*
