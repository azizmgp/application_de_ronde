# Workflow Git – Application de ronde

## Branches

- **`main`** (ou `master`) : branche principale, code stable et déployable. On ne commit directement dessus que pour les tout petits correctifs.
- **Branches par fonctionnalité** : une branche par feature ou correction, puis merge dans `main`.

## Conventions de noms de branches

| Type        | Préfixe   | Exemple                    |
|------------|-----------|----------------------------|
| Fonctionnalité | `feature/` | `feature/texte-seul-sans-titre` |
| Correction de bug | `fix/`     | `fix/sync-offline`          |
| Refactor   | `refactor/` | `refactor/verification-css` |
| Doc        | `docs/`   | `docs/manuel-utilisateur`   |

## Workflow au quotidien

### 1. Partir de la branche principale à jour

```bash
git checkout main
git pull github main
```

*(Si ta branche principale s’appelle encore `master`, remplace `main` par `master`.)*

### 2. Créer une branche pour ta fonctionnalité

```bash
git checkout -b feature/nom-de-la-fonctionnalite
```

Exemples :
- `feature/texte-seul-sans-titre`
- `feature/indentation-texte-seul`
- `fix/affichage-commentaire`

### 3. Travailler et committer sur la branche

```bash
# Faire tes modifications...
git add src/js/verification.js src/styles/verification.css
git commit -m "feat(verification): texte seul sans titre si cellule commence par retour à la ligne"
```

**Messages de commit** : être clair et court. On peut préfixer :
- `feat:` nouvelle fonctionnalité
- `fix:` correction de bug
- `refactor:` refactor sans changement de comportement
- `docs:` documentation
- `style:` CSS / mise en forme

### 4. Merger dans la branche principale

Quand la fonctionnalité est prête et testée :

```bash
git checkout main
git pull github main
git merge feature/nom-de-la-fonctionnalite --no-ff -m "Merge feature/nom-de-la-fonctionnalite"
git push github main
```

Optionnel : supprimer la branche feature après merge :

```bash
git branch -d feature/nom-de-la-fonctionnalite
```

### 5. Garder ta branche à jour avec main

Si tu restes longtemps sur une branche pendant que `main` avance :

```bash
git checkout feature/ta-branche
git fetch github
git merge github/main
```

## Récap

1. **main** = référence stable.
2. **Une branche = une fonctionnalité ou un fix** (nom explicite avec préfixe).
3. **Travailler sur la branche**, committer, tester, puis **merge dans main**.
4. **Ne pas committer** : fichiers de config locaux, `.env`, bases SQLite, `node_modules`, builds (voir `.gitignore`).

## Remotes

Le projet a deux remotes possibles :

- **`github`** : https://github.com/azizmgp/application_de_ronde.git (branche principale)
- **`origin`** : GitLab (si configuré)

Pour pousser vers GitHub : `git push github main` (ou `git push github master`).
