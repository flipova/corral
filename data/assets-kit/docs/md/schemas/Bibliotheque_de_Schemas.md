# Bibliothèque de schémas

Modèles de diagrammes : analyse fonctionnelle, UML, processus et pilotage de projet.

Charte : bleu `#000091`, blanc, noir. Les images PNG sont affichées ci-dessous ; les sources modifiables au format SVG se trouvent dans le dossier `images/`. Remplacer le texte entre crochets.

## Sommaire

| N° | Schéma | Usage |
|---|---|---|
| 1 | [Bête à cornes](#1-bete-à-cornes) | Exprimer le besoin fondamental : à qui le produit rend service, sur quoi il agit et dans quel but. À remplir en tout début de projet. |
| 2 | [Diagramme pieuvre](#2-diagramme-pieuvre) | Identifier les éléments du milieu extérieur et les fonctions de service (principales et contraintes) du produit. |
| 3 | [Diagramme FAST](#3-diagramme-fast) | Décomposer une fonction de service en fonctions techniques, puis en solutions techniques. |
| 4 | [Diagramme d’Ishikawa](#4-diagramme-dishikawa) | Rechercher les causes d’un problème en les classant selon les 6M : main-d’œuvre, machine, matière, méthode, milieu, mesure. |
| 5 | [Analyse SWOT](#5-analyse-swot) | Synthétiser le diagnostic interne (forces, faiblesses) et externe (opportunités, menaces) d’un projet ou d’une organisation. |
| 6 | [UML — Cas d’utilisation](#6-uml--cas-dutilisation) | Représenter les acteurs et les fonctionnalités attendues du système, avec relations « include » et « extend ». |
| 7 | [UML — Classes](#7-uml--classes) | Décrire la structure statique : classes, attributs, méthodes, héritage, associations et compositions. |
| 8 | [UML — Séquence](#8-uml--sequence) | Montrer les échanges de messages dans le temps entre acteurs et composants, avec fragments « alt », « loop » ou « opt ». |
| 9 | [UML — Activité](#9-uml--activite) | Décrire un flux d’actions avec décisions et traitements parallèles (fork / join). |
| 10 | [UML — États-transitions](#10-uml--etats-transitions) | Modéliser le cycle de vie d’un objet ou d’un système : états, événements, gardes et actions. |
| 11 | [UML — Composants](#11-uml--composants) | Représenter les composants logiciels, leurs dépendances et les interfaces échangées. |
| 12 | [UML — Déploiement](#12-uml--deploiement) | Décrire l’infrastructure physique ou virtuelle (nœuds) et les artefacts qui y sont déployés. |
| 13 | [Logigramme](#13-logigramme) | Décrire un algorithme ou un processus pas à pas, avec décisions et boucles de correction. |
| 14 | [Architecture en couches](#14-architecture-en-couches) | Présenter l’organisation d’un système en couches (présentation, métier, données, infrastructure). |
| 15 | [Matrice des risques](#15-matrice-des-risques) | Évaluer et hiérarchiser les risques d’un projet selon leur probabilité et leur impact. |
| 16 | [Planning de projet](#16-planning-de-projet) | Planifier les phases d’un projet sur une frise trimestrielle, avec jalons (losanges noirs) et repère « aujourd’hui ». |
| 17 | [Carte mentale](#17-carte-mentale) | Organiser des idées autour d’un sujet central : brainstorming, plan de document, synthèse de réunion. |

## Analyse fonctionnelle et qualité

### 1. Bête à cornes

*Exprimer le besoin fondamental : à qui le produit rend service, sur quoi il agit et dans quel but. À remplir en tout début de projet.*

![Bête à cornes](images/01_bete_a_cornes.png)

Source modifiable : [01_bete_a_cornes.svg](images/01_bete_a_cornes.svg)

---

### 2. Diagramme pieuvre

*Identifier les éléments du milieu extérieur et les fonctions de service (principales et contraintes) du produit.*

![Diagramme pieuvre](images/02_pieuvre.png)

Source modifiable : [02_pieuvre.svg](images/02_pieuvre.svg)

---

### 3. Diagramme FAST

*Décomposer une fonction de service en fonctions techniques, puis en solutions techniques.*

![Diagramme FAST](images/03_fast.png)

Source modifiable : [03_fast.svg](images/03_fast.svg)

---

### 4. Diagramme d’Ishikawa

*Rechercher les causes d’un problème en les classant selon les 6M : main-d’œuvre, machine, matière, méthode, milieu, mesure.*

![Diagramme d’Ishikawa](images/04_ishikawa.png)

Source modifiable : [04_ishikawa.svg](images/04_ishikawa.svg)

---

### 5. Analyse SWOT

*Synthétiser le diagnostic interne (forces, faiblesses) et externe (opportunités, menaces) d’un projet ou d’une organisation.*

![Analyse SWOT](images/05_swot.png)

Source modifiable : [05_swot.svg](images/05_swot.svg)

---

## Modélisation UML

### 6. UML — Cas d’utilisation

*Représenter les acteurs et les fonctionnalités attendues du système, avec relations « include » et « extend ».*

![UML — Cas d’utilisation](images/06_uml_cas_utilisation.png)

Source modifiable : [06_uml_cas_utilisation.svg](images/06_uml_cas_utilisation.svg)

---

### 7. UML — Classes

*Décrire la structure statique : classes, attributs, méthodes, héritage, associations et compositions.*

![UML — Classes](images/07_uml_classes.png)

Source modifiable : [07_uml_classes.svg](images/07_uml_classes.svg)

---

### 8. UML — Séquence

*Montrer les échanges de messages dans le temps entre acteurs et composants, avec fragments « alt », « loop » ou « opt ».*

![UML — Séquence](images/08_uml_sequence.png)

Source modifiable : [08_uml_sequence.svg](images/08_uml_sequence.svg)

---

### 9. UML — Activité

*Décrire un flux d’actions avec décisions et traitements parallèles (fork / join).*

![UML — Activité](images/09_uml_activite.png)

Source modifiable : [09_uml_activite.svg](images/09_uml_activite.svg)

---

### 10. UML — États-transitions

*Modéliser le cycle de vie d’un objet ou d’un système : états, événements, gardes et actions.*

![UML — États-transitions](images/10_uml_etats.png)

Source modifiable : [10_uml_etats.svg](images/10_uml_etats.svg)

---

### 11. UML — Composants

*Représenter les composants logiciels, leurs dépendances et les interfaces échangées.*

![UML — Composants](images/11_uml_composants.png)

Source modifiable : [11_uml_composants.svg](images/11_uml_composants.svg)

---

### 12. UML — Déploiement

*Décrire l’infrastructure physique ou virtuelle (nœuds) et les artefacts qui y sont déployés.*

![UML — Déploiement](images/12_uml_deploiement.png)

Source modifiable : [12_uml_deploiement.svg](images/12_uml_deploiement.svg)

---

## Processus, architecture et pilotage

### 13. Logigramme

*Décrire un algorithme ou un processus pas à pas, avec décisions et boucles de correction.*

![Logigramme](images/13_logigramme.png)

Source modifiable : [13_logigramme.svg](images/13_logigramme.svg)

---

### 14. Architecture en couches

*Présenter l’organisation d’un système en couches (présentation, métier, données, infrastructure).*

![Architecture en couches](images/14_architecture_couches.png)

Source modifiable : [14_architecture_couches.svg](images/14_architecture_couches.svg)

---

### 15. Matrice des risques

*Évaluer et hiérarchiser les risques d’un projet selon leur probabilité et leur impact.*

![Matrice des risques](images/15_matrice_risques.png)

Source modifiable : [15_matrice_risques.svg](images/15_matrice_risques.svg)

---

### 16. Planning de projet

*Planifier les phases d’un projet sur une frise trimestrielle, avec jalons (losanges noirs) et repère « aujourd’hui ».*

![Planning de projet](images/16_planning_gantt.png)

Source modifiable : [16_planning_gantt.svg](images/16_planning_gantt.svg)

---

### 17. Carte mentale

*Organiser des idées autour d’un sujet central : brainstorming, plan de document, synthèse de réunion.*

![Carte mentale](images/17_carte_mentale.png)

Source modifiable : [17_carte_mentale.svg](images/17_carte_mentale.svg)

---
