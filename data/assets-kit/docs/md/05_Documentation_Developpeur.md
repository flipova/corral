<!-- corral:section:start id="cover" type="cover" locked="true" order="0" after="" -->
**DOCUMENTATION DÉVELOPPEUR**

**Guide développeur**

API REST · SDK · Plateforme de données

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

[?Décrire en 2 à 3 phrases ce que ce guide permet de faire (API, SDK, base de données…).]

## 1.2 Périmètre

[?Objets et points d’entrée couverts ; renvoi vers les autres guides développeur.]

## 1.3 Public concerné

[?Ingénieurs qui écrivent des migrations, des controllers, des Edge Functions ou des clients.]
<!-- corral:section:end id="sec-1" -->

<!-- corral:section:start id="sec-2" type="section" title="Démarrage rapide" level="1" order="2" after="sec-1" -->
# 2. Démarrage rapide

## 2.1 Prérequis

- [?Version de runtime / langage]

- [?Compte / clé d’accès]

## 2.2 Installation

[?Commandes d’installation à copier-coller (bloc de code).]

## 2.3 Premier appel

[?Exemple minimal fonctionnel, avec la réponse attendue.]

<!-- corral:section:end id="sec-2" -->

<!-- corral:section:start id="sec-3" type="section" title="Authentification" level="1" order="3" after="sec-2" -->
# 3. Authentification

| **Méthode**             | **Où l’envoyer**          | **Durée de validité** | **Portées** |
|-------------------------|---------------------------|-----------------------|-------------|
| [?OAuth 2.0 / clé API] | [?En-tête Authorization] | [?Durée]             | [?Scopes]  |
|                         |                           |                       |             |

<!-- corral:section:end id="sec-3" -->

<!-- corral:section:start id="sec-4" type="section" title="Référence des points de terminaison" level="1" order="4" after="sec-3" -->
# 4. Référence des points de terminaison

| **Méthode** | **Chemin**        | **Description** | **Auth.**     |
|-------------|-------------------|-----------------|---------------|
| GET         | /v1/[?ressource] | [?Description] | [?Oui / Non] |
| POST        |                   |                 |               |
| PUT         |                   |                 |               |
| DELETE      |                   |                 |               |

## 4.1 Détail d’un point de terminaison

|                    |                                     |
|--------------------|-------------------------------------|
| **Requête**        | [?Paramètres, corps, exemple]    |
| **Réponse**        | [?Schéma, exemple]               |
| **Codes d’erreur** | [?400, 401, 403, 404, 429, 500…] |

<!-- corral:section:end id="sec-4" -->

<!-- corral:section:start id="sec-5" type="section" title="Limites et bonnes pratiques" level="1" order="5" after="sec-4" -->
# 5. Limites et bonnes pratiques

| **Limite** | **Valeur**          | **Comportement en cas de dépassement** |
|------------|---------------------|----------------------------------------|
| [?Débit]  | [?ex. 100 req/min] | [?429 + Retry-After]                  |
|            |                     |                                        |

<!-- corral:section:end id="sec-5" -->

<!-- corral:section:start id="sec-6" type="section" title="Guide d’intégration" level="1" order="6" after="sec-5" -->
# 6. Guide d’intégration

1.  [?Étape d’intégration 1]

2.  [?Étape d’intégration 2]

3.  [?Étape d’intégration 3]

<!-- corral:section:end id="sec-6" -->

<!-- corral:section:start id="sec-7" type="section" title="Gestion des versions et dépréciations" level="1" order="7" after="sec-6" -->
# 7. Gestion des versions et dépréciations

[?Politique de versionnement, calendrier de fin de support.]

<!-- corral:section:end id="sec-7" -->

<!-- corral:section:start id="sec-8" type="section" title="Annexes et références" level="1" order="8" after="sec-7" -->
# 8. Annexes et références

## 8.1 Glossaire

| **Terme** | **Définition** |
|-----------|----------------|
| [?Terme] | [?Définition] |
|           |                |

## 8.2 Documents associés

| **Document** | **Référence** | **Lien** |
|--------------|---------------|----------|
| [?Titre]    | [?REF]       | [?URL]  |
|              |               |          |

## 8.3 Journal des modifications

| **Version** | **Date**       | **Auteur** | **Description des modifications** |
|-------------|----------------|------------|-----------------------------------|
| [=doc.version] | [=doc.date] | [=doc.owner] | Création du document              |
|             |                |            |                                   |
|             |                |            |                                   |

<!-- corral:section:end id="sec-8" -->
