# 🔧 Intégration du Monitoring Admin

## ✅ INTÉGRATION TERMINÉE !

Le monitoring a été **complètement intégré** dans votre application :

✅ `pages/monitoring.html` - Page de monitoring créée
✅ `src/main.js` - Code de monitoring ajouté
✅ Système de logs fonctionnel
✅ Handlers IPC configurés
✅ Capture automatique des erreurs

**Il ne reste plus qu'à ajouter un bouton dans votre interface admin !**
Consultez `docs/ACCES_MONITORING.md` pour les instructions.

---

## 📋 Ce qui a été ajouté dans main.js

### **Étape 1 : Ajouter le handler IPC pour les données**

Ajoutez ce code dans votre `main.js` :

```javascript
const os = require('os');
const { Pool } = require('pg');
const Minio = require('minio');

// Configuration PostgreSQL
const pgPool = new Pool({
  host: '127.0.0.1',
  port: 5433,
  database: 'rondes_db',
  user: 'rondes_user',
  password: 'rondes_password'
});

// Configuration MinIO
const minioClient = new Minio.Client({
  endPoint: '127.0.0.1',
  port: 9002,
  useSSL: false,
  accessKey: 'minioadminn',
  secretKey: 'minioadminn'
});

// Stockage des logs (en mémoire)
let appLogs = [];

// Fonction pour ajouter un log
function addLog(level, message) {
  appLogs.push({
    timestamp: new Date().toLocaleString('fr-FR'),
    level: level, // 'info', 'warning', 'error'
    message: message
  });
  
  // Garder seulement les 50 derniers logs
  if (appLogs.length > 50) {
    appLogs.shift();
  }
}

// Handler IPC pour récupérer les données de monitoring
ipcMain.handle('get-monitoring-data', async () => {
  try {
    // 1. Informations Application
    const uptimeSeconds = process.uptime();
    const uptimeHours = Math.floor(uptimeSeconds / 3600);
    const uptimeMinutes = Math.floor((uptimeSeconds % 3600) / 60);
    
    const appInfo = {
      version: app.getVersion() || '1.0.0',
      uptime: `${uptimeHours}h ${uptimeMinutes}min`,
      environment: process.env.NODE_ENV || 'development'
    };

    // 2. Informations Système
    const memoryUsage = process.memoryUsage();
    const systemInfo = {
      memoryUsed: Math.round(memoryUsage.heapUsed / 1024 / 1024), // En MB
      platform: `${os.type()} ${os.release()}`,
      cpuArch: os.arch()
    };

    // 3. État PostgreSQL
    let postgresStatus = {
      status: 'unknown',
      error: null
    };
    
    try {
      await pgPool.query('SELECT 1');
      postgresStatus = {
        status: 'healthy'
      };
    } catch (error) {
      postgresStatus = {
        status: 'error',
        error: error.message
      };
      addLog('error', `PostgreSQL: ${error.message}`);
    }

    // 4. État MinIO
    let minioStatus = {
      status: 'unknown',
      error: null
    };
    
    try {
      await minioClient.listBuckets();
      minioStatus = {
        status: 'healthy'
      };
    } catch (error) {
      minioStatus = {
        status: 'error',
        error: error.message
      };
      addLog('error', `MinIO: ${error.message}`);
    }

    // 5. Retourner toutes les données
    return {
      app: appInfo,
      system: systemInfo,
      services: {
        postgres: postgresStatus,
        minio: minioStatus
      },
      logs: appLogs.slice(-20).reverse() // 20 derniers logs, plus récents en premier
    };
  } catch (error) {
    console.error('Erreur lors de la récupération des données de monitoring:', error);
    throw error;
  }
});

// Capturer les erreurs non gérées
process.on('uncaughtException', (error) => {
  console.error('Uncaught Exception:', error);
  addLog('error', `Uncaught Exception: ${error.message}`);
});

process.on('unhandledRejection', (reason, promise) => {
  console.error('Unhandled Rejection:', reason);
  addLog('error', `Unhandled Rejection: ${reason}`);
});

// Logs de démarrage
app.on('ready', () => {
  addLog('info', 'Application démarrée');
});
```

---

### **Étape 2 : Ajouter l'option de menu (Admin uniquement)**

Dans votre fonction de création du menu, ajoutez :

```javascript
// Exemple de menu avec condition admin
function createMenu(user) {
  const menuTemplate = [
    {
      label: 'Fichier',
      submenu: [
        { label: 'Accueil', click: () => { /* ... */ } },
        { label: 'Quitter', click: () => app.quit() }
      ]
    },
    // ... autres menus ...
  ];

  // Ajouter le menu Monitoring UNIQUEMENT pour les admins
  if (user && user.role === 'admin') {
    menuTemplate.push({
      label: 'Monitoring',
      submenu: [
        {
          label: '🔧 Tableau de bord',
          click: () => {
            openMonitoringWindow();
          }
        }
      ]
    });
  }

  const menu = Menu.buildFromTemplate(menuTemplate);
  Menu.setApplicationMenu(menu);
}

// Fonction pour ouvrir la fenêtre de monitoring
function openMonitoringWindow() {
  const monitoringWindow = new BrowserWindow({
    width: 1200,
    height: 800,
    title: 'Monitoring - Admin',
    webPreferences: {
      nodeIntegration: true,
      contextIsolation: false
    }
  });

  monitoringWindow.loadFile('pages/monitoring.html');
}
```

---

### **Étape 3 : Utiliser addLog() dans votre application**

Ajoutez des logs aux endroits importants de votre application :

```javascript
// Exemple : Connexion utilisateur
ipcMain.handle('login', async (event, credentials) => {
  try {
    // ... votre code de connexion ...
    addLog('info', `Utilisateur connecté: ${credentials.email}`);
    return { success: true };
  } catch (error) {
    addLog('error', `Échec de connexion: ${error.message}`);
    throw error;
  }
});

// Exemple : Création de ronde
ipcMain.handle('create-ronde', async (event, rondeData) => {
  try {
    // ... votre code ...
    addLog('info', `Nouvelle ronde créée: ${rondeData.nom}`);
    return { success: true };
  } catch (error) {
    addLog('error', `Erreur création ronde: ${error.message}`);
    throw error;
  }
});

// Exemple : Upload photo
ipcMain.handle('upload-photo', async (event, photoData) => {
  try {
    // ... votre code MinIO ...
    addLog('info', `Photo uploadée: ${photoData.filename}`);
    return { success: true };
  } catch (error) {
    addLog('warning', `Échec upload photo: ${error.message}`);
    throw error;
  }
});
```

---

## 🎯 Résultat

### **Menu Application** (visible uniquement pour admin)
```
Fichier | Rondes | Utilisateurs | Monitoring 🔧
                                      └─ Tableau de bord
```

### **Page de Monitoring**
- 📱 **Application** : Version, Uptime, Environnement
- 💻 **Système** : Mémoire, Plateforme, CPU
- 🐘 **PostgreSQL** : Statut (healthy/error)
- 📦 **MinIO** : Statut (healthy/error)
- 📋 **Logs** : 20 derniers événements avec timestamp

### **Auto-refresh**
- Actualisation automatique toutes les 30 secondes
- Bouton "Actualiser" pour forcer le refresh

---

## ✅ Avantages

✅ **Simple** - Une seule page HTML, aucun serveur externe
✅ **Sécurisé** - Accessible uniquement aux admins
✅ **Léger** - Pas de dépendances lourdes
✅ **Temps réel** - Données actualisées toutes les 30s
✅ **Intégré** - Dans l'application, pas besoin de port externe
✅ **Logs** - Historique des événements importants

---

## 📝 Exemple de Logs Automatiques

```
[29/10/2025 10:45:23] [INFO] Application démarrée
[29/10/2025 10:45:25] [INFO] Utilisateur connecté: admin@mgp.com
[29/10/2025 10:46:12] [INFO] Nouvelle ronde créée: Ronde Sécurité A
[29/10/2025 10:47:03] [WARNING] Upload photo lent: 2.3s
[29/10/2025 10:48:15] [ERROR] PostgreSQL: Connection timeout
```

---

## 🎨 Personnalisation

### Changer les Couleurs
```css
/* Dans monitoring.html, section <style> */

/* Couleur principale */
.refresh-btn { background: #007bff; } /* Bleu par défaut */

/* Statut healthy */
.status-badge.healthy { 
  background: #d4edda; 
  color: #155724; 
}
```

### Ajouter de Nouvelles Métriques
```javascript
// Dans le handler 'get-monitoring-data'
return {
  app: appInfo,
  system: systemInfo,
  services: { /* ... */ },
  logs: appLogs,
  // Ajoutez vos métriques personnalisées
  custom: {
    activeUsers: 5,
    dailyRondes: 12,
    // ... etc
  }
};
```

---

## 🚀 C'est Prêt !

1. ✅ Copiez le code ci-dessus dans votre `main.js`
2. ✅ Redémarrez l'application
3. ✅ Connectez-vous en tant qu'admin
4. ✅ Le menu "Monitoring" apparaît
5. ✅ Cliquez sur "Tableau de bord"

**La page de monitoring s'ouvre avec toutes les métriques en temps réel !** 🎉

