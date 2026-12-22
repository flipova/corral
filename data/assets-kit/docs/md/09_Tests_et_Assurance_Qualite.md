<!-- corral:section:start id="cover" type="cover" locked="true" order="0" after="" -->
**TESTS ET ASSURANCE QUALITÉ**

**Plan de tests**

UAT · Cas de test · Rapport de test AQ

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

[?Décrire en 2 à 3 phrases ce que la campagne de tests valide.]

## 1.2 Périmètre

[?Fonctions, environnements et versions testés ; ce qui est exclu.]

## 1.3 Public concerné

[?Qui exécute, qui valide (recette, AQ), qui lit le rapport.]
<!-- corral:section:end id="sec-1" -->

<!-- corral:section:start id="sec-2" type="section" title="Stratégie de test" level="1" order="2" after="sec-1" -->
# 2. Stratégie de test

## 2.1 Éléments à tester

- [?Fonctionnalité / module 1]

- [?Fonctionnalité / module 2]

## 2.2 Hors périmètre

- [?Élément exclu]

## 2.3 Environnement et données de test

|                     |                                          |
|---------------------|------------------------------------------|
| **Environnement**   | [?URL / version]                      |
| **Jeux de données** | [?Description]                        |
| **Outils**          | [?Outils de test / suivi d’anomalies] |

## 2.4 Critères d’entrée et de sortie

| **Critère d’entrée**  | **Critère de sortie**        |
|-----------------------|------------------------------|
| [?ex. build déployé] | [?ex. 0 anomalie bloquante] |
|                       |                              |

<!-- corral:section:end id="sec-2" -->

<!-- corral:section:start id="sec-3" type="section" title="Cas de test" level="1" order="3" after="sec-2" -->
# 3. Cas de test

| **ID** | **Exigence liée** | **Préconditions** | **Étapes** | **Résultat attendu** |
|--------|-------------------|-------------------|------------|----------------------|
| CT-01  | [?EF-01]         | [?Préconditions] | [?Étapes] | [?Résultat]         |
| CT-02  |                   |                   |            |                      |

<!-- corral:section:end id="sec-3" -->

<!-- corral:section:start id="sec-4" type="section" title="Résultats d’exécution" level="1" order="4" after="sec-3" -->
# 4. Résultats d’exécution

| **ID** | **Résultat observé** | **Statut**                  | **Testeur** | **Date** |
|--------|----------------------|-----------------------------|-------------|----------|
| CT-01  | [?Observé]          | [?Réussi / Échec / Bloqué] | [?Nom]     | [?Date] |
|        |                      |                             |             |          |

<!-- corral:section:end id="sec-4" -->

<!-- corral:section:start id="sec-5" type="section" title="Anomalies" level="1" order="5" after="sec-4" -->
# 5. Anomalies

| **Réf.**  | **Description** | **Gravité**                      | **Statut**  | **Responsable** |
|-----------|-----------------|----------------------------------|-------------|-----------------|
| [?BUG-1] | [?Description] | [?Critique / Majeure / Mineure] | [?Ouverte] | [?Nom]         |
|           |                 |                                  |             |                 |

<!-- corral:section:end id="sec-5" -->

<!-- corral:section:start id="sec-6" type="section" title="Synthèse et recommandation" level="1" order="6" after="sec-5" -->
# 6. Synthèse et recommandation

| **Indicateur**                 | **Valeur** |
|--------------------------------|------------|
| Cas exécutés / planifiés       | [?x / y]  |
| Taux de réussite               | [?%]      |
| Anomalies ouvertes (critiques) | [?n]      |

[?Recommandation : Go / No-Go, réserves éventuelles.]

<!-- corral:section:end id="sec-6" -->

<!-- corral:section:start id="sec-7" type="section" title="Validation (UAT)" level="1" order="7" after="sec-6" -->
# 7. Validation (UAT)

| **Nom** | **Rôle** | **Décision**         | **Date** | **Signature** |
|---------|----------|----------------------|----------|---------------|
| [?Nom] | [?Rôle] | [?Accepté / Refusé] | [?Date] |               |
|         |          |                      |          |               |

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
