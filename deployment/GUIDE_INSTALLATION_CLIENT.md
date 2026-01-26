# 📱 GUIDE D'INSTALLATION - APPLICATION DE RONDES (CLIENT)

## 🎯 PRÉ-REQUIS

✅ **Être connecté au réseau local** (même réseau que le serveur 192.168.1.100)  
✅ **Windows 10/11** (64-bit)  
✅ **Droits administrateur** pour l'installation  

## 📦 FICHIERS FOURNIS

Vous devez avoir reçu :
- `Application-Rondes-Setup.exe` - L'installateur
- `config.env` - Fichier de configuration  
- Ce guide d'installation

## 🚀 INSTALLATION

### Étape 1 : Lancer l'installateur
1. **Double-cliquez** sur `Application-Rondes-Setup.exe`
2. Si Windows affiche un avertissement de sécurité, cliquez **"Plus d'infos"** puis **"Exécuter quand même"**
3. Suivez les étapes d'installation (Suivant → Suivant → Installer)

### Étape 2 : Configuration
1. Une fois l'installation terminée, **ne lancez pas encore l'application**
2. Allez dans le dossier d'installation : `C:\Users\[VotreNom]\AppData\Local\Programs\application-rondes`
3. **Copiez** le fichier `config.env` fourni dans ce dossier
4. Maintenant vous pouvez lancer l'application depuis le menu Démarrer

### Étape 3 : Premier lancement
1. **Lancez** l'application depuis le menu Démarrer ou le bureau
2. L'application se connectera automatiquement au serveur
3. Connectez-vous avec vos identifiants fournis par l'administrateur

## 🔧 VÉRIFICATION

### Test de connexion
Si l'application se lance correctement et que vous voyez l'écran de connexion, c'est bon ! ✅

### En cas de problème
- **Erreur de connexion** : Vérifiez que vous êtes sur le bon réseau
- **Application ne se lance pas** : Relancez en tant qu'administrateur
- **Erreur "config.env manquant"** : Vérifiez que le fichier config.env est bien dans le dossier d'installation

## 📞 SUPPORT

En cas de problème, contactez l'administrateur avec :
- **Le message d'erreur exact**
- **Votre adresse IP** (cmd → ipconfig)
- **Capture d'écran** si possible

## 🔄 MISES À JOUR

Pour les futures mises à jour :
1. L'administrateur vous fournira un nouveau `.exe`
2. Fermez l'ancienne application
3. Installez la nouvelle version (elle écrasera l'ancienne)
4. **Gardez** votre fichier `config.env` (il ne sera pas supprimé)

---

**Version :** 1.0  
**Date :** $(date)  
**Support :** Administrateur IT 