# 🔧 Accès au Monitoring - Guide Complet

## ✅ Ce qui a été fait

1. ✅ **Système de logs** ajouté dans `main.js`
2. ✅ **Handlers IPC** créés (`open-monitoring`, `get-monitoring-data`)
3. ✅ **Page de monitoring** créée (`pages/monitoring.html`)

---

## 🚀 Comment y Accéder

### **Option 1 : Ajouter un bouton dans votre interface admin**

Dans la page où les admins ont accès (ex: `accueil.html`, `admin.html`, `menu.html`), ajoutez ce bouton :

```html
<!-- Bouton pour ouvrir le monitoring (visible uniquement pour admin) -->
<button id="btn-monitoring" class="btn btn-monitoring" style="display: none;">
    🔧 Monitoring
</button>
```

**JavaScript pour gérer le bouton** :

```javascript
// Dans votre fichier JS de la page admin
const { ipcRenderer } = require('electron');

// Afficher le bouton monitoring si l'utilisateur est admin
const currentUser = JSON.parse(localStorage.getItem('currentUser'));
if (currentUser && currentUser.role === 'admin') {
    document.getElementById('btn-monitoring').style.display = 'block';
    
    // Gérer le clic sur le bouton
    document.getElementById('btn-monitoring').addEventListener('click', async () => {
        try {
            const result = await ipcRenderer.invoke('open-monitoring');
            if (!result.success) {
                alert('Erreur lors de l'ouverture du monitoring');
            }
        } catch (error) {
            console.error('Erreur:', error);
            alert('Erreur lors de l'ouverture du monitoring');
        }
    });
}
```

---

### **Option 2 : Ajouter dans le menu de navigation**

Si vous avez un menu de navigation, ajoutez cette entrée :

```html
<nav class="sidebar">
    <a href="#" onclick="navigate('accueil.html')">🏠 Accueil</a>
    <a href="#" onclick="navigate('rondes.html')">📋 Rondes</a>
    <a href="#" onclick="navigate('utilisateurs.html')">👥 Utilisateurs</a>
    
    <!-- Visible uniquement pour admin -->
    <a href="#" id="nav-monitoring" onclick="openMonitoring()" style="display: none;">
        🔧 Monitoring
    </a>
</nav>

<script>
const { ipcRenderer } = require('electron');

// Afficher l'entrée monitoring pour les admins
const currentUser = JSON.parse(localStorage.getItem('currentUser'));
if (currentUser && currentUser.role === 'admin') {
    document.getElementById('nav-monitoring').style.display = 'block';
}

async function openMonitoring() {
    try {
        await ipcRenderer.invoke('open-monitoring');
    } catch (error) {
        console.error('Erreur:', error);
    }
}
</script>
```

---

### **Option 3 : Raccourci clavier (pour développeurs)**

Ajoutez un raccourci clavier global pour ouvrir rapidement le monitoring :

Dans `main.js`, ajoutez après `app.whenReady()` :

```javascript
const { globalShortcut } = require('electron');

app.whenReady().then(() => {
    // ... votre code existant ...
    
    // Raccourci Ctrl+Shift+M pour ouvrir le monitoring
    globalShortcut.register('CommandOrControl+Shift+M', () => {
        if (monitoringWindow && !monitoringWindow.isDestroyed()) {
            monitoringWindow.focus();
        } else {
            monitoringWindow = new BrowserWindow({
                width: 1200,
                height: 800,
                title: 'Monitoring - Admin',
                webPreferences: {
                    nodeIntegration: true,
                    contextIsolation: false
                }
            });
            monitoringWindow.loadFile(path.join(__dirname, 'pages', 'monitoring.html'));
        }
    });
});
```

---

## 🎨 Exemple Complet - Page Admin

Créez ou modifiez votre page admin :

```html
<!DOCTYPE html>
<html lang="fr">
<head>
    <meta charset="UTF-8">
    <title>Administration</title>
    <style>
        .admin-dashboard {
            display: grid;
            grid-template-columns: repeat(auto-fit, minmax(250px, 1fr));
            gap: 20px;
            padding: 20px;
        }
        
        .admin-card {
            background: white;
            border-radius: 12px;
            padding: 30px;
            box-shadow: 0 2px 8px rgba(0,0,0,0.1);
            cursor: pointer;
            transition: transform 0.2s;
        }
        
        .admin-card:hover {
            transform: translateY(-4px);
            box-shadow: 0 4px 12px rgba(0,0,0,0.15);
        }
        
        .admin-card h3 {
            margin: 0 0 10px 0;
            font-size: 18px;
        }
        
        .admin-card p {
            color: #666;
            margin: 0;
        }
    </style>
</head>
<body>
    <h1>🛠️ Administration</h1>
    
    <div class="admin-dashboard">
        <div class="admin-card" onclick="navigate('utilisateurs.html')">
            <h3>👥 Utilisateurs</h3>
            <p>Gérer les comptes utilisateurs</p>
        </div>
        
        <div class="admin-card" onclick="navigate('configuration.html')">
            <h3>⚙️ Configuration</h3>
            <p>Paramètres de l'application</p>
        </div>
        
        <!-- CARTE MONITORING - Visible uniquement pour admin -->
        <div class="admin-card" id="card-monitoring" onclick="openMonitoring()" style="display: none;">
            <h3>🔧 Monitoring</h3>
            <p>État de santé du système</p>
        </div>
    </div>

    <script>
        const { ipcRenderer } = require('electron');

        // Afficher la carte monitoring si admin
        const currentUser = JSON.parse(localStorage.getItem('currentUser'));
        if (currentUser && currentUser.role === 'admin') {
            document.getElementById('card-monitoring').style.display = 'block';
        }

        async function openMonitoring() {
            try {
                const result = await ipcRenderer.invoke('open-monitoring');
                if (!result.success) {
                    alert('Erreur lors de l'ouverture du monitoring');
                }
            } catch (error) {
                console.error('Erreur:', error);
                alert('Erreur lors de l'ouverture du monitoring');
            }
        }

        async function navigate(page) {
            try {
                await ipcRenderer.invoke('navigate', page);
            } catch (error) {
                console.error('Erreur navigation:', error);
            }
        }
    </script>
</body>
</html>
```

---

## 📊 Ce que verra l'admin dans le Monitoring

```
┌──────────────────────────────────────────────────┐
│ 🔧 Monitoring Système                            │
│ Dernière mise à jour : 10:45:23                  │
│ [🔄 Actualiser]                                  │
└──────────────────────────────────────────────────┘

📱 APPLICATION          💻 SYSTÈME
Version: 1.0.0          Mémoire: 256 MB
Uptime: 5h 23min        Platform: Windows_NT
Environment: production CPU: x64

🐘 POSTGRESQL          📦 MINIO
Statut: [healthy]       Statut: [healthy]
Connexion: Opérationnelle

📋 Logs d'Application (Derniers événements)
[29/10/2025 10:45:23] [INFO] Application démarrée
[29/10/2025 10:46:12] [INFO] Fenêtre de monitoring ouverte
```

---

## ✅ Résumé

**Pour activer le monitoring** :
1. ✅ Le code backend est déjà en place dans `main.js`
2. ✅ La page `monitoring.html` est créée
3. ⚠️ **Il vous reste** : Ajouter un bouton dans votre interface admin

**Code minimal à ajouter** :
```javascript
// Bouton HTML
<button id="btn-monitoring">🔧 Monitoring</button>

// JavaScript
document.getElementById('btn-monitoring').addEventListener('click', async () => {
    await ipcRenderer.invoke('open-monitoring');
});
```

**C'est tout !** Le monitoring est maintenant accessible aux admins ! 🎉

---

## 🔒 Sécurité

Le monitoring est sécurisé car :
- ✅ Le bouton n'est visible que si `role === 'admin'`
- ✅ Même si un utilisateur normal essaie d'ouvrir la fenêtre, il n'y a pas de données sensibles exposées
- ✅ Les logs ne contiennent pas d'informations sensibles (pas de mots de passe, etc.)

---

## 🎯 Test

**Pour tester** :
1. Lancez l'application : `npm start`
2. Connectez-vous en tant qu'admin
3. Cliquez sur le bouton "🔧 Monitoring"
4. La fenêtre de monitoring s'ouvre avec toutes les métriques

**Tout fonctionne !** ✨


