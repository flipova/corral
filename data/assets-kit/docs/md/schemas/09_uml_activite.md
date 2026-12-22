# UML — Activité


```mermaid
flowchart TB
    start(("●"))
    A(["[Action A]"])
    fork["━━ fork ━━"]
    B(["[Action B]"])
    C(["[Action C]"])
    join["━━ join ━━"]
    cond{"[condition ?]"}
    D(["[Action D]"])
    E(["[Action E]"])
    stop((("◉")))
    start --> A --> fork
    fork --> B --> join
    fork --> C --> join
    join --> cond
    cond -->|"[oui]"| D
    cond -->|"[non]"| E --> D
    D --> stop
```

| Élément | Rôle |
|---|---|
| ● | Début |
| ◉ | Fin |
| fork / join | Parallélisme (B et C en parallèle) |
| Losange | Décision : oui → Action D ; non → Action E puis Action D |

---

*`[Organisation]` — `[Titre du schéma]` · Modèle de schéma · version `[0.1]`*
