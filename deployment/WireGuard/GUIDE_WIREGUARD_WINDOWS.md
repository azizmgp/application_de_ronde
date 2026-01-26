# 🔒 Guide Complet : WireGuard VPN sur Serveur Windows Headless

## 📋 Vue d'ensemble

Ce guide vous permet d'installer WireGuard VPN sur votre serveur Compulab (Windows headless) pour permettre l'accès distant à votre application de rondes depuis n'importe où.

**Avantages :**
- ✅ 100% gratuit et open source
- ✅ 100% sous votre contrôle (pas de service tiers)
- ✅ Installation via ligne de commande uniquement
- ✅ Sécurisé (chiffrement moderne)
- ✅ Compatible avec votre architecture Docker existante

---

## 🎯 Architecture

```
┌─────────────────────────────────────────────────┐
│  SERVEUR COMPULAB (Zone X)                      │
│  ┌──────────────────────────────────────────┐   │
│  │  Docker Compose (PostgreSQL + MinIO)     │   │
│  │  IP locale: 192.168.1.100                 │   │
│  └──────────────────────────────────────────┘   │
│                 ↓                                │
│  ┌──────────────────────────────────────────┐   │
│  │  WireGuard VPN Server (Docker)           │   │
│  │  IP virtuelle: 10.13.13.1                │   │
│  │  Port: 51820 UDP                         │   │
│  └──────────────────────────────────────────┘   │
└─────────────────────────────────────────────────┘
                 ↕
         [Internet - Tunnel VPN Chiffré]
                 ↕
┌─────────────────────────────────────────────────┐
│  CLIENT (Zone Y - N'importe où)               │
│  ┌──────────────────────────────────────────┐   │
│  │  WireGuard Client                        │   │
│  │  IP virtuelle: 10.13.13.2                │   │
│  └──────────────────────────────────────────┘   │
│                 ↓                                │
│  ┌──────────────────────────────────────────┐   │
│  │  Application Electron                     │   │
│  │  Se connecte à 10.13.13.1:5433 (PostgreSQL)│
│  │  Se connecte à 10.13.13.1:9002 (MinIO)  │   │
│  └──────────────────────────────────────────┘   │
└─────────────────────────────────────────────────┘
```

---

## 🚀 INSTALLATION - ÉTAPE PAR ÉTAPE

### ÉTAPE 1 : Se connecter au serveur Compulab

**Via PowerShell à distance :**
```powershell
# Depuis votre PC
Enter-PSSession -ComputerName [IP_DU_SERVEUR] -Credential [VOTRE_USER]
```

**Via RDP :**
- Connectez-vous en Remote Desktop au serveur

### ÉTAPE 2 : Exécuter le script d'installation

```cmd
# Se placer dans le dossier deployment
cd C:\path\to\deployment

# Exécuter le script (en tant qu'administrateur)
setup-wireguard.bat
```

Le script va :
1. ✅ Vérifier que Docker est installé
2. ✅ Créer le dossier `C:\wireguard-vpn`
3. ✅ Créer le fichier `docker-compose.yml` pour WireGuard
4. ✅ Ouvrir le port UDP 51820 dans le firewall Windows
5. ✅ Démarrer WireGuard dans un conteneur Docker
6. ✅ Générer les configurations clients automatiquement

### ÉTAPE 3 : Récupérer les configurations clients

Une fois l'installation terminée, les configurations sont dans :
```
C:\wireguard-vpn\wireguard-config\
├── peer1\
│   ├── peer1.conf    ← Configuration client 1
│   └── peer1.png     ← QR code pour mobile
├── peer2\
│   ├── peer2.conf    ← Configuration client 2
│   └── peer2.png
└── ...
```

**Pour afficher une configuration :**
```cmd
type C:\wireguard-vpn\wireguard-config\peer1\peer1.conf
```

**Pour copier le fichier vers votre PC :**
```powershell
# Via PowerShell
Copy-Item C:\wireguard-vpn\wireguard-config\peer1\peer1.conf \\VOTRE_PC\partage\
```

---

## 📱 CONFIGURATION DES CLIENTS

### Sur Windows (votre PC client)

1. **Télécharger WireGuard**
   - Aller sur https://www.wireguard.com/install/
   - Télécharger et installer WireGuard pour Windows

2. **Importer la configuration**
   - Ouvrir WireGuard
   - Cliquer sur "Ajouter un tunnel" → "Créer à partir d'un fichier"
   - Sélectionner le fichier `peer1.conf` copié depuis le serveur
   - Ou copier-coller le contenu du fichier .conf

3. **Se connecter**
   - Activer le tunnel dans WireGuard
   - L'icône devrait devenir vert
   - Vous devriez avoir une IP dans le réseau `10.13.13.x`

### Sur Mobile (iOS/Android)

1. Installer l'app **WireGuard** depuis l'App Store / Play Store
2. Scanner le QR code depuis le fichier `peer1.png`
   - Ou copier-coller le contenu du fichier .conf

---

## 🔧 CONFIGURATION DE L'APPLICATION

### ÉTAPE 1 : Identifier l'IP WireGuard du serveur

L'IP du serveur WireGuard est généralement **10.13.13.1**

Vous pouvez le vérifier :
```cmd
docker logs wireguard-vpn | findstr "Server address"
```

### ÉTAPE 2 : Mettre à jour la configuration de l'application

**Sur le serveur, exécuter :**
```cmd
cd C:\path\to\deployment
update-config-wireguard.bat
```

Le script va demander l'IP WireGuard (par défaut : 10.13.13.1) et mettre à jour tous les fichiers de configuration.

### ÉTAPE 3 : Rebuild l'application

```cmd
cd C:\path\to\V3_electron
npm run build
```

### ÉTAPE 4 : Distribuer l'application aux clients

Les clients doivent :
1. ✅ Avoir WireGuard installé et connecté
2. ✅ Installer votre application
3. ✅ Lancer l'application (elle utilisera automatiquement l'IP WireGuard)

---

## ✅ VÉRIFICATION

### Sur le serveur

```cmd
# Vérifier que WireGuard tourne
docker ps | findstr wireguard

# Voir les logs
docker logs wireguard-vpn

# Voir les clients connectés
docker exec wireguard-vpn wg show
```

### Sur le client

```cmd
# Tester la connexion au serveur WireGuard
ping 10.13.13.1

# Devrait répondre si WireGuard est connecté
```

---

## 🛠️ GESTION

### Ajouter un nouveau client

1. Sur le serveur, modifier `C:\wireguard-vpn\docker-compose.yml`
2. Augmenter le nombre de `PEERS` (ex: de 5 à 6)
3. Redémarrer :
```cmd
cd C:\wireguard-vpn
docker-compose down
docker-compose up -d
```
4. Le nouveau client sera dans `peer6/`

### Révoquer un client

Supprimer le dossier du client :
```cmd
rmdir /s C:\wireguard-vpn\wireguard-config\peer1
docker-compose restart
```

### Voir les clients connectés

```cmd
docker exec wireguard-vpn wg show
```

---

## 🔐 SÉCURITÉ

### Bonnes pratiques

1. **Garder les fichiers .conf secrets**
   - Ne les partagez que via des canaux sécurisés
   - Supprimez-les après import dans WireGuard

2. **Limiter les accès (optionnel)**
   - Modifier `ALLOWEDIPS` dans `docker-compose.yml` pour limiter les réseaux accessibles

3. **Mettre à jour régulièrement**
   ```cmd
   cd C:\wireguard-vpn
   docker-compose pull
   docker-compose up -d
   ```

---

## ❌ DÉPANNAGE

### WireGuard ne démarre pas

```cmd
# Vérifier les logs
docker logs wireguard-vpn

# Vérifier que le port n'est pas utilisé
netstat -ano | findstr :51820
```

### Impossible de se connecter depuis le client

1. Vérifier le firewall Windows (port 51820 UDP doit être ouvert)
2. Vérifier que le client WireGuard est activé
3. Vérifier les logs : `docker logs wireguard-vpn`

### L'application ne se connecte pas

1. Vérifier que WireGuard est connecté sur le client
2. Tester : `ping 10.13.13.1` depuis le client
3. Vérifier que l'IP dans la configuration est bien `10.13.13.1`

### Le port est déjà utilisé

Si le port 51820 est utilisé, modifier dans `docker-compose.yml` :
```yaml
ports:
  - "51821:51820/udp"  # Utiliser un autre port
```

Et ouvrir ce nouveau port dans le firewall.

---

## 📞 COMMANDES UTILES

```cmd
# Démarrer WireGuard
cd C:\wireguard-vpn
docker-compose up -d

# Arrêter WireGuard
docker-compose down

# Voir les logs en temps réel
docker logs -f wireguard-vpn

# Voir les clients connectés
docker exec wireguard-vpn wg show

# Redémarrer WireGuard
docker-compose restart

# Voir le statut
docker-compose ps
```

---

## 🎯 RÉSUMÉ RAPIDE

1. **Sur le serveur** : Exécuter `setup-wireguard.bat`
2. **Récupérer** les fichiers .conf depuis `C:\wireguard-vpn\wireguard-config\peer1\`
3. **Installer WireGuard** sur les clients
4. **Importer** le fichier .conf dans WireGuard
5. **Se connecter** via WireGuard
6. **Mettre à jour** la config de l'app avec `update-config-wireguard.bat`
7. **Rebuild** l'application
8. **Tester** : l'app devrait se connecter via l'IP WireGuard (10.13.13.1)

---

**Félicitations !** Vous avez maintenant un VPN sécurisé et sous votre contrôle total ! 🎉

