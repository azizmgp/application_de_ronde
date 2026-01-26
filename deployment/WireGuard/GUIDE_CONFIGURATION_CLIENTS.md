# 📱 Guide : Configuration WireGuard pour Plusieurs Clients

## 🎯 Comprendre la Configuration WireGuard

### 1. Configuration Serveur (AUTOMATIQUE)

**Où ?** Dans le volume Docker `wireguard_data` sur le serveur

**Quand ?** Créée automatiquement lors du premier `deploy-and-auto-start.bat`

**Résultat :** Le serveur WireGuard est configuré avec :
- IP virtuelle serveur : `10.13.13.1` (fixe)
- Port : `51820` (UDP)
- Configuration stockée dans Docker (persistante)

**Vous n'avez RIEN à faire** : La configuration serveur est automatique !

---

### 2. Configuration Clients (À CRÉER pour chaque PC)

**Où ?** Dans le volume Docker `wireguard_data` sur le serveur

**Quand ?** À créer manuellement pour chaque PC qui veut se connecter

**Résultat :** Chaque PC client obtient :
- Un fichier `.conf` unique
- Une IP virtuelle unique (ex: `10.13.13.2`, `10.13.13.3`, etc.)
- Les clés de chiffrement pour se connecter au serveur

---

## 🔄 Scénarios d'Utilisation

### SCÉNARIO 1 : Nouveau Déploiement chez un Client

**Situation :** Vous déployez l'application sur un nouveau serveur Compulab pour un nouveau client.

#### Étape 1 : Déploiement sur le serveur

```cmd
# Sur le serveur Compulab du client
deploy-and-auto-start.bat
```

**Résultat :**
- ✅ PostgreSQL installé
- ✅ MinIO installé
- ✅ WireGuard installé et configuré automatiquement
- ✅ Configuration serveur WireGuard créée automatiquement

#### Étape 2 : Créer les configurations clients

**Pour chaque PC qui doit accéder au serveur :**

**Option A : Via l'interface web (recommandé)**

1. Accéder à : `http://[IP_SERVEUR]:51821`
2. Se connecter avec le mot de passe (défaut : `changeme`)
3. Cliquer sur "Add Peer" pour créer un nouveau client
4. Donner un nom (ex: "PC Bureau", "PC Portable", etc.)
5. Télécharger le fichier `.conf` ou scanner le QR code

**Option B : Via ligne de commande**

```cmd
# Sur le serveur
docker exec -it rondes-wireguard wg show
```

---

### SCÉNARIO 2 : Accéder depuis Plusieurs PCs

**Situation :** Vous avez déployé depuis un PC, et vous voulez accéder depuis un autre PC.

#### Solution : Créer une configuration pour chaque PC

**PC 1 (celui utilisé pour déployer) :**
1. Accéder à l'interface web WireGuard : `http://[IP_SERVEUR]:51821`
2. Créer un client "PC-Deploiement"
3. Télécharger le fichier `.conf`
4. Installer WireGuard sur PC 1
5. Importer le fichier `.conf`

**PC 2 (autre PC) :**
1. Accéder à l'interface web WireGuard : `http://[IP_SERVEUR]:51821`
2. Créer un client "PC-Bureau" (nouveau client)
3. Télécharger le fichier `.conf`
4. Installer WireGuard sur PC 2
5. Importer le fichier `.conf`

**Important :** Chaque PC doit avoir sa propre configuration ! Vous pouvez avoir autant de clients que vous voulez.

---

### SCÉNARIO 3 : Configuration de l'Application

**Situation :** L'application Electron doit se connecter au serveur via WireGuard.

#### Problème : Quelle IP utiliser ?

L'application doit utiliser l'**IP WireGuard du serveur** : `10.13.13.1`

**Actuellement :** L'application utilise l'IP locale (ex: `192.168.1.100`)

#### Solution : Modifier la configuration de l'application

**Option 1 : Modifier avant le build (recommandé)**

Modifier `server-config.js` pour utiliser l'IP WireGuard :
```javascript
const SERVER_IP = '10.13.13.1'; // IP WireGuard au lieu de l'IP locale
```

Puis rebuild :
```cmd
npm run build
```

**Option 2 : Utiliser les deux IPs**

Créer un système qui détecte automatiquement :
- Si WireGuard est connecté → utiliser `10.13.13.1`
- Sinon → utiliser l'IP locale `192.168.1.100`

---

## 📋 Résumé : Fichiers et Configurations

### Sur le Serveur

```
Volume Docker : wireguard_data
├── wg0.conf          ← Configuration serveur (automatique)
├── wg0.conf.backup   ← Backup automatique
└── [clients]         ← Configurations clients (à créer)
```

**Fichiers dépendants :**
- ❌ **Aucun fichier dans votre code** ne dépend de WireGuard
- ✅ **Tout est dans Docker** : volume `wireguard_data`
- ✅ **Persistant** : Survit aux redémarrages

### Sur le Client (chaque PC)

```
C:\Users\[USER]\Downloads\client.conf  ← Fichier téléchargé depuis le serveur
```

**Après import dans WireGuard :**
- Le fichier est importé dans WireGuard
- Vous pouvez supprimer le fichier `.conf` original
- La configuration est sauvegardée dans WireGuard

---

## 🔧 Étapes pour Chaque Nouveau PC Client

### 1. Créer la configuration sur le serveur

**Via interface web :**
1. Aller sur `http://[IP_SERVEUR]:51821`
2. Cliquer "Add Peer"
3. Donner un nom (ex: "PC-Client-1")
4. Télécharger le fichier `.conf`

**Via ligne de commande (optionnel) :**
```cmd
docker exec -it rondes-wireguard wg add wg0 peer [CLÉ_PUBLIQUE] allowed-ips 10.13.13.X
```

### 2. Installer WireGuard sur le PC client

1. Télécharger : https://www.wireguard.com/install/
2. Installer l'application

### 3. Importer la configuration

1. Ouvrir WireGuard
2. Cliquer "Ajouter un tunnel" → "Créer à partir d'un fichier"
3. Sélectionner le fichier `.conf` téléchargé
4. Donner un nom (ex: "Serveur Compulab")

### 4. Se connecter

1. Activer le tunnel dans WireGuard
2. Vérifier que vous avez une IP `10.13.13.X`

### 5. Utiliser l'application

1. Lancer l'application Electron
2. Elle doit se connecter à `10.13.13.1` (IP WireGuard du serveur)

---

## 🎯 Réponses à Vos Questions

### Q1 : Y a-t-il des fichiers dépendants de WireGuard ?

**Réponse :**
- ❌ **Non dans votre code** : Aucun fichier de votre application ne dépend de WireGuard
- ✅ **Oui dans Docker** : Les configurations sont dans le volume Docker `wireguard_data`
- ✅ **Persistant** : Les configurations survivent aux redémarrages

### Q2 : À chaque nouveau déploiement, faut-il reconfigurer WireGuard ?

**Réponse :**
- **Côté serveur :** ❌ NON, WireGuard se configure automatiquement avec `deploy-and-auto-start.bat`
- **Côté clients :** ✅ OUI, il faut créer une configuration pour chaque PC client

### Q3 : Pour chaque PC, faut-il télécharger et configurer WireGuard ?

**Réponse :**
- ✅ **OUI**, chaque PC doit :
  1. Installer WireGuard (une seule fois)
  2. Obtenir sa propre configuration `.conf` depuis le serveur
  3. Importer la configuration dans WireGuard (une seule fois)

### Q4 : Si je déploie depuis un PC, puis je veux accéder depuis un autre PC ?

**Réponse :**
1. **Créer une configuration pour PC 1** (celui utilisé pour déployer)
   - Interface web : `http://[IP_SERVEUR]:51821`
   - Créer client "PC-Deploiement"
   - Télécharger `.conf`
   - Installer WireGuard sur PC 1
   - Importer la configuration

2. **Créer une configuration pour PC 2** (autre PC)
   - Interface web : `http://[IP_SERVEUR]:51821`
   - Créer client "PC-Bureau" (nouveau client, différent de PC 1)
   - Télécharger `.conf`
   - Installer WireGuard sur PC 2
   - Importer la configuration

3. **Utiliser depuis chaque PC**
   - Connecter WireGuard sur le PC
   - Lancer l'application
   - Se connecter au serveur via `10.13.13.1`

---

## 📊 Schéma Complet

```
┌─────────────────────────────────────────────────┐
│  SERVEUR COMPULAB                               │
│  ┌──────────────────────────────────────────┐  │
│  │  Docker Volume: wireguard_data           │  │
│  │  ├── wg0.conf (serveur - auto)           │  │
│  │  ├── client1.conf (PC 1 - à créer)       │  │
│  │  ├── client2.conf (PC 2 - à créer)       │  │
│  │  └── client3.conf (PC 3 - à créer)       │  │
│  └──────────────────────────────────────────┘  │
│  IP WireGuard: 10.13.13.1                      │
└─────────────────────────────────────────────────┘
         ↕
    [Internet]
         ↕
┌─────────────────┐  ┌─────────────────┐  ┌─────────────────┐
│  PC 1           │  │  PC 2           │  │  PC 3           │
│  WireGuard      │  │  WireGuard      │  │  WireGuard      │
│  client1.conf   │  │  client2.conf   │  │  client3.conf   │
│  IP: 10.13.13.2 │  │  IP: 10.13.13.3 │  │  IP: 10.13.13.4 │
└─────────────────┘  └─────────────────┘  └─────────────────┘
```

---

## ✅ Checklist pour Nouveau Client

### Sur le Serveur (une seule fois)
- [ ] Lancer `deploy-and-auto-start.bat`
- [ ] Vérifier que WireGuard est opérationnel
- [ ] Accéder à l'interface web : `http://[IP_SERVEUR]:51821`

### Pour Chaque PC Client
- [ ] Créer une configuration client dans l'interface web
- [ ] Télécharger le fichier `.conf`
- [ ] Installer WireGuard sur le PC
- [ ] Importer le fichier `.conf` dans WireGuard
- [ ] Tester la connexion WireGuard
- [ ] Configurer l'application pour utiliser `10.13.13.1`
- [ ] Tester l'application

---

**C'est tout !** Chaque PC a sa propre configuration, mais tous se connectent au même serveur WireGuard.


