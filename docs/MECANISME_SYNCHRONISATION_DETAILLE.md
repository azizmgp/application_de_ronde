# 🔄 Mécanisme de Synchronisation des Rondes - Guide Complet

## 📋 Vue d'ensemble

Ce document explique **en détail** comment fonctionne la synchronisation automatique des rondes entre le mode **offline** (SQLite local) et le mode **online** (PostgreSQL + MinIO).

---

## 🎯 Scénario 1 : Ronde Effectuée Complètement en Offline

### 📝 Étape par Étape

#### **1. Démarrage de la Ronde (Mode Offline)**

```
┌─────────────────────────────────────────┐
│ User coupe internet → Mode OFFLINE     │
│ Création ronde avec ID: A-0170-O       │
│ Stockage: SQLite (rondes_offline)      │
│ sync_status: 'pending'                  │
└─────────────────────────────────────────┘
```

**Code exécuté :**
- `generate-next-ronde-id` → Génère `A-0170-O` (avec suffixe `-O`)
- `save-ronde-data` → Détecte mode offline → Sauvegarde dans SQLite
- Toutes les vérifications, photos, données → Stockées dans SQLite

**Tables SQLite utilisées :**
- `rondes_offline` : Données de la ronde
- `verifications_offline` : Vérifications effectuées
- `fichiers_offline` : Photos prises
- `rapports_offline` : Rapport PDF généré

#### **2. Pendant la Ronde (Offline)**

```
┌─────────────────────────────────────────┐
│ User effectue les vérifications         │
│ Photos prises → Stockées localement     │
│ Toutes les données → SQLite             │
│ sync_status reste: 'pending'            │
└─────────────────────────────────────────┘
```

**Chaque action est sauvegardée automatiquement :**
- Vérification complétée → `verifications_offline`
- Photo prise → `fichiers_offline` (chemin local)
- Progression → `rondes_offline.progression`

#### **3. Fin de la Ronde (Offline)**

```
┌─────────────────────────────────────────┐
│ User termine la ronde                  │
│ statut: 'terminee'                      │
│ Rapport généré → rapports_offline       │
│ sync_status: 'pending' (toujours)       │
└─────────────────────────────────────────┘
```

**Action automatique :**
- `marquer-ronde-validee` → Crée une action `SEND_EMAIL` dans `pending_actions`
- La ronde est prête à être synchronisée

#### **4. Reconnexion Internet**

```
┌─────────────────────────────────────────┐
│ Network Indicator détecte connexion     │
│ Mode: ONLINE                            │
│ Délai: 2 secondes (stabilisation)       │
│ → Déclenchement auto-sync               │
└─────────────────────────────────────────┘
```

**Code exécuté :**
```javascript
// network-indicator.js (ligne ~320)
setTimeout(async () => {
    const result = await window.electron.invoke('start-auto-sync', { source: 'reconnexion' });
}, 2000);
```

#### **5. Synchronisation Automatique**

```
┌─────────────────────────────────────────┐
│ auto-sync-service.js scanne SQLite     │
│ Trouve: A-0170-O (sync_status='pending')│
│ Ajoute à la file d'attente             │
│ Démarre la synchronisation              │
└─────────────────────────────────────────┘
```

**Processus de synchronisation :**

**Étape 1 : Création de la ronde dans PostgreSQL (10%)**
```javascript
// auto-sync-service.js - createRondeInPostgres()
INSERT INTO rondes (
    user_id, type_id, date_debut, date_fin, 
    statut, progression, site, ...
) VALUES (...)
RETURNING id, id_lisible
// → Nouvel ID: A-0171 (sans -O)
```

**Étape 2 : Upload des photos vers MinIO (20-80%)**
```javascript
// Pour chaque photo dans fichiers_offline:
1. Lire le fichier local (file_path)
2. Upload vers MinIO (bucket: ronde-photos)
3. Enregistrer la référence dans PostgreSQL (table photos)
// → Object name: ronde_A-0171_etape_1_verif_1_1234567890.jpg
```

**Étape 3 : Migration du rapport (80-90%)**
```javascript
// Lire le rapport HTML depuis rapports_offline
INSERT INTO rapports (ronde_id, rapport_html, created_at)
VALUES ('A-0171', rapportHTML, NOW())
```

**Étape 4 : Mise à jour locale (90-100%)**
```javascript
// Mettre à jour SQLite
UPDATE rondes_offline 
SET sync_status = 'synced',
    id_lisible = 'A-0171'  // Nouvel ID online
WHERE id_lisible = 'A-0170-O'

// Mettre à jour les actions d'email en attente
UPDATE pending_actions
SET payload = json_set(payload, '$.rondeId', 'A-0171')
WHERE json_extract(payload, '$.rondeId') = 'A-0170-O'
```

**Résultat :**
- ✅ Ronde synchronisée dans PostgreSQL avec nouvel ID `A-0171`
- ✅ Photos uploadées dans MinIO
- ✅ Rapport migré
- ✅ SQLite mis à jour : `sync_status = 'synced'`
- ✅ Actions d'email mises à jour avec le nouvel ID

---

## 🎯 Scénario 2 : Ronde Commencée en Ligne, Perte de Connexion Pendant la Ronde

### 📝 Étape par Étape

#### **1. Démarrage de la Ronde (Mode Online)**

```
┌─────────────────────────────────────────┐
│ User connecté → Mode ONLINE             │
│ Création ronde avec ID: A-0169          │
│ Stockage: PostgreSQL (rondes)           │
│ Pas de suffixe -O                        │
└─────────────────────────────────────────┘
```

**Code exécuté :**
- `generate-next-ronde-id` → Génère `A-0169` (sans suffixe `-O`)
- `save-ronde-data` → Détecte mode online → Sauvegarde dans PostgreSQL
- Premières vérifications → PostgreSQL

#### **2. Perte de Connexion Pendant la Ronde**

```
┌─────────────────────────────────────────┐
│ Network Indicator détecte perte          │
│ Mode: OFFLINE                            │
│ Prochaines sauvegardes → SQLite          │
│ ID reste: A-0169 (pas de -O)            │
└─────────────────────────────────────────┘
```

**Code exécuté :**
```javascript
// main.js - save-ronde-data (ligne ~1970)
const isOfflineById = isRondeOffline(id_lisible); // false (pas de -O)
const isOfflineByMode = isAppInOfflineMode();     // true (pas de connexion)
const isOffline = isOfflineById || isOfflineByMode; // true

if (isOffline) {
    // Sauvegarder dans SQLite même si ID n'a pas -O
    // ID reste: A-0169
}
```

**Comportement :**
- ✅ Les prochaines sauvegardes vont dans SQLite
- ✅ L'ID reste `A-0169` (pas de suffixe `-O`)
- ✅ `sync_status = 'pending'` dans SQLite

#### **3. Continuation de la Ronde (Offline)**

```
┌─────────────────────────────────────────┐
│ User continue les vérifications         │
│ Photos prises → Stockées localement     │
│ Données → SQLite (rondes_offline)       │
│ ID: A-0169 (toujours)                   │
└─────────────────────────────────────────┘
```

**Stockage hybride :**
- Début de la ronde → PostgreSQL (A-0169)
- Suite de la ronde → SQLite (A-0169, mais dans `rondes_offline`)

#### **4. Fin de la Ronde (Offline)**

```
┌─────────────────────────────────────────┐
│ User termine la ronde                  │
│ statut: 'terminee' (dans SQLite)        │
│ Rapport généré → rapports_offline       │
│ sync_status: 'pending'                  │
└─────────────────────────────────────────┘
```

#### **5. Reconnexion et Synchronisation**

```
┌─────────────────────────────────────────┐
│ Network Indicator détecte connexion     │
│ → Déclenchement auto-sync               │
│ Scan trouve: A-0169 (sync_status='pending')│
└─────────────────────────────────────────┘
```

**Processus de synchronisation spécial :**

**Étape 1 : Vérification si la ronde existe déjà**
```javascript
// auto-sync-service.js - createRondeInPostgres()
const existingRonde = await db.query(
    'SELECT id, id_lisible FROM rondes WHERE id_lisible = $1',
    ['A-0169']
);

if (existingRonde.rows.length > 0) {
    // ✅ UPDATE : La ronde existe déjà
    UPDATE rondes 
    SET date_fin = $1, statut = 'terminee', progression = 100, ...
    WHERE id_lisible = 'A-0169'
} else {
    // ❌ INSERT : Nouvelle ronde (ne devrait pas arriver)
    INSERT INTO rondes ...
}
```

**Étape 2 : Upload des photos manquantes**
```javascript
// Upload uniquement les photos qui n'existent pas encore
// (celles prises après la perte de connexion)
```

**Étape 3 : Migration du rapport**
```javascript
// Le rapport est migré dans PostgreSQL
```

**Étape 4 : Mise à jour locale**
```javascript
UPDATE rondes_offline 
SET sync_status = 'synced'
WHERE id_lisible = 'A-0169'
```

**Résultat :**
- ✅ Ronde existante mise à jour dans PostgreSQL (A-0169)
- ✅ Photos manquantes uploadées
- ✅ Rapport migré
- ✅ SQLite marqué comme synchronisé

---

## 🔍 Détails Techniques

### Critères de Synchronisation

Une ronde est synchronisée si :
- ✅ `sync_status = 'pending'` dans SQLite
- ✅ `statut = 'terminee'` dans SQLite
- ✅ PostgreSQL et MinIO sont accessibles

### Ordre de Priorité

Les rondes sont synchronisées dans cet ordre :
1. **Rondes validées** (`rapport_valide = true`) en premier
2. **Rondes terminées** mais non validées ensuite
3. **Par date** (plus récentes d'abord)

### Sync partielle (delta)

Pour aller plus vite, la synchronisation envoie **uniquement les nouvelles données** depuis la dernière tentative :

- **Rondes** : seules les rondes en `pending` ou `error` (non encore `synced`) sont prises en compte.
- **Photos** : avant chaque upload vers MinIO, le service vérifie si l’objet existe déjà (`objectExists`) dans le bucket `ronde-photos`. Si oui, l’upload est **ignoré** (pas de ré-envoi). Cela accélère notamment :
  - les **retry** après un échec partiel (photos déjà envoyées, erreur rapport/réseau) ;
  - le cas **ronde commencée en ligne, finie en offline** (même ID côté serveur, photos déjà présentes éventuelles).

Le rapport et les métadonnées ronde sont toujours mis à jour à chaque sync pour la ronde concernée.

### Gestion des Erreurs

**Retry automatique :**
- Jusqu'à **3 tentatives** en cas d'échec
- Délai de **5 secondes** entre chaque tentative
- Si échec définitif → `sync_status = 'error'` dans l'historique

**Types d'erreurs gérées :**
- ❌ PostgreSQL non disponible → Retry
- ❌ MinIO non disponible → Retry
- ❌ Photo introuvable → Skip (continue avec les autres)
- ❌ Erreur réseau → Retry

### Mise à Jour des Actions d'Email

Quand une ronde est synchronisée :
```javascript
// Les actions SEND_EMAIL sont mises à jour avec le nouvel ID
UPDATE pending_actions
SET payload = json_set(
    payload,
    '$.rondeId', 'A-0171',      // Nouvel ID
    '$.ronde_id', 'A-0171',
    '$.id_lisible', 'A-0171'
)
WHERE json_extract(payload, '$.rondeId') = 'A-0170-O'
```

Cela permet aux emails d'être envoyés avec le bon ID de ronde.

---

## 📊 Tableau Récapitulatif

| Scénario | ID Offline | ID Online | Action Sync |
|----------|-----------|-----------|-------------|
| **Ronde complète offline** | `A-0170-O` | `A-0171` | INSERT (nouvelle ronde) |
| **Ronde commencée online, finie offline** | `A-0169` | `A-0169` | UPDATE (ronde existante) |

---

## 🎯 Déclencheurs de Synchronisation

La synchronisation se déclenche automatiquement :

1. **À la reconnexion** (délai 2s)
   - `network-indicator.js` détecte la connexion
   - Appelle `start-auto-sync`

2. **Au démarrage de l'application** (délai 5s)
   - `main.js` vérifie s'il y a des rondes à synchroniser
   - Démarre la sync si nécessaire

3. **Manuellement**
   - Bouton "Synchroniser maintenant" sur la page Synchronisation

---

## ✅ Garanties

- ✅ **Aucune perte de données** : Toutes les données sont sauvegardées localement
- ✅ **Synchronisation automatique** : Aucune intervention manuelle nécessaire
- ✅ **Gestion des conflits** : Les rondes existantes sont mises à jour, pas dupliquées
- ✅ **Retry intelligent** : En cas d'échec, retry automatique
- ✅ **Suivi en temps réel** : Progression visible sur la page Synchronisation

---

**Dernière mise à jour :** 26/01/2026
