# Logigramme


*Organigramme de traitement.*

```mermaid
flowchart TB
    d(["[Début]"])
    in[/"[Saisir les données]"/]
    t["[Traiter la demande]"]
    v{"[Données valides ?]"}
    s["[Enregistrer]"]
    f(["[Fin]"])
    err["[Corriger / signaler l'erreur]"]
    d --> in --> t --> v
    v -->|"[oui]"| s --> f
    v -->|"[non]"| err --> in
```

| Forme | Signification |
|---|---|
| Arrondi | Début / fin |
| Parallélogramme | Entrée / sortie |
| Rectangle | Traitement |
| Losange | Décision |

---

*`[Organisation]` — `[Titre du schéma]` · Modèle de schéma · version `[0.1]`*
