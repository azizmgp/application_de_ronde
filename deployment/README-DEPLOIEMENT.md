# 🚀 GUIDE DE DÉPLOIEMENT - APPLICATION DE RONDES

## 📋 ÉTAPES COMPLÈTES

### ÉTAPE 1 : DÉPLOIEMENT SUR SERVEUR COMPULAB FITLET3

#### A. Pré-requis sur le serveur
1. **Windows 10/11** installé sur le Compulab Fitlet3
2. **IP fixe** : 192.168.1.100 (ou modifier dans tous les fichiers .env)
3. **Docker Desktop** installé et démarré
4. **Ports ouverts** : 5432 (PostgreSQL) et 9000/9001 (MinIO)

#### B. Installation
1. **Copiez** le dossier `deployment/` sur le serveur Fitlet3
2. **Exécutez** en tant qu'administrateur : `deploy-serveur.bat`
3. **Attendez** la fin du déploiement (5-10 minutes)
4. **Vérifiez** que les services sont actifs

#### C. Vérification
- PostgreSQL : http://192.168.1.100:5432
- MinIO Console : http://192.168.1.100:9001
- Identifiants : voir dans le script de déploiement

---

### ÉTAPE 2 : TEST DEPUIS VOTRE PC DE DÉVELOPPEMENT

#### A. Configuration
1. **Copiez** `deployment/test-connexion.env` vers `config.env` (à la racine)
2. **Modifiez** l'IP si nécessaire (192.168.1.100)
3. **Assurez-vous** d'être sur le même réseau que le serveur

#### B. Test de connexion
```bash
# Lancez l'application en mode dev
npm start
```

#### C. Vérifications
- ✅ L'application se lance sans erreur
- ✅ Vous pouvez vous connecter (admin / admin123)
- ✅ Vous pouvez créer une nouvelle ronde
- ✅ Les photos s'uploadent vers MinIO
- ✅ Les exports JSON fonctionnent

---

### ÉTAPE 3 : CRÉATION DE L'EXÉCUTABLE CLIENT

#### A. Build de l'exécutable
```bash
# Depuis votre PC de dev
npm run build
```

#### B. Package pour distribution
1. **Copiez** `deployment/config-production.env` vers le dossier de build
2. **Créez** un package avec :
   - L'exécutable (.exe)
   - Le fichier config.env
   - Le guide d'installation

---

### ÉTAPE 4 : DISTRIBUTION AUX CLIENTS

#### A. Pour chaque poste client
1. **Fournissez** le package (exe + config.env + guide)
2. **Installez** l'application
3. **Placez** config.env dans le dossier d'installation
4. **Testez** la connexion

---

## 🔧 CONFIGURATION RÉSEAU

### IP et Ports utilisés
```
Serveur Compulab Fitlet3 : 192.168.1.100
├── PostgreSQL : 5432
├── MinIO API : 9000
└── MinIO Console : 9001

Clients : 192.168.1.x (même réseau)
└── Application Electron
```

### Firewall (sur le serveur)
```bash
# Ports à ouvrir en entrée
5432/tcp  (PostgreSQL)
9000/tcp  (MinIO API)
9001/tcp  (MinIO Console)
```

---

## 📊 IDENTIFIANTS PAR DÉFAUT

### PostgreSQL
- **Host** : 192.168.1.100:5432
- **User** : postgres
- **Password** : rondes_server_2024
- **Database** : rondes_production

### MinIO
- **Host** : 192.168.1.100:9000
- **Access Key** : minioadmin
- **Secret Key** : minioadmin

### Application
- **Username** : admin
- **Password** : admin123

---

## 🛠️ MAINTENANCE

### Commandes Docker utiles
```bash
# Voir les logs
docker-compose logs -f

# Redémarrer les services
docker-compose restart

# Arrêter les services
docker-compose down

# Sauvegarder les données
docker exec rondes-postgres pg_dump -U postgres rondes_production > backup.sql
```

### Mises à jour de l'application
1. **Serveur** : Aucune modification nécessaire
2. **Clients** : Nouveau .exe à distribuer

---

## ❌ DÉPANNAGE

### Problèmes courants

**"Cannot connect to database"**
- Vérifiez que Docker est démarré
- Vérifiez l'IP du serveur
- Testez : `telnet 192.168.1.100 5432`

**"MinIO connection failed"**
- Vérifiez : http://192.168.1.100:9001
- Contrôlez les identifiants MinIO

**"Application ne se lance pas"**
- Vérifiez que config.env est présent
- Lancez en mode administrateur
- Vérifiez les logs de l'application

---

## 📞 SUPPORT

En cas de problème, fournissez :
- Message d'erreur exact
- IP de votre poste
- Logs Docker si applicable
- Capture d'écran

---

**Version** : 1.0  
**Date** : $(date)  
**Auteur** : Équipe Compulab 