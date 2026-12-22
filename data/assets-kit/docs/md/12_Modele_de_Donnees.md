<!-- corral:section:start id="cover" type="cover" locked="true" order="0" after="" -->
**MODÈLE DE DONNÉES**

**Dictionnaire de données**

Schémas · Tables · Fonctions · Sécurité des données

**Informations du document**

|                        |                                     |
|------------------------|-------------------------------------|
| **Titre du document**  | [=doc.title] |
| **Référence**          | [=doc.ref] |
| **Version**            | [=doc.version] |
| **Date**               | [=doc.date] |
| **Propriétaire**       | [=doc.owner] |
| **Statut de révision** | [=doc.status] |
| **Relecteurs**         | [?Noms]                          |

<!-- corral:section:end id="cover" -->

<!-- corral:section:start id="sec-1" type="section" title="Présentation du document" level="1" order="1" after="cover" -->
# 1. Présentation du document

## 1.1 Objectif

[?Dire en 2 phrases quelle base est décrite et à quoi sert ce dictionnaire.]

## 1.2 Périmètre

[?Schémas et objets couverts ; ce qui est géré hors de l’ORM (RLS, fonctions, vues…).]

## 1.3 Public concerné

[?Ingénieurs qui écrivent des migrations, des politiques RLS ou des requêtes.]
<!-- corral:section:end id="sec-1" -->

<!-- corral:section:start id="sec-2" type="section" title="Conventions du modèle" level="1" order="2" after="sec-1" -->
# 2. Conventions du modèle

- [?Identifiants, dates, nommage.]
- [?Suppression logique, énumérations, index.]
- [?Règles propres aux fonctions SECURITY DEFINER.]

| **Type de donnée** | **Exemples** | **Stockage** |
|---|---|---|
| [?Type] | [?Exemples] | [?Stockage] |
|  |  |  |
<!-- corral:section:end id="sec-2" -->

<!-- corral:section:start id="sec-3" type="section" title="Vue d’ensemble du modèle" level="1" order="3" after="sec-2" -->
# 3. Vue d’ensemble du modèle

*[?Insérer ici le schéma des entités centrales (classes ou entité-relation) et le schéma des domaines, légendés.]*

| **Schéma** | **Contenu** | **Géré par** |
|---|---|---|
| [?schéma] | [?Contenu] | [?ORM / SQL manuel] |
|  |  |  |
<!-- corral:section:end id="sec-3" -->

<!-- corral:section:start id="sec-4" type="section" title="Dictionnaire par schéma" level="1" order="4" after="sec-3" -->
# 4. Dictionnaire par schéma

## 4.1 [?Nom du schéma]

| **Table** | **Colonnes clés** | **Rôle** |
|---|---|---|
| [?table] | [?colonnes, clés, contraintes] | [?Rôle] |
|  |  |  |

[?Règles propres au schéma (vues, triggers, quotas).]
<!-- corral:section:end id="sec-4" -->

<!-- corral:section:start id="sec-5" type="section" title="Fonctions, triggers et tâches planifiées" level="1" order="5" after="sec-4" -->
# 5. Fonctions, triggers et tâches planifiées

| **Objet** | **Type** | **Déclenché par** | **Rôle** |
|---|---|---|---|
| [?schéma.objet()] | [?Fonction / Trigger / Cron] | [?Déclencheur] | [?Rôle] |
|  |  |  |  |

```sql
-- [?Extrait de code significatif]
```
<!-- corral:section:end id="sec-5" -->

<!-- corral:section:start id="sec-6" type="section" title="Sécurité des données" level="1" order="6" after="sec-5" -->
# 6. Sécurité des données

## 6.1 Contrôle d’accès

[?RLS, privilèges par colonne, rôles.]

## 6.2 Données sensibles

| **Donnée** | **Niveau** | **Protection** |
|---|---|---|
| [?Colonne] | [?Général / sensible] | [?Chiffrement, accès] |
|  |  |  |
<!-- corral:section:end id="sec-6" -->

<!-- corral:section:start id="sec-7" type="section" title="Migrations et versions" level="1" order="7" after="sec-6" -->
# 7. Migrations et versions

[?Ordre des migrations, règle « ne jamais modifier une migration appliquée ».]

| **Élément déprécié** | **Remplacé par** | **Source du changement** |
|---|---|---|
| [?Ancien] | [?Nouveau] | [?Source] |
|  |  |  |
<!-- corral:section:end id="sec-7" -->

<!-- corral:section:start id="sec-8" type="section" title="Annexes et références" level="1" order="8" after="sec-7" -->
# 8. Annexes et références

## 8.1 Glossaire

| **Terme** | **Définition** |
|---|---|
| [?Terme] | [?Définition] |
|  |  |

## 8.2 Documents associés

| **Document** | **Référence** | **Lien** |
|---|---|---|
| [?Titre] | [?REF] | [?URL] |
|  |  |  |

## 8.3 Journal des modifications

| **Version** | **Date**       | **Auteur** | **Description des modifications** |
|---|---|---|---|
| [=doc.version] | [=doc.date] | [=doc.owner] | Création du document |
|  |  |  |  |
<!-- corral:section:end id="sec-8" -->
