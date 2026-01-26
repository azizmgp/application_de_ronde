# Section VPN WireGuard - À intégrer dans la documentation

## 2. Architecture technique

### • Déploiement : Docker + Docker Compose
o	Conteneurisation pour la portabilité
o	Orchestration des services (PostgreSQL, MinIO, Backend, **WireGuard VPN**)
o	Configuration automatisée et reproductible
o	Isolation des environnements

### • Réseau et Accès Distant : WireGuard VPN
o	**VPN intégré** : WireGuard est déployé automatiquement avec Docker Compose
o	**Accès sécurisé** : Connexion chiffrée pour accéder au serveur depuis l'extérieur
o	**Interface web** : Gestion des clients VPN via interface web (port 51821)
o	**Démarrage automatique** : WireGuard démarre et redémarre automatiquement avec les autres services
o	**Configuration persistante** : Les configurations clients sont sauvegardées dans un volume Docker
o	**Ports réseau** : 
  - Port 51820 UDP : Connexions VPN WireGuard
  - Port 51821 TCP : Interface web de gestion (optionnel)

---

## II. Configuration de l'application

### 1. Choix d'architecture et conteneurisation

#### • Déploiement : Docker + Docker Compose
o	Conteneurisation pour la portabilité
o	Orchestration des services (PostgreSQL, MinIO, Backend, **WireGuard VPN**)
o	Configuration automatisée et reproductible
o	Isolation des environnements

#### • VPN WireGuard intégré
o	**Pourquoi WireGuard ?**
  - Accès distant sécurisé : Permet aux utilisateurs d'accéder au serveur depuis l'extérieur du réseau local
  - Performance optimale : Protocole VPN moderne, plus rapide que OpenVPN
  - Intégration Docker : Déployé automatiquement avec les autres services
  - Interface simple : Gestion des clients via interface web intuitive
  - Chiffrement fort : Sécurité de niveau entreprise

o	**Fonctionnement automatique**
  - Installation automatique : WireGuard s'installe lors du déploiement avec `deploy-and-auto-start.bat`
  - Démarrage automatique : Démarre avec PostgreSQL et MinIO
  - Redémarrage automatique : Redémarre automatiquement si le serveur redémarre
  - Configuration persistante : Les configurations clients sont sauvegardées dans un volume Docker

o	**Avantages pour le déploiement**
  - Un seul script : Tout est déployé ensemble (PostgreSQL, MinIO, WireGuard)
  - Pas de configuration manuelle : WireGuard est configuré automatiquement
  - Gestion centralisée : Tous les services dans un seul `docker-compose.yml`
  - Accès distant sécurisé : Les utilisateurs peuvent se connecter depuis n'importe où

o	**Architecture réseau avec VPN**
  ```
  [Serveur Local]
  ├── PostgreSQL (port 5433)
  ├── MinIO (ports 9002, 9003)
  └── WireGuard VPN (port 51820 UDP)
       ↕
    [Internet]
       ↕
  [Clients Distants]
  └── WireGuard Client
      └── Accès sécurisé au serveur
  ```

o	**Configuration des clients VPN**
  - Interface web : Accès à `http://[IP_SERVEUR]:51821` pour gérer les clients
  - Création de clients : Ajout de nouveaux clients via l'interface web
  - Export de configuration : Téléchargement des fichiers `.conf` ou QR codes
  - Installation client : Installation de WireGuard sur les postes distants
  - Connexion/Déconnexion : Activation du VPN à la demande (comme OpenVPN)

---

## Services Docker déployés

### Conteneurs permanents (toujours en cours d'exécution) :
1. **rondes-postgres** : Base de données PostgreSQL
2. **rondes-minio** : Stockage des fichiers (photos, images, documents)
3. **rondes-wireguard** : VPN WireGuard pour accès distant sécurisé

### Conteneurs d'initialisation (s'exécutent une fois puis s'arrêtent) :
4. **rondes-minio-init** : Création automatique des buckets MinIO
5. **rondes-minio-setup** : Configuration de la sécurisation MinIO
6. **rondes-migrate-passwords** : Migration des mots de passe vers bcrypt

---

## Configuration réseau complète

### Ports réseau utilisés :
- **3000** : Application principale (API REST)
- **5433** : PostgreSQL (base de données)
- **9002** : MinIO API (stockage de fichiers)
- **9003** : MinIO Console (interface web)
- **51820 UDP** : WireGuard VPN (connexions VPN)
- **51821 TCP** : WireGuard Web UI (interface de gestion, optionnel)

### Accès aux services :
- **Application** : `http://[IP_SERVEUR]:3000`
- **MinIO Console** : `http://[IP_SERVEUR]:9003`
- **WireGuard Web UI** : `http://[IP_SERVEUR]:51821` (si activé)

---

## Sécurité réseau

### Firewall et ports
- Le script de déploiement ouvre automatiquement les ports nécessaires dans le firewall Windows
- Ports ouverts : 3000, 5433, 9002, 9003, 51820 (UDP), 51821 (TCP)
- Accès externe : Recommandé via VPN WireGuard uniquement pour la sécurité

### Accès distant sécurisé
- **Sans VPN** : Accès uniquement depuis le réseau local (LAN)
- **Avec VPN** : Accès sécurisé depuis n'importe où via WireGuard
- **Chiffrement** : Toutes les communications via VPN sont chiffrées
- **Authentification** : Chaque client VPN a sa propre clé de chiffrement









