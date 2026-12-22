# Planning de projet (Gantt)


*Diagramme de Gantt simplifié. Les dates ci-dessous sont des placeholders (année `2026` à remplacer par `[année]`) calqués sur les positions du modèle : T1 = jan–mar, T2 = avr–juin, T3 = juil–sept, T4 = oct–déc.*

```mermaid
gantt
    title Planning de projet — [Titre du schéma]
    dateFormat YYYY-MM-DD
    axisFormat %b
    section Phases
    "[Cadrage]"                :cadrage, 2026-01-01, 2026-03-15
    "[Conception]"             :conception, 2026-02-24, 2026-06-13
    "[Développement]"          :dev, 2026-05-16, 2026-09-22
    "[Tests et recette]"       :tests, 2026-09-03, 2026-11-15
    "[Déploiement]"            :deploiement, 2026-10-29, 2026-12-12
    "[Conduite du changement]" :changement, 2026-07-01, 2026-12-12
```

| Phase / tâche | T1 | T2 | T3 | T4 | Début (placeholder) | Fin (placeholder) |
|---|---|---|---|---|---|---|
| `[Cadrage]` | ██░ | | | | 2026-01-01 | 2026-03-15 |
| `[Conception]` | ░██ | ██░ | | | 2026-02-24 | 2026-06-13 |
| `[Développement]` | | ░██ | ██░ | | 2026-05-16 | 2026-09-22 |
| `[Tests et recette]` | | | ░██ | ██░ | 2026-09-03 | 2026-11-15 |
| `[Déploiement]` | | | | ░██ | 2026-10-29 | 2026-12-12 |
| `[Conduite du changement]` | | | ███ | ███ | 2026-07-01 | 2026-12-12 |

Chaque barre se termine par un jalon (losange) dans le modèle SVG. Un repère « Aujourd'hui » (ligne verticale) se place à la date courante.

---

*`[Organisation]` — `[Titre du schéma]` · Modèle de schéma · version `[0.1]`*
