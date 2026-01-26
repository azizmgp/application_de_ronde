# 🔒 SÉCURITÉ RÉSEAU - CONTRÔLER LES ACCÈS

## 🚨 **ÉTAT ACTUEL (après déploiement)**

**✅ QUI PEUT SE CONNECTER :**
- Tous les PC du même réseau local (ex: `192.168.1.x`)
- Identifiants requis : `rondes_user`/`rondes_password` (PostgreSQL) et `minioadmin`/`minioadmin` (MinIO)

**❌ QUI NE PEUT PAS :**
- PC d'internet ou autres réseaux (bloqués par le routeur)

## 🔧 **OPTIONS DE SÉCURISATION**

### **OPTION 1 : Firewall Windows (Recommandé)**
```batch
# Bloquer TOUS les accès externes, autoriser seulement certaines IP
netsh advfirewall firewall add rule name="PostgreSQL - PC Autorisés" dir=in action=allow protocol=TCP localport=5432 remoteip=192.168.1.50,192.168.1.51,192.168.1.52

netsh advfirewall firewall add rule name="MinIO - PC Autorisés" dir=in action=allow protocol=TCP localport=9000,9001 remoteip=192.168.1.50,192.168.1.51,192.168.1.52

# Bloquer tout le reste
netsh advfirewall firewall add rule name="Bloquer PostgreSQL Autres" dir=in action=block protocol=TCP localport=5432
netsh advfirewall firewall add rule name="Bloquer MinIO Autres" dir=in action=block protocol=TCP localport=9000,9001
```

### **OPTION 2 : Modification Docker (Expert)**
Modifier `docker-compose.yml` pour limiter les ports :
```yaml
ports:
  - "127.0.0.1:5432:5432"  # Seulement localhost
  - "192.168.1.100:9000:9000"  # Seulement IP spécifique
```

### **OPTION 3 : Réseau Docker privé (Expert)**
Créer un réseau Docker isolé avec proxy reverse.

## 📋 **RECOMMANDATION SIMPLE**

**POUR COMMENCER :**
1. ✅ Gardez la configuration actuelle (tous les PC du réseau)
2. ✅ Changez les mots de passe par défaut :
   - `rondes_password` → `motdepasse_fort_123`
   - `minioadmin` → `motdepasse_minio_456`
3. ✅ Surveillez les connexions dans les logs Docker

**POUR SÉCURISER PLUS TARD :**
- Utilisez l'Option 1 (Firewall Windows) pour autoriser seulement certains PC
- Créez des utilisateurs PostgreSQL spécifiques par équipe

## 🔍 **VÉRIFIER QUI SE CONNECTE**
```batch
# Voir les connexions PostgreSQL
docker exec rondes-postgres psql -U postgres -c "SELECT * FROM pg_stat_activity WHERE usename = 'rondes_user';"

# Voir les logs MinIO
docker-compose logs minio | findstr "REQUEST"
``` 