# Wakfu Follow

Petit site perso (GitHub Pages) pour suivre des choses sur Wakfu. Tout est sauvegardé dans le navigateur (`localStorage`). On peut exporter et importer la sauvegarde depuis ⚙.

## Onglets

- **Quêtes environnementales** : un minuteur par zone. Quand tu passes dans une zone, tu notes le temps restant de la QE en cours (`4:30`, `5`, ou un bouton rapide). Quand elle est finie, tu cliques sur **✓ Finie** et la zone redevient libre. ☆ ajoute une zone à « Ma route » pour faire tes tournées. « + Zone » sert à ajouter une zone manquante (niv. 200+).

## Mise en ligne sur GitHub Pages

1. Crée un dépôt GitHub et pousse ce dossier dessus.
2. Va dans *Settings → Pages*, puis *Source : Deploy from a branch*, choisis la branche `main` et le dossier `/ (root)`.
3. Le site sera à l'adresse `https://<ton-pseudo>.github.io/<nom-du-depot>/`.

On peut aussi juste ouvrir `index.html` dans le navigateur, sans serveur.

## Ajouter un onglet

Crée `assets/tabs/<nom>.js`, qui appelle `WF.registerTab({ id, label, icon, mount(panel), tick?, onShow? })`, puis ajoute son `<script>` dans `index.html`.

## Données

`data/qe-data.js` est généré à partir du tableau de suivi de [Methodwakfu](https://methodwakfu.com/articles/quetes-environnementales) (`data/source/methodwakfu-qe.csv`, données de la version 1.66, sans les archimonstres) :

```
python scripts/build_qe_data.py
```
