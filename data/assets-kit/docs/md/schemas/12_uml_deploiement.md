# UML — Déploiement


```mermaid
flowchart TB
    subgraph C["«device» [Poste client]"]
        nav["[navigateur]"]
    end
    subgraph LB["«device» [Équilibreur]"]
        rp["[reverse-proxy]"]
    end
    subgraph APP["«device» [Serveur applicatif]"]
        war["[application.war]"]
        cfg["[config.yaml]"]
    end
    subgraph OBJ["«device» [Stockage objet]"]
        files["[fichiers]"]
    end
    subgraph DBS["«device» [Serveur de base de données]"]
        sql["[schema.sql]"]
    end
    C -->|"«HTTPS»"| LB
    LB -->|"«HTTP»"| APP
    APP -->|"«JDBC»"| DBS
    APP -->|"«S3»"| OBJ
```

| Nœud («device») | Artefacts | Liaison sortante |
|---|---|---|
| `[Poste client]` | `[navigateur]` | «HTTPS» → `[Équilibreur]` |
| `[Équilibreur]` | `[reverse-proxy]` | «HTTP» → `[Serveur applicatif]` |
| `[Serveur applicatif]` | `[application.war]`, `[config.yaml]` | «JDBC» → `[Serveur de base de données]` ; «S3» → `[Stockage objet]` |
| `[Stockage objet]` | `[fichiers]` | — |
| `[Serveur de base de données]` | `[schema.sql]` | — |

---

*`[Organisation]` — `[Titre du schéma]` · Modèle de schéma · version `[0.1]`*
