# UML — Classes


```mermaid
classDiagram
    class Utilisateur {
        -int id
        -String nom
        +seConnecter() bool
    }
    class Client {
        -String adresse
        -String email
        +passerCommande()
    }
    class Administrateur {
        -int niveau
        +gererComptes()
    }
    class Commande {
        -int numero
        -Date date
        -String statut
        +valider()
        +annuler()
    }
    class LigneCommande {
        -int quantite
        -float prixUnitaire
        +calculerTotal()
    }
    Utilisateur <|-- Client
    Utilisateur <|-- Administrateur
    Client "1" --> "0..*" Commande : passe
    Commande "1" *-- "1..*" LigneCommande
```

| Classe | Attributs | Méthodes |
|---|---|---|
| Utilisateur | `-id : int`, `-nom : String` | `+seConnecter() : bool` |
| Client (hérite de Utilisateur) | `-adresse : String`, `-email : String` | `+passerCommande()` |
| Administrateur (hérite de Utilisateur) | `-niveau : int` | `+gererComptes()` |
| Commande | `-numero : int`, `-date : Date`, `-statut : String` | `+valider()`, `+annuler()` |
| LigneCommande | `-quantite : int`, `-prixUnitaire : float` | `+calculerTotal()` |

Notation : généralisation = triangle creux · association = trait simple · composition = losange plein · visibilité : `+` public, `-` privé, `#` protégé.

---

*`[Organisation]` — `[Titre du schéma]` · Modèle de schéma · version `[0.1]`*
