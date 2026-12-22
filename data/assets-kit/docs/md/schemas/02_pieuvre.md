# Diagramme pieuvre


*Interactions du produit avec le milieu extérieur.*

```mermaid
flowchart LR
    E1(["[Élément 1]"])
    E2(["[Élément 2]"])
    E3(["[Élément 3]"])
    E4(["[Élément 4]"])
    E5(["[Élément 5]"])
    E6(["[Élément 6]"])
    P(["[Produit]"])
    E1 ---|"FP1"| P
    P ---|"FP1"| E2
    E3 ---|"FC1"| P
    E4 ---|"FC2"| P
    E5 ---|"FC3"| P
    E6 ---|"FC4"| P
```

| Code | Type | Relie | Formulation (verbe à l'infinitif) |
|---|---|---|---|
| FP1 | Fonction principale | `[Élément 1]` ↔ `[Élément 2]` à travers `[Produit]` | `[Permettre à … de …]` |
| FC1 | Fonction contrainte | `[Produit]` ↔ `[Élément 3]` | `[S'adapter à …]` |
| FC2 | Fonction contrainte | `[Produit]` ↔ `[Élément 4]` | `[…]` |
| FC3 | Fonction contrainte | `[Produit]` ↔ `[Élément 5]` | `[…]` |
| FC4 | Fonction contrainte | `[Produit]` ↔ `[Élément 6]` | `[…]` |

- **FP** : fonction principale (relie deux éléments du milieu extérieur à travers le produit).
- **FC** : fonction contrainte (relie le produit à un seul élément du milieu extérieur).

---

*`[Organisation]` — `[Titre du schéma]` · Modèle de schéma · version `[0.1]`*
