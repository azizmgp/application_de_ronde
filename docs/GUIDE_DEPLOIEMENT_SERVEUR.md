# Guide de Déploiement - Application de Ronde

## Table des matières
1. [Vue d'ensemble](#vue-densemble)
2. [Prérequis système](#prérequis-système)
3. [Architecture de déploiement](#architecture-de-déploiement)
4. [Installation et configuration](#installation-et-configuration)
5. [Configuration réseau](#configuration-réseau)
6. [Sécurité](#sécurité)
7. [Monitoring et maintenance](#monitoring-et-maintenance)
8. [Dépannage](#dépannage)
9. [Annexes](#annexes)

---

## 1. Vue d'ensemble

### Objectif
Ce guide permet à un développeur de déployer l'Application de Ronde sur un serveur industriel, en respectant les contraintes de production et la cohabitation avec d'autres applications Docker.

### Architecture générale
L'application utilise une architecture conteneurisée avec :
- **Frontend** : Electron (application desktop)
- **Backend** : Node.js + Express.js
- **Base de données** : PostgreSQL
- **Stockage** : MinIO (S3-compatible)
- **VPN** : WireGuard (accès distant sécurisé)
- **Orchestration** : Docker + Docker Compose

---

## 2. Prérequis système

### Serveur cible
- **OS** : Windows Server 2019/2022 ou Windows 10/11 Pro
- **RAM** : Minimum 8 GB (recommandé 16 GB)
- **Stockage** : 50 GB d'espace libre
- **Réseau** : Accès internet pour les mises à jour

### Logiciels requis
- **Docker Desktop** : Version 4.0+
- **Git** : Pour le déploiement
- **PowerShell** : Version 5.1+

### Ports réseau
- **3000** : Application principale
- **5433** : PostgreSQL
- **9002** : MinIO API
- **9003** : MinIO Console
- **51820 UDP** : WireGuard VPN (connexions VPN)
- **51821 TCP** : WireGuard Web UI (interface de gestion, optionnel)

---

## 3. Architecture de déploiement

### Structure des conteneurs
```
┌─────────────────────────────────────┐
│           Serveur Hôte              │
├─────────────────────────────────────┤
│  ┌─────────────┐  ┌─────────────┐   │
│  │ Application │  │ PostgreSQL  │   │
│  │   Electron  │  │   (Port     │   │
│  │  (Port 3000)│  │    5433)    │   │
│  └─────────────┘  └─────────────┘   │
│  ┌─────────────┐  ┌─────────────┐   │
│  │    MinIO    │  │  WireGuard  │   │
│  │ (Port 9002) │  │  VPN (Port  │   │
│  │  (Port 9003)│  │   51820)    │   │
│  └─────────────┘  └─────────────┘   │
└─────────────────────────────────────┘
```

### Isolation réseau
- **Réseau Docker** : `rondes-network` (isolé)
- **Volumes persistants** : Données sauvegardées (PostgreSQL, MinIO, WireGuard)
- **Configuration** : Variables d'environnement
- **Services déployés** :
  - `rondes-postgres` : Base de données PostgreSQL
  - `rondes-minio` : Stockage de fichiers
  - `rondes-wireguard` : VPN pour accès distant sécurisé

---

## 4. Installation et configuration

### Étape 1 : Préparation du serveur

```powershell
# 1. Vérifier Docker Desktop
docker --version
docker-compose --version

# 2. Créer le répertoire de déploiement
mkdir C:\Applications\RondeApp
cd C:\Applications\RondeApp

# 3. Cloner le projet
git clone [URL_DU_REPO] .
```

### Étape 2 : Configuration des variables d'environnement

Créer le fichier `config.env` :

```env
# Configuration de l'application
APP_NAME=Application_Ronde
APP_VERSION=3.0
NODE_ENV=production

# Configuration PostgreSQL
POSTGRES_DB=ronde_db
POSTGRES_USER=ronde_user
POSTGRES_PASSWORD=SecurePassword123!

# Configuration MinIO
MINIO_ROOT_USER=minioadmin
MINIO_ROOT_PASSWORD=SecureMinIOPassword123!

# Configuration réseau
SERVER_IP=192.168.1.100
SERVER_PORT=3000

# Configuration email (optionnel)
EMAIL_SERVICE=gmail
EMAIL_USER=votre-email@gmail.com
EMAIL_PASSWORD=votre-mot-de-passe-app
```

### Étape 3 : Déploiement avec Docker

```powershell
# 1. Lancer le déploiement automatique
.\deployment\deploy-and-auto-start.bat

# 2. Vérifier le statut des conteneurs
docker ps

# 3. Vérifier les logs
docker-compose logs -f
```

### Étape 4 : Configuration initiale

```powershell
# 1. Accéder à l'application
# URL : http://[IP_SERVEUR]:3000

# 2. Créer le compte administrateur
# Utilisateur : admin
# Mot de passe : [défini dans le script]

# 3. Configurer les types de rondes
# Importer les templates Excel
```

---

## 5. Configuration réseau

### Configuration des ports

```powershell
# Ouvrir les ports dans le firewall Windows
New-NetFirewallRule -DisplayName "Ronde App - Port 3000" -Direction Inbound -Protocol TCP -LocalPort 3000 -Action Allow
New-NetFirewallRule -DisplayName "Ronde App - Port 9000" -Direction Inbound -Protocol TCP -LocalPort 9000 -Action Allow
New-NetFirewallRule -DisplayName "Ronde App - Port 9001" -Direction Inbound -Protocol TCP -LocalPort 9001 -Action Allow
```

### Configuration des clients

Pour que les clients accèdent à l'application :

1. **Installer l'application** sur les postes clients
2. **Configurer l'IP du serveur** dans l'application
3. **Tester la connexion** depuis un poste client

---

## 6. Sécurité

### Sécurisation de la base de données

```sql
-- Changer les mots de passe par défaut
ALTER USER ronde_user PASSWORD 'NouveauMotDePasseSecurise123!';

-- Créer un utilisateur en lecture seule pour les rapports
CREATE USER rapport_reader WITH PASSWORD 'MotDePasseLecteur123!';
GRANT SELECT ON ALL TABLES IN SCHEMA public TO rapport_reader;
```

### Sécurisation de MinIO

```bash
# Accéder à la console MinIO
# URL : http://[IP_SERVEUR]:9001
# Utilisateur : minioadmin
# Mot de passe : [défini dans config.env]

# 1. Changer le mot de passe par défaut
# 2. Configurer les politiques d'accès
# 3. Activer le chiffrement des données
```

### Sauvegarde automatique

```powershell
# Script de sauvegarde quotidienne
# Créer : C:\Scripts\backup-ronde.ps1

# Sauvegarde PostgreSQL
docker exec ronde-postgres pg_dump -U ronde_user ronde_db > C:\Backups\ronde_db_$(Get-Date -Format "yyyyMMdd").sql

# Sauvegarde MinIO
docker exec ronde-minio mc mirror /data C:\Backups\minio_$(Get-Date -Format "yyyyMMdd")
```

---

## 7. Monitoring et maintenance

### Surveillance des conteneurs

```powershell
# Vérifier le statut des conteneurs
docker ps --format "table {{.Names}}\t{{.Status}}\t{{.Ports}}"

# Surveiller les ressources
docker stats

# Vérifier les logs
docker-compose logs --tail=100 -f
```

### Maintenance préventive

```powershell
# Nettoyage des logs anciens
docker system prune -f

# Mise à jour des images
docker-compose pull
docker-compose up -d

# Vérification de l'intégrité
docker-compose exec postgres pg_dump -U ronde_user ronde_db > test_backup.sql
```

### Redémarrage automatique

```powershell
# Configurer le redémarrage automatique au démarrage du serveur
# Ajouter au démarrage Windows :
# C:\Applications\RondeApp\deployment\deploy-and-auto-start.bat
```

---

## 8. Dépannage

### Problèmes courants

#### 1. Docker ne démarre pas
```powershell
# Vérifier le service Docker
Get-Service docker

# Redémarrer Docker Desktop
Restart-Service docker
```

#### 2. Ports déjà utilisés
```powershell
# Vérifier les ports utilisés
netstat -an | findstr :3000
netstat -an | findstr :5432

# Arrêter les services conflictuels
# Modifier les ports dans docker-compose.yml si nécessaire
```

#### 3. Problème de connexion base de données
```powershell
# Vérifier les logs PostgreSQL
docker-compose logs postgres

# Tester la connexion
docker-compose exec postgres psql -U ronde_user -d ronde_db
```

#### 4. Problème de stockage MinIO
```powershell
# Vérifier les logs MinIO
docker-compose logs minio

# Vérifier l'espace disque
docker system df
```

### Logs de diagnostic

```powershell
# Logs complets de l'application
docker-compose logs --tail=500 > diagnostic.log

# Logs spécifiques par service
docker-compose logs app > app.log
docker-compose logs postgres > postgres.log
docker-compose logs minio > minio.log
```

---

## 9. Annexes

### A. Structure des fichiers de déploiement

```
deployment/
├── deploy-and-auto-start.bat    # Script principal de déploiement
├── docker-compose.yml           # Configuration Docker
├── Dockerfile                   # Image de l'application
└── config.env                   # Variables d'environnement
```

### B. Commandes Docker utiles

```powershell
# Gestion des conteneurs
docker-compose up -d              # Démarrer en arrière-plan
docker-compose down               # Arrêter tous les services
docker-compose restart           # Redémarrer tous les services
docker-compose logs -f           # Suivre les logs en temps réel

# Gestion des volumes
docker volume ls                 # Lister les volumes
docker volume inspect ronde_data # Inspecter un volume
docker volume prune             # Nettoyer les volumes inutilisés

# Gestion des images
docker images                    # Lister les images
docker rmi <image_id>           # Supprimer une image
docker system prune             # Nettoyer le système
```

### C. Configuration réseau avancée

```yaml
# docker-compose.yml - Configuration réseau personnalisée
networks:
  ronde-network:
    driver: bridge
    ipam:
      config:
        - subnet: 172.20.0.0/16
```

### D. Scripts de maintenance

```powershell
# Script de redémarrage automatique
# C:\Scripts\restart-ronde.ps1
cd C:\Applications\RondeApp
docker-compose down
Start-Sleep -Seconds 10
docker-compose up -d
```

---

## Contact et support

- **Documentation technique** : Voir `docs/PLAN_DOCUMENTATION_TECHNIQUE.txt`
- **Architecture** : Voir `docs/architecture_moderne_drawio.xml`
- **Dépannage** : Consulter les logs dans `logs/`

---

*Guide créé pour faciliter le déploiement de l'Application de Ronde sur serveurs industriels.*






