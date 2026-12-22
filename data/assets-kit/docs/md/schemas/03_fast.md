# Diagramme FAST


*Function Analysis System Technique. Lecture de gauche à droite : « Comment ? » — de droite à gauche : « Pourquoi ? ».*

```mermaid
flowchart LR
    FP["FP<br/>[Fonction principale]"]
    FT1["FT1<br/>[Fonction technique]"]
    FT2["FT2<br/>[Fonction technique]"]
    FT3["FT3<br/>[Fonction technique]"]
    S1["Solution 1<br/>[Solution technique retenue]"]
    S2["Solution 2<br/>[Solution technique retenue]"]
    S3["Solution 3<br/>[Solution technique retenue]"]
    FP --> FT1 --> S1
    FP --> FT2 --> S2
    FP --> FT3 --> S3
```

| Fonction de service | Fonctions techniques | Solutions techniques |
|---|---|---|
| FP : `[Fonction principale]` | FT1 : `[Fonction technique]` | Solution 1 : `[Solution technique retenue]` |
| | FT2 : `[Fonction technique]` | Solution 2 : `[Solution technique retenue]` |
| | FT3 : `[Fonction technique]` | Solution 3 : `[Solution technique retenue]` |

Pour décomposer davantage : dupliquer les lignes (FT1.1, FT1.2…).

---

*`[Organisation]` — `[Titre du schéma]` · Modèle de schéma · version `[0.1]`*
