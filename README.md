# Wakfu Follow

Petit site perso (GitHub Pages) pour suivre des choses sur Wakfu. Tout est sauvegardé dans le navigateur (`localStorage`). On peut exporter et importer la sauvegarde depuis ⚙.

## Onglets

- **Quêtes environnementales** : un minuteur par zone. Quand tu passes dans une zone, tu notes le temps restant de la QE en cours (minutes puis secondes, ou un bouton rapide). Quand elle est finie, tu cliques sur **✓ Finie** et la zone redevient libre. ☆ ajoute une zone à « Ma route » pour faire tes tournées. « + Zone » sert à ajouter une zone manquante (niv. 200+). L'écran « Mes QE notées » regroupe les QE terminées (à re-noter) et en cours.
- **Archimonstres** : pour chaque archimonstre d'environnement (60, avec un délai de 1 h, 2 h 30 ou 4 h), on note ce qu'on voit : *apparu devant moi*, *vu*, *tué* ou *pas là*, éventuellement « il y a X min ». Le site en déduit une fenêtre d'apparition. Le délai repart à l'apparition, et l'archi n'apparaît qu'entre deux QE. Les données se partagent avec un code (« Partager » / « Importer »), sans serveur, et sont fusionnées sans doublon. Chaque observation est rattachée à un serveur de jeu. L'écran « Calcul & stats » mesure les cycles réels.

## Mise en ligne sur GitHub Pages

1. Crée un dépôt GitHub et pousse ce dossier dessus.
2. Va dans *Settings → Pages*, puis *Source : Deploy from a branch*, choisis la branche `main` et le dossier `/ (root)`.
3. Le site sera à l'adresse `https://<ton-pseudo>.github.io/<nom-du-depot>/`.

On peut aussi juste ouvrir `index.html` dans le navigateur, sans serveur.

## Ajouter un onglet

Crée `assets/tabs/<nom>.js`, qui appelle `WF.registerTab({ id, label, icon, mount(panel), tick?, onShow? })`, puis ajoute son `<script>` dans `index.html`.

## Données

`data/archi-data.js` est généré à partir de la liste de [Wak'Forge](https://github.com/wakforge/wakforge.github.io) (MIT, données Methodwakfu 1.92) : `python scripts/build_archi_data.py`.

`data/qe-data.js` est généré à partir du tableau de suivi de [Methodwakfu](https://methodwakfu.com/articles/quetes-environnementales) (`data/source/methodwakfu-qe.csv`, données de la version 1.66, sans les archimonstres) :

```
python scripts/build_qe_data.py
```
