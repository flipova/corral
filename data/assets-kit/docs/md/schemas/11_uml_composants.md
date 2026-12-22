# UML — Composants


Les flèches pointillées indiquent une dépendance : le composant source utilise le composant cible.

```mermaid
flowchart TB
    W["«component»<br/>[Interface web]"]
    G["«component»<br/>[Passerelle API]"]
    X["«component»<br/>[Système externe]"]
    SA["«component»<br/>[Service A]"]
    SB["«component»<br/>[Service B]"]
    DB[("«component»<br/>[Base de données]")]
    W -.->|"«HTTPS»"| G
    G -.->|"«REST»"| X
    G -.-> SA
    G -.-> SB
    SA -.-> DB
    SB -.-> DB
```

| Source | Cible | Protocole / lien |
|---|---|---|
| `[Interface web]` | `[Passerelle API]` | «HTTPS» |
| `[Passerelle API]` | `[Système externe]` | «REST» |
| `[Passerelle API]` | `[Service A]` | dépendance |
| `[Passerelle API]` | `[Service B]` | dépendance |
| `[Service A]` | `[Base de données]` | dépendance |
| `[Service B]` | `[Base de données]` | dépendance |

---

*`[Organisation]` — `[Titre du schéma]` · Modèle de schéma · version `[0.1]`*
