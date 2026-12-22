# Architecture en couches


*Vue logique. Chaque couche ne dépend que de la couche immédiatement inférieure. Ajouter ou retirer des couches selon l'architecture cible.*

```mermaid
flowchart TB
    subgraph L1["Présentation"]
        direction LR
        P1["[Interface web]"]
        P2["[Application mobile]"]
        P3["[API publique]"]
    end
    subgraph L2["Application / Métier"]
        direction LR
        A1["[Service A]"]
        A2["[Service B]"]
        A3["[Orchestration]"]
    end
    subgraph L3["Données"]
        direction LR
        D1["[Base relationnelle]"]
        D2["[Cache]"]
        D3["[Entrepôt de données]"]
    end
    subgraph L4["Infrastructure"]
        direction LR
        I1["[Réseau]"]
        I2["[Calcul / conteneurs]"]
        I3["[Supervision]"]
    end
    L1 <--> L2
    L2 <--> L3
    L3 <--> L4
```

| Couche | Composant 1 | Composant 2 | Composant 3 |
|---|---|---|---|
| Présentation | `[Interface web]` | `[Application mobile]` | `[API publique]` |
| Application / Métier | `[Service A]` | `[Service B]` | `[Orchestration]` |
| Données | `[Base relationnelle]` | `[Cache]` | `[Entrepôt de données]` |
| Infrastructure | `[Réseau]` | `[Calcul / conteneurs]` | `[Supervision]` |

---

*`[Organisation]` — `[Titre du schéma]` · Modèle de schéma · version `[0.1]`*
