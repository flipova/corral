# Diagramme d'Ishikawa (6M)


*Causes et effets.*

```mermaid
flowchart LR
    subgraph MO["Main-d'œuvre"]
        MO1["[Cause]"]
        MO2["[Cause]"]
        MO3["[Cause]"]
    end
    subgraph MA["Machine"]
        MA1["[Cause]"]
        MA2["[Cause]"]
        MA3["[Cause]"]
    end
    subgraph MT["Matière"]
        MT1["[Cause]"]
        MT2["[Cause]"]
        MT3["[Cause]"]
    end
    subgraph ME["Méthode"]
        ME1["[Cause]"]
        ME2["[Cause]"]
        ME3["[Cause]"]
    end
    subgraph MI["Milieu"]
        MI1["[Cause]"]
        MI2["[Cause]"]
        MI3["[Cause]"]
    end
    subgraph MS["Mesure"]
        MS1["[Cause]"]
        MS2["[Cause]"]
        MS3["[Cause]"]
    end
    MO --> EF
    MA --> EF
    MT --> EF
    ME --> EF
    MI --> EF
    MS --> EF
    EF(["Effet<br/>[Problème analysé]"])
```

| Catégorie (M) | Cause 1 | Cause 2 | Cause 3 |
|---|---|---|---|
| Main-d'œuvre | `[Cause]` | `[Cause]` | `[Cause]` |
| Machine | `[Cause]` | `[Cause]` | `[Cause]` |
| Matière | `[Cause]` | `[Cause]` | `[Cause]` |
| Méthode | `[Cause]` | `[Cause]` | `[Cause]` |
| Milieu | `[Cause]` | `[Cause]` | `[Cause]` |
| Mesure | `[Cause]` | `[Cause]` | `[Cause]` |

**Effet (problème analysé)** : `[Problème analysé]`

---

*`[Organisation]` — `[Titre du schéma]` · Modèle de schéma · version `[0.1]`*
