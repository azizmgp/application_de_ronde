# 🔒 Explication : Comment WireGuard fonctionne dans votre déploiement

## 📋 Vue d'ensemble

WireGuard est maintenant **intégré directement dans votre `docker-compose.yml`**. Il se lance et s'arrête **automatiquement** avec tous vos autres services (PostgreSQL, MinIO).

---

## 🎯 Comment ça fonctionne

### 1. Déploiement automatique

Quand vous lancez `deploy-and-auto-start.bat` :

```
1. Script demande l'IP du serveur
2. Met à jour les configurations
3. Lance docker-compose up -d
   └─> Démarre PostgreSQL ✅
   └─> Démarre MinIO ✅
   └─> Démarre WireGuard ✅  ← AUTOMATIQUE !
4. Tous les services tournent ensemble
```

**WireGuard est un service Docker comme les autres** : il démarre, s'arrête et redémarre avec vos autres services.

---

### 2. Démarrage automatique

Avec `restart: unless-stopped` dans le docker-compose :
- ✅ WireGuard démarre automatiquement avec Docker
- ✅ WireGuard redémarre automatiquement si le serveur redémarre
- ✅ WireGuard redémarre automatiquement si le conteneur plante

**Vous n'avez RIEN à faire** : WireGuard tourne en permanence sur le serveur.

---

### 3. Architecture complète

```
┌─────────────────────────────────────────────────┐
│  SERVEUR COMPULAB                                │
│  ┌──────────────────────────────────────────┐   │
│  │  Docker Compose                           │   │
│  │  ├── PostgreSQL (port 5433)              │   │
│  │  ├── MinIO (ports 9002, 9003)           │   │
│  │  └── WireGuard (port 51820 UDP)         │   │  ← AUTOMATIQUE
│  └──────────────────────────────────────────┘   │
│  IP locale: 192.168.1.100                        │
│  IP WireGuard: 10.13.13.1                        │
└─────────────────────────────────────────────────┘
         ↕
    [Internet]
         ↕
┌─────────────────────────────────────────────────┐
│  CLIENT (Vous - Zone Y)                         │
│  ┌──────────────────────────────────────────┐   │
│  │  WireGuard Client (installé une fois)    │   │
│  │  └─> Connecter/Déconnecter à volonté      │   │
│  └──────────────────────────────────────────┘   │
│  ┌──────────────────────────────────────────┐   │
│  │  Application Electron                     │   │
│  │  └─> Se connecte à 10.13.13.1            │   │
│  └──────────────────────────────────────────┘   │
└─────────────────────────────────────────────────┘
```

---

## 🔄 Ce que vous faites à chaque fois

### Sur le serveur (une seule fois)

```cmd
deploy-and-auto-start.bat
```

**C'est tout !** WireGuard est installé et démarré automatiquement.

---

### Sur le client (une seule fois)

1. **Installer WireGuard** sur votre PC
   - Télécharger depuis https://www.wireguard.com/install/
   - Installer l'application

2. **Récupérer la configuration client**
   - Accéder à l'interface web WireGuard : `http://[IP_SERVEUR]:51821`
   - Ou utiliser la commande Docker pour créer un client
   - Importer le fichier `.conf` dans WireGuard

3. **C'est tout !** La configuration est sauvegardée.

---

### Utilisation quotidienne (sur le client)

**À chaque fois que vous avez besoin d'accéder au serveur :**

1. Ouvrir WireGuard sur votre PC
2. Cliquer sur "Connecter" (activer le tunnel)
3. Lancer votre application Electron
4. Utiliser l'application normalement
5. **Quand vous avez fini :** Cliquer sur "Déconnecter" dans WireGuard

**C'est comme OpenVPN** : connexion/déconnexion à volonté !

---

## 📦 WireGuard dans Docker

### Avantages

- ✅ **Intégré** : Un seul `docker-compose.yml` pour tout
- ✅ **Automatique** : Démarre/arrête avec les autres services
- ✅ **Persistant** : Les configurations sont dans un volume Docker
- ✅ **Simple** : Pas de configuration manuelle supplémentaire

### Volume Docker

WireGuard stocke ses configurations dans un volume Docker :
- Volume : `wireguard_data`
- Les configurations **survivent** aux redémarrages
- Les configurations sont **sauvegardées** automatiquement

---

## 🛠️ Gestion des clients WireGuard

### Option 1 : Interface web (recommandé)

1. Accéder à : `http://[IP_SERVEUR]:51821`
2. Se connecter avec le mot de passe (défaut : `changeme`)
3. Créer un nouveau client en cliquant sur "Add Peer"
4. Télécharger le fichier `.conf` ou scanner le QR code

### Option 2 : Ligne de commande

```cmd
# Créer un nouveau client
docker exec -it rondes-wireguard wg add wg0

# Voir les clients existants
docker exec -it rondes-wireguard wg show
```

---

## 🔐 Sécurité

### Ports ouverts

- **51820 UDP** : Port WireGuard (nécessaire pour les connexions VPN)
- **51821 TCP** : Interface web (optionnel, seulement si vous voulez gérer les clients via web)

Le script de déploiement ouvre automatiquement le port 51820 dans le firewall Windows.

---

## ✅ Résumé

### Ce qui est automatique

1. ✅ **Installation** : WireGuard s'installe avec `deploy-and-auto-start.bat`
2. ✅ **Démarrage** : WireGuard démarre automatiquement avec les autres services
3. ✅ **Redémarrage** : WireGuard redémarre automatiquement si le serveur redémarre
4. ✅ **Persistance** : Les configurations sont sauvegardées dans un volume Docker

### Ce que vous faites une fois

1. ✅ **Sur le serveur** : Lancer `deploy-and-auto-start.bat` (une seule fois)
2. ✅ **Sur le client** : Installer WireGuard et importer la config (une seule fois)

### Ce que vous faites à chaque utilisation

1. ✅ **Sur le client** : Connecter/Déconnecter WireGuard selon besoin (comme OpenVPN)

---

## 🎯 En pratique

**Sur le serveur :**
```cmd
# Une seule fois
deploy-and-auto-start.bat
# WireGuard tourne automatiquement en permanence
```

**Sur le client :**
```
1. Ouvrir WireGuard
2. Cliquer "Connecter" ← Quand vous avez besoin
3. Utiliser l'application
4. Cliquer "Déconnecter" ← Quand vous avez fini
```

**C'est tout !** WireGuard fonctionne exactement comme OpenVPN, mais avec une meilleure performance et une intégration automatique dans votre déploiement Docker.


