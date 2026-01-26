# Guide : Sélecteur d'unités multiples

## 📋 Fonctionnalité

Vous pouvez maintenant proposer **plusieurs choix d'unités** pour les questions de type "mesure" dans vos rondes.

Au lieu d'avoir une unité fixe (exemple : `°C`), l'opérateur pourra choisir parmi plusieurs unités proposées (exemple : `°C`, `°F`, `K`) via un **menu déroulant élégant**.

---

## 🔧 Comment l'utiliser dans le fichier Excel

### Fichier de configuration : `Ronde_Silos.xlsx`

#### Feuille "Verifications"

| etape_numero | verification_numero | question_numero | titre | mesure | unite | commentaire | choix |
|--------------|---------------------|-----------------|-------|--------|-------|-------------|-------|
| 1 | 1 | 23 | Relever la température TI_BAC4 | 1 | **°C; °F; K** | | |
| 1 | 1 | 24 | Vérifier la pression | 1 | **bar; psi; kPa** | | |
| 2 | 1 | 31 | Mesurer le débit | 1 | **L/min; m³/h; gal/min** | | |

### ✅ Syntaxe :

- **Colonne `mesure`** : Mettre `1` pour indiquer qu'il s'agit d'une saisie numérique
- **Colonne `unite`** : Mettre **plusieurs unités séparées par des points-virgules**
  - Exemple : `°C; °F; K`
  - Exemple : `bar; psi; kPa`
  - Exemple : `kg; g; lb; oz`

---

## 🎨 Rendu dans l'application

### Avant (unité fixe) :
```
┌─────────────────────────────────┐
│ 📊 Relever la température      │
│                                 │
│ [     0     ] °C                │
└─────────────────────────────────┘
```

### Après (sélecteur d'unités déroulant) :
```
┌─────────────────────────────────┐
│ 📊 Relever la température      │
│                                 │
│ [     0     ] [ °C  ▼ ]        │
│                                 │
└─────────────────────────────────┘
```

Quand l'opérateur clique sur le sélecteur :
```
┌─────────────────────────────────┐
│ 📊 Relever la température      │
│                                 │
│ [     0     ] ┌─────────┐      │
│               │ °C  ✓   │      │
│               │ °F      │      │
│               │ K       │      │
│               └─────────┘      │
└─────────────────────────────────┘
```

L'opérateur :
1. **Saisit la valeur** numérique
2. **Choisit l'unité** dans le menu déroulant
3. La réponse est enregistrée avec **la valeur ET l'unité choisie**

---

## 💾 Stockage de la réponse

La réponse est enregistrée dans la base de données avec :

```json
{
  "type": "mesure",
  "valeur": "25.5",
  "unite": "°C",
  "titre": "Relever la température TI_BAC4"
}
```

Si l'opérateur choisit `°F`, la réponse sera :

```json
{
  "type": "mesure",
  "valeur": "77.9",
  "unite": "°F",
  "titre": "Relever la température TI_BAC4"
}
```

---

## 📝 Exemples d'utilisation

### Températures
```
°C; °F; K
```

### Pressions
```
bar; psi; kPa; MPa
```

### Débits
```
L/min; L/h; m³/h; gal/min
```

### Masses
```
kg; g; mg; t; lb; oz
```

### Longueurs
```
m; cm; mm; ft; in
```

### Vitesses
```
m/s; km/h; mph; ft/s
```

---

## ⚠️ Remarques importantes

1. **Espaces** : Les espaces autour des points-virgules sont automatiquement supprimés
   - `°C; °F; K` ✅
   - `°C;°F;K` ✅
   - `°C ;  °F  ;  K` ✅

2. **Unité unique** : Si vous ne mettez qu'une seule unité, le comportement reste classique (pas de sélecteur déroulant)
   - `°C` → Affichage fixe

3. **Ordre** : La **première unité** listée sera **sélectionnée par défaut**
   - `°C; °F; K` → `°C` sera sélectionné par défaut

4. **Compatibilité** : Cette fonctionnalité est **rétrocompatible**
   - Les anciennes configurations avec une seule unité continuent de fonctionner normalement

---

## 🎯 Cas d'usage typiques

### Industrie internationale
Proposer des unités métriques ET impériales pour s'adapter aux préférences des opérateurs.

### Multi-sites
Un même fichier de configuration peut être utilisé sur plusieurs sites avec des habitudes d'unités différentes.

### Formation
Permettre aux opérateurs en formation de comprendre les équivalences entre unités.

---

## 🔍 Debugging

Si le sélecteur déroulant n'apparaît pas :

1. Vérifiez que la colonne `mesure` contient bien `1`
2. Vérifiez que la colonne `unite` contient **plusieurs valeurs séparées par des points-virgules** (`;`)
3. Vérifiez qu'il n'y a pas de caractères spéciaux invisibles
4. Ouvrez la console du navigateur (F12) et cherchez les logs `[COLLECT]` pour voir les unités détectées

---

**Date de création** : Décembre 2024  
**Version** : 3.0

