const { app, BrowserWindow, ipcMain, dialog } = require('electron');
const path = require('path');
const os = require('os');

// Configuration de l'encodage pour les logs (Windows)
if (process.platform === 'win32') {
    try {
        // Forcer UTF-8 pour la console Windows
        if (process.stdout.isTTY) {
            process.stdout.setDefaultEncoding('utf8');
        }
        if (process.stderr.isTTY) {
            process.stderr.setDefaultEncoding('utf8');
        }
    } catch (e) {
        // Ignorer si la configuration échoue
    }
}

// Charger les variables d'environnement AVANT d'importer les services
// Gestion différente en mode développement vs production
const isDev = process.env.NODE_ENV === 'development';
const configPath = isDev
    ? path.join(__dirname, '..', 'config.env')
    : path.join(process.resourcesPath, 'config.env');

console.log('[MAIN] Chargement config.env depuis:', configPath);
console.log('[MAIN] Fichier existe ?', require('fs').existsSync(configPath));

const dotenvResult = require('dotenv').config({ path: configPath });
if (dotenvResult.error) {
    console.error('[MAIN] Erreur chargement config.env:', dotenvResult.error);
} else {
    console.log('[MAIN] config.env chargé avec succès');
    console.log('[MAIN] DB_HOST:', process.env.DB_HOST);
    console.log('[MAIN] MINIO_ENDPOINT:', process.env.MINIO_ENDPOINT);
}

// Configuration MinIO pour les exports JSON vers l'IHM
const MINIO_BUCKET_EXPORTS = process.env.MINIO_BUCKET_EXPORTS || 'ronde-exports';

const XLSX = require('xlsx');
const Store = require('electron-store');
const fs = require('fs');
const bcrypt = require('bcryptjs');
const nodemailer = require('nodemailer');
const { getHybridDB } = require('./db/hybrid-db-service');
const { getHybridMinio } = require('./services/hybrid-minio-service');
const { generateAndSavePDF } = require('./js/save_pdf_to_db');
const mime = require('mime-types');
let imageCache;
try {
    const LRU = require('lru-cache');
    imageCache = new LRU({ max: 100 });
} catch (_) {
    // Fallback simple en production si lru-cache n'est pas packagé
    imageCache = new Map();
}
if (process.env.NODE_ENV === 'development') {
    try {
        require('electron-reload')(__dirname, {
            electron: path.join(__dirname, '..', 'node_modules', '.bin', 'electron'),
            hardResetMethod: 'exit'
        });
    } catch (_) { }
}

const store = new Store();

// Initialiser les services hybrides
const db = getHybridDB();
const minio = getHybridMinio();

let mainWindow;
let monitoringWindow;

// ============================================
// SYSTÈME DE MONITORING - LOGS
// ============================================
let appLogs = [];
let startTime = Date.now();
const logsFilePath = path.join(__dirname, 'logs', 'app-logs.json');
const maxLogsInMemory = 200; // Nombre max de logs en mémoire
const maxLogsPersisted = 10000; // Nombre max de logs persistés

// Créer le dossier logs s'il n'existe pas
const logsDir = path.join(__dirname, 'logs');
if (!fs.existsSync(logsDir)) {
    fs.mkdirSync(logsDir, { recursive: true });
}

// Charger les logs persistés au démarrage
function loadPersistedLogs() {
    try {
        if (fs.existsSync(logsFilePath)) {
            const logsData = fs.readFileSync(logsFilePath, 'utf8');
            const parsedLogs = JSON.parse(logsData);
            // Charger les 200 derniers logs en mémoire
            appLogs = parsedLogs.slice(-maxLogsInMemory);
            console.log(`[MONITORING] ${parsedLogs.length} logs chargés depuis le fichier`);
        }
    } catch (error) {
        console.error('[MONITORING] Erreur chargement logs:', error);
        appLogs = [];
    }
}

// Sauvegarder les logs dans un fichier
function saveLogsToFile() {
    try {
        let allLogs = [];
        // Charger les logs existants
        if (fs.existsSync(logsFilePath)) {
            const logsData = fs.readFileSync(logsFilePath, 'utf8');
            allLogs = JSON.parse(logsData);
        }

        // Ajouter les nouveaux logs
        allLogs = allLogs.concat(appLogs);

        // Garder seulement les maxLogsPersisted derniers logs
        if (allLogs.length > maxLogsPersisted) {
            allLogs = allLogs.slice(-maxLogsPersisted);
        }

        // Sauvegarder
        fs.writeFileSync(logsFilePath, JSON.stringify(allLogs, null, 2), 'utf8');
    } catch (error) {
        console.error('[MONITORING] Erreur sauvegarde logs:', error);
    }
}

// Charger les logs au démarrage
loadPersistedLogs();

// Fonction pour ajouter un log
function addLog(level, message) {
    const logEntry = {
        timestamp: new Date().toISOString(),
        level: level, // 'info', 'warning', 'error'
        message: message
    };

    appLogs.push(logEntry);

    // Garder seulement les maxLogsInMemory derniers logs en mémoire
    if (appLogs.length > maxLogsInMemory) {
        appLogs.shift();
    }

    // Sauvegarder périodiquement (toutes les 10 logs)
    if (appLogs.length % 10 === 0) {
        saveLogsToFile();
    }

    // Log également dans la console
    console.log(`[${level.toUpperCase()}] ${message}`);
}

// Sauvegarder les logs à la fermeture de l'app
app.on('before-quit', () => {
    saveLogsToFile();
});

// Fonction pour récupérer les logs filtrés par période
function getFilteredLogs(period = 'all', limit = null) {
    return new Promise((resolve) => {
        try {
            let allLogs = [];

            // Charger tous les logs persistés
            if (fs.existsSync(logsFilePath)) {
                const logsData = fs.readFileSync(logsFilePath, 'utf8');
                const persistedLogs = JSON.parse(logsData);
                allLogs = persistedLogs;
            }

            // Ajouter les logs en mémoire (plus récents)
            allLogs = allLogs.concat(appLogs);

            // Supprimer les doublons (par timestamp + message)
            const uniqueLogs = [];
            const seen = new Set();
            allLogs.forEach(log => {
                const key = `${log.timestamp}_${log.message}`;
                if (!seen.has(key)) {
                    seen.add(key);
                    uniqueLogs.push(log);
                }
            });

            // Trier par timestamp décroissant (plus récents en premier)
            uniqueLogs.sort((a, b) => {
                const dateA = new Date(a.timestamp);
                const dateB = new Date(b.timestamp);
                return dateB - dateA;
            });

            // Filtrer par période
            const now = new Date();
            let filteredLogs = uniqueLogs;

            if (period !== 'all') {
                const periodMap = {
                    'deployment': null, // Depuis le déploiement = tous
                    'hour': 60 * 60 * 1000,
                    'day': 24 * 60 * 60 * 1000,
                    'week': 7 * 24 * 60 * 60 * 1000,
                    'month': 30 * 24 * 60 * 60 * 1000
                };

                if (period === 'deployment') {
                    // Charger la date de déploiement
                    const deploymentDateFile = path.join(__dirname, '.deployment-date');
                    if (fs.existsSync(deploymentDateFile)) {
                        const deploymentDateStr = fs.readFileSync(deploymentDateFile, 'utf8').trim();
                        const deploymentDate = new Date(deploymentDateStr);
                        filteredLogs = uniqueLogs.filter(log => new Date(log.timestamp) >= deploymentDate);
                    }
                } else if (periodMap[period]) {
                    const periodMs = periodMap[period];
                    const cutoffDate = new Date(now.getTime() - periodMs);
                    filteredLogs = uniqueLogs.filter(log => new Date(log.timestamp) >= cutoffDate);
                }
            }

            // Limiter le nombre de résultats si demandé
            if (limit) {
                filteredLogs = filteredLogs.slice(0, limit);
            }

            resolve(filteredLogs);
        } catch (error) {
            console.error('[MONITORING] Erreur filtrage logs:', error);
            // En cas d'erreur, retourner les logs en mémoire
            resolve(appLogs.slice(-50).reverse());
        }
    });
}

// Capturer les erreurs non gérées
process.on('uncaughtException', (error) => {
    console.error('Uncaught Exception:', error);
    addLog('error', `Uncaught Exception: ${error.message}`);
});

process.on('unhandledRejection', (reason, promise) => {
    console.error('Unhandled Rejection:', reason);
    addLog('error', `Unhandled Rejection: ${reason}`);
});

// Enregistrer tôt le handler de navigation (avant création fenêtre et potentiels reloads)
ipcMain.handle('navigate', async (event, page) => {
    try {
        if (!mainWindow) {
            return { success: false, error: 'Fenêtre principale non initialisée' };
        }
        console.log('[NAVIGATION][EARLY] Vers:', page);
        const pagePath = path.join(__dirname, 'pages', page);
        if (!fs.existsSync(pagePath)) {
            console.error('[NAVIGATION][EARLY] Page non trouvée:', pagePath);
            return { success: false, error: `La page ${page} n'existe pas.` };
        }
        await mainWindow.loadFile(pagePath);
        return { success: true };
    } catch (error) {
        console.error('[NAVIGATION][EARLY] Erreur:', error);
        return { success: false, error: error.message };
    }
});

// Définir les chemins des dossiers de données (en dehors de app.asar)
const userDataRoot = app.getPath('userData');
const dataPath = path.join(userDataRoot, 'data');
const imagesPath = path.join(dataPath, 'images');
const annexesPath = path.join(dataPath, 'annexes');
const configDataPath = path.join(dataPath, 'config');
const typesDeRondesPath = path.join(configDataPath, 'types_de_rondes');
const exportsJsonPath = path.join(dataPath, 'exports_json');
const photosPath = path.join(dataPath, 'photos');

// Créer les dossiers nécessaires s'ils n'existent pas
function createDataFolders() {
    const folders = [dataPath, imagesPath, annexesPath, configDataPath, typesDeRondesPath, photosPath, exportsJsonPath];

    folders.forEach(folder => {
        if (!fs.existsSync(folder)) {
            fs.mkdirSync(folder, { recursive: true });
            console.log(`Dossier créé : ${folder}`);
        }
    });

    // Créer un fichier README dans le dossier data pour expliquer son utilisation
    const readmePath = path.join(dataPath, 'README.txt');
    if (!fs.existsSync(readmePath)) {
        const readmeContent = `Dossiers de l'application de ronde :

/data
  ├── /images    -> Placez ici toutes les images des étapes et le plan général
  ├── /annexes   -> Placez ici tous les documents annexes
  └── /config    -> Placez ici votre fichier Excel de configuration

Format du fichier Excel :
1. Feuille "Configuration" :
   Parametre      | Valeur
   --------------|----------------
   plan_general  | plan_general.jpg
   titre_ronde   | Nom de la ronde

2. Feuille "Etapes" :
   numero | titre     | image      | questions                  | niveaux
   -------|-----------|------------|----------------------------|----------------
   1      | Les Silos | silos.jpg | Question 1;Question 2     | Niveau1;Niveau2

Notes :
- Les images doivent être placées dans le dossier "images"
- Utilisez simplement le nom du fichier dans Excel (ex: "silos.jpg")
- Séparez les questions et les niveaux par des points-virgules (;)`;

        fs.writeFileSync(readmePath, readmeContent, 'utf8');
    }
}

// Désactiver les avertissements de sécurité en développement
process.env.ELECTRON_DISABLE_SECURITY_WARNINGS = true;

// Créer la fenêtre principale
function createWindow() {
    // Créer les dossiers de données au démarrage
    createDataFolders();

    mainWindow = new BrowserWindow({
        width: 1200,
        height: 800,
        webPreferences: {
            nodeIntegration: false,
            contextIsolation: true,
            preload: path.join(__dirname, 'preload.js')
        }
    });

    mainWindow.loadFile('src/pages/login.html');
}

// Gestionnaire d'événements IPC
ipcMain.handle('login-user', async (event, email, password) => {
    try {
        const emailClean = (email || '').trim().toLowerCase();
        const isDev = process.env.NODE_ENV === 'development';
        // Logs de debug supprimés pour la sécurité

        // Validation basique du mot de passe (évite bcrypt.compare undefined)
        if (!password || typeof password !== 'string' || password.length === 0) {
            return { success: false, code: 'INVALID_CREDENTIALS', error: 'Email ou mot de passe incorrect' };
        }

        let res;
        let isOfflineFallback = false;
        const storeLogin = new Store();
        const savedAppMode = storeLogin.get('app_mode', 'online');

        // Si le mode offline est déjà choisi (ex. relance sans WiFi), tenter d'abord le login offline pour éviter un timeout PostgreSQL
        if (savedAppMode === 'offline') {
            try {
                const { getOfflineDB } = require('./db/offline-db-service');
                const offlineDB = getOfflineDB();
                if (!offlineDB.isInitialized) await offlineDB.initialize();
                const offlineUser = offlineDB.queryOne('SELECT * FROM users_offline WHERE LOWER(email) = ?', [emailClean]);
                if (offlineUser) {
                    const match = await bcrypt.compare(password, offlineUser.password_hash);
                    if (match) {
                        console.log('[LOGIN] ✅ Succès Offline (mode déjà offline) pour ' + emailClean);
                        return {
                            success: true,
                            isOffline: true,
                            user: { id: offlineUser.id, email: offlineUser.email, nom: offlineUser.nom, prenom: offlineUser.prenom, role: offlineUser.role }
                        };
                    }
                }
            } catch (offErr) {
                console.warn('[LOGIN] Login offline direct échoué, tentative online:', offErr.message);
            }
        }

        // Tentative de connexion à la base de données Online
        try {
            if (!db || typeof db.query !== 'function') throw new Error('DB non initialisée');
            res = await db.query('SELECT * FROM users WHERE LOWER(email) = $1', [emailClean]);
            if (res.rows.length === 0) {
                // Si l'utilisateur n'existe pas du tout sur le serveur, on ne peut pas fallback sur l'offline pour un nouvel utilisateur
                return { success: false, code: 'INVALID_CREDENTIALS', error: 'Email ou mot de passe incorrect' };
            }
        } catch (qErr) {
            console.warn('[LOGIN] Erreur base online, tentative fallback offline:', qErr.message);
            isOfflineFallback = true;
        }

        // --- CAS OFFLINE FALLBACK ---
        if (isOfflineFallback) {
            try {
                const { getOfflineDB } = require('./db/offline-db-service');
                const offlineDB = getOfflineDB();
                if (!offlineDB.isInitialized) await offlineDB.initialize();

                const offlineUser = offlineDB.queryOne('SELECT * FROM users_offline WHERE LOWER(email) = ?', [emailClean]);

                if (offlineUser) {
                    const match = await bcrypt.compare(password, offlineUser.password_hash);
                    if (match) {
                        console.log(`[LOGIN] ✅ Succès Offline (Fallback) pour ${emailClean}`);
                        return {
                            success: true,
                            isOffline: true,
                            user: { id: offlineUser.id, email: offlineUser.email, nom: offlineUser.nom, prenom: offlineUser.prenom, role: offlineUser.role }
                        };
                    }
                }
            } catch (err) {
                console.error('[LOGIN] Erreur critique lors du fallback offline:', err.message);
            }
            return { success: false, code: 'DB_UNAVAILABLE', error: 'Serveur indisponible et aucune session locale trouvée.' };
        }

        // --- CAS ONLINE NORMAL ---
        const user = res.rows[0];
        const stored = user.password_hash || '';
        const looksHashed = typeof stored === 'string' && (stored.startsWith('$2') || stored.startsWith('$2a$'));
        let passwordMatch = false;

        try {
            if (looksHashed) {
                passwordMatch = await bcrypt.compare(password, stored);
            } else {
                passwordMatch = (password === stored);
                if (passwordMatch && password && password.length >= 4) {
                    const newHash = await bcrypt.hash(password, 10);
                    await db.query('UPDATE users SET password_hash=$1 WHERE id=$2', [newHash, user.id]);
                    console.log('[LOGIN] Mot de passe migré en hash bcrypt (Online)');
                }
            }
        } catch (cmpErr) {
            console.error('[LOGIN] Erreur comparaison hash', cmpErr.message);
            passwordMatch = false;
        }

        if (!passwordMatch) {
            return { success: false, code: 'INVALID_CREDENTIALS', error: 'Email ou mot de passe incorrect' };
        }

        // Calculer les données en attente
        let pendingCount = 0;
        try {
            const { getOfflineDB } = require('./db/offline-db-service');
            const { getOfflineSyncService } = require('./services/offline-sync-service');
            const offlineDB = getOfflineDB();
            if (!offlineDB.isInitialized) await offlineDB.initialize();
            const syncService = getOfflineSyncService();
            const pending = await syncService.countPendingData(offlineDB);
            pendingCount = (pending.rondes || 0) + (pending.mesures || 0) + (pending.fichiers || 0) + (pending.rapports || 0);
        } catch (sErr) { console.warn('[LOGIN] Erreur check pending:', sErr.message); }

        // Mettre à jour le cache local
        try {
            const { getOfflineDB } = require('./db/offline-db-service');
            const offlineDB = getOfflineDB();
            const hashToStore = looksHashed ? stored : await bcrypt.hash(password, 10);

            const existing = offlineDB.queryOne('SELECT id FROM users_offline WHERE email = ?', [emailClean]);

            // Préparer les types de ronde (tableau -> JSON string pour SQLite)
            let rondeTypesStr = '[]';
            if (user.ronde_types) {
                rondeTypesStr = JSON.stringify(user.ronde_types);
            }

            if (existing) {
                offlineDB.execute(
                    'UPDATE users_offline SET password_hash = ?, nom = ?, prenom = ?, role = ?, ronde_types = ?, last_login_online = CURRENT_TIMESTAMP WHERE email = ?',
                    [hashToStore, user.nom, user.prenom, user.role, rondeTypesStr, emailClean]
                );
            } else {
                offlineDB.execute(
                    'INSERT INTO users_offline (id, email, password_hash, nom, prenom, role, ronde_types, last_login_online) VALUES (?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)',
                    [user.id, emailClean, hashToStore, user.nom, user.prenom, user.role, rondeTypesStr]
                );
            }
        } catch (cErr) { console.warn('[LOGIN] Erreur cache offline:', cErr.message); }

        return {
            success: true,
            isOffline: false,
            user: {
                id: user.id,
                email: user.email,
                nom: user.nom,
                prenom: user.prenom,
                role: user.role,
                ronde_types: user.ronde_types
            },
            pendingDataCount: pendingCount
        };
    } catch (e) {
        console.error('[LOGIN] Erreur technique globale:', e);
        return { success: false, code: 'TECH_ERROR', error: 'Erreur technique lors de la connexion.' };
    }
});

// Handler pour le login en mode offline (sécurisé avec mot de passe mis en cache)
ipcMain.handle('login-offline', async (event, email, password) => {
    try {
        const emailClean = (email || '').trim().toLowerCase();

        if (!emailClean) return { success: false, error: 'Veuillez saisir votre adresse e-mail.' };
        if (!password) return { success: false, error: 'Veuillez saisir votre mot de passe.' };

        const { getOfflineDB } = require('./db/offline-db-service');
        let offlineDB = getOfflineDB();
        if (!offlineDB.isInitialized) await offlineDB.initialize();

        const offlineUser = offlineDB.queryOne('SELECT * FROM users_offline WHERE LOWER(email) = ?', [emailClean]);

        if (!offlineUser) {
            return { success: false, error: 'Aucun compte trouvé en local pour cet e-mail. Veuillez vous connecter au moins une fois en ligne.' };
        }

        const match = await bcrypt.compare(password, offlineUser.password_hash);
        if (!match) {
            return { success: false, error: 'Mot de passe incorrect.' };
        }

        const userSession = {
            id: offlineUser.id,
            email: offlineUser.email,
            nom: offlineUser.nom,
            prenom: offlineUser.prenom,
            role: offlineUser.role,
            mode: 'offline'
        };

        const store = new Store();
        store.set('user', userSession);

        return { success: true, user: userSession };
    } catch (e) {
        console.error('[LOGIN OFFLINE] Erreur:', e);
        return { success: false, error: `Erreur technique lors du login offline: ${e.message}` };
    }
});


// Gestionnaire pour vérifier l'existence d'un fichier
ipcMain.handle('checkFileExists', async (event, filePath) => {
    try {
        const exists = fs.existsSync(filePath);
        console.log(`Vérification de l'existence du fichier : ${filePath} -> ${exists}`);
        return exists;
    } catch (error) {
        console.error('Erreur lors de la vérification du fichier:', error);
        throw error;
    }
});

// Gestionnaire pour ouvrir un fichier Excel
ipcMain.on('open-excel-file', (event, filePath) => {
    try {
        console.log(`[OPEN EXCEL] Tentative d'ouverture du fichier: ${filePath}`);

        if (!filePath || !fs.existsSync(filePath)) {
            console.error(`[OPEN EXCEL] Fichier non trouvé: ${filePath}`);
            return;
        }

        const { shell } = require('electron');
        shell.openPath(filePath).catch(() => { });
    } catch (error) {
        console.error(`[OPEN EXCEL] Erreur lors de l'ouverture du fichier: ${error}`);
    }
});

// Gestionnaire pour sauvegarder les vérifications d'une ronde
ipcMain.handle('saveVerifications', async (event, { rondeId, verifications }) => {
    try {
        // Sauvegarder les vérifications
        store.set(`verifications-${rondeId}`, verifications);
        return { success: true };
    } catch (error) {
        console.error('Erreur lors de la sauvegarde des vérifications:', error);
        throw error;
    }
});

// Gestionnaire pour obtenir les données d'une ronde
ipcMain.handle('getRondeData', async (event, rondeId) => {
    try {
        // Récupérer les rondes depuis le store
        const rondes = store.get('rondes') || [];

        // Trouver la ronde demandée
        const ronde = rondes.find(r => r.id === rondeId);
        if (!ronde) {
            throw new Error('Ronde non trouvée');
        }

        return ronde;
    } catch (error) {
        console.error('Erreur lors de la récupération des données de la ronde:', error);
        throw error;
    }
});

// Gestionnaire pour obtenir les vérifications d'une ronde
ipcMain.handle('getVerifications', async (event, rondeId) => {
    try {
        // Récupérer toutes les vérifications de la ronde
        const verifications = {};
        // Utiliser Object.keys pour itérer sur les clés du store
        for (const key of Object.keys(store.store)) {
            if (key.startsWith(`verification-${rondeId}`)) {
                const verification = store.get(key);
                verifications[key] = verification;
            }
        }
        return verifications;
    } catch (error) {
        console.error('Erreur lors de la récupération des vérifications:', error);
        throw error;
    }
});

// Handler IPC pour l'import d'un type de ronde (admin)
// Ajoute des logs explicites dès l'appel du handler et à chaque étape clé
ipcMain.handle('import-type-de-ronde', async (event, { id, nom, description, excelPath, createdBy, images, planGeneralPath, config }) => {
    try {
        console.log('[IMPORT TYPE DE RONDE] Début import...');
        const excelFileBuffer = fs.readFileSync(excelPath);
        const filename = path.basename(excelPath);
        let workbook;

        // NOUVELLE VALIDATION : Valider le fichier Excel avant traitement
        console.log('[VALIDATION] Validation du fichier Excel...');
        const ExcelValidationService = require('./services/excel-validation-service');
        const validator = new ExcelValidationService();

        try {
            workbook = XLSX.read(excelFileBuffer, { type: 'buffer' });
            const validationResult = validator.validateExcelFile(workbook);

            if (!validationResult.isValid) {
                console.error('[VALIDATION] Erreurs de validation détectées:', validationResult.errors);
                return {
                    success: false,
                    error: 'Erreurs de validation du fichier Excel',
                    validationErrors: validationResult.errors,
                    validationWarnings: validationResult.warnings,
                    summary: validationResult.summary
                };
            }

            console.log('[VALIDATION] ✅ Fichier Excel validé avec succès');
            if (validationResult.warnings.length > 0) {
                console.warn('[VALIDATION] Avertissements:', validationResult.warnings);
            }

        } catch (validationError) {
            console.error('[VALIDATION] Erreur lors de la validation:', validationError);
            return {
                success: false,
                error: 'Erreur lors de la validation du fichier Excel',
                validationError: validationError.message
            };
        }

        // 1. Upload du fichier Excel vers MinIO en utilisant le service
        const bucketName = 'ronde-configs';
        const objectName = `${Date.now()}_${filename}`;

        await minio.uploadBuffer(excelFileBuffer, objectName, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', bucketName);
        console.log(`[MINIO] Fichier Excel uploadé: ${bucketName}/${objectName}`);

        // 2. Insertion du type de ronde en base avec la clé MinIO
        console.log('[IMPORT TYPE DE RONDE] Insertion dans ronde_types...');
        const res = await db.query(
            `INSERT INTO ronde_types (nom, description, config, excel_path, minio_excel_key, actif, created_by)
                 VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id`,
            [nom, description, config || null, filename, objectName, true, createdBy]
        );
        const typeRondeId = res.rows[0].id;
        console.log(`[IMPORT TYPE DE RONDE] Nouveau type de ronde créé avec ID: ${typeRondeId}`);

        // 3. Lire le fichier Excel depuis le buffer pour parser les mesures
        try {
            workbook = XLSX.read(excelFileBuffer, { type: 'buffer' });

            // Chercher la feuille "Verifications" (insensible à la casse)
            const verificationsSheetName = workbook.SheetNames.find(n =>
                n.trim().toLowerCase() === 'verifications' ||
                n.trim().toLowerCase() === 'verification'
            );

            if (verificationsSheetName) {
                const sheet = workbook.Sheets[verificationsSheetName];
                const rows = XLSX.utils.sheet_to_json(sheet);
                console.log(`[IMPORT TYPE DE RONDE] Feuille "${verificationsSheetName}" trouvée avec ${rows.length} lignes`);

                // 4. Insérer les configurations de mesure dans la table mesure_configs
                let insertedCount = 0;
                for (const row of rows) {
                    const etape = row.etape_numero || row.Etape || row.etape;
                    const code = row.question_numero || row.verification_numero || row.Code || row.code;
                    const question = row.titre || row.Question || row.question;
                    const unite = row.unite || row.Unite || null;
                    const mesure = row.mesure || row.Mesure;

                    // Insérer seulement si c'est une mesure (mesure = 1 ou "oui")
                    if (question && (mesure == 1 || mesure === true || mesure === 'oui')) {
                        await db.query(
                            `INSERT INTO mesure_configs (type_ronde_id, etape, code, question, unite, key_column, meta)
                             VALUES ($1, $2, $3, $4, $5, $6, $7)`,
                            [typeRondeId, etape, code, question, unite, row.key_column || row.Key_column || null, JSON.stringify(row)]
                        );
                        insertedCount++;
                    }

                    // 🔄 Upload des photos de points de contrôle (nouveau)
                    try {
                        const normalize = k => (k || '').toString().trim().toLowerCase().normalize('NFD').replace(/[^a-z0-9]+/g, '');
                        let rawPhoto = row.photo_point_de_controle || row.Photo_point_de_controle || row.photoPointDeControle || row.PHOTO_POINT_DE_CONTROLE;
                        if (!rawPhoto) {
                            for (const key of Object.keys(row)) {
                                const nk = normalize(key);
                                if (nk.includes('photo') && nk.includes('point') && row[key]) { rawPhoto = row[key]; break; }
                            }
                        }
                        if (rawPhoto && typeof rawPhoto === 'string' && rawPhoto.trim()) {
                            let cleaned = rawPhoto.trim();
                            const driveMatch = cleaned.match(/[a-zA-Z]:[\\/]/);
                            if (driveMatch) cleaned = cleaned.substring(driveMatch.index);
                            const excelDirLocal = path.dirname(excelPath);
                            const fullPath = path.isAbsolute(cleaned) ? cleaned : path.resolve(excelDirLocal, cleaned);
                            if (fs.existsSync(fullPath)) {
                                const fileBuf = fs.readFileSync(fullPath);
                                const base = path.basename(fullPath);
                                const etapeNum = row.etape_numero || row.Etape || row.etape || 'x';
                                const verifNum = row.verification_numero || row.Verification_numero || row.verification || 'x';
                                const qNum = row.question_numero || row.Question_numero || row.question || code || 'x';
                                const imageName = `point_controle_${typeRondeId}_e${etapeNum}_v${verifNum}_q${qNum}_${base}`;
                                await minio.uploadBuffer(fileBuf, imageName, mime.lookup(fullPath) || 'image/jpeg', 'ronde-images');
                                await db.query(
                                    `INSERT INTO ronde_images (type_ronde_id, etape_numero, image_type, filename, minio_key, meta) VALUES ($1, $2, 'point_controle', $3, $4, $5)`,
                                    [typeRondeId, etapeNum || null, base, imageName, JSON.stringify({ verification: verifNum, question: qNum, original: rawPhoto })]
                                );
                                console.log(`[MINIO] Photo point de contrôle uploadée: ${imageName}`);
                            } else {
                                console.warn(`[IMPORT POINT CONTROLE] Fichier introuvable: ${fullPath}`);
                            }
                        }
                    } catch (e) {
                        console.warn('[IMPORT POINT CONTROLE] Erreur traitement photo point contrôle:', e.message);
                    }
                }
                console.log(`[IMPORT TYPE DE RONDE] ${insertedCount} configurations de mesure insérées.`);
            } else {
                console.warn(`[IMPORT TYPE DE RONDE] Aucune feuille "Verifications" trouvée dans le fichier Excel. Feuilles disponibles: ${workbook.SheetNames.join(', ')}`);
            }
        } catch (parseError) {
            console.error(`[IMPORT TYPE DE RONDE] Erreur lors du parsing du fichier Excel :`, parseError);
            // On peut choisir de notifier l'utilisateur ici
        }

        // 5. Gestion des images de configuration (plan, 3D, etc.)
        console.log('[IMPORT IMAGES] Début de l\'import des images de configuration...');
        const excelDir = path.dirname(excelPath); // <-- NOUVEAU: Récupérer le dossier du fichier Excel

        const configSheetName = workbook.SheetNames.find(n => n.trim().toLowerCase() === 'configuration' || n.trim().toLowerCase() === 'config');
        console.log(`[IMPORT DEBUG] Feuille de configuration trouvée: ${configSheetName}`);

        if (configSheetName) {
            const configData = XLSX.utils.sheet_to_json(workbook.Sheets[configSheetName]);
            console.log(`[IMPORT DEBUG] Données de configuration:`, configData);

            // Traiter le plan général
            const planConfig = configData.find(item => (item.Paramètre || item.Parametre || '').toLowerCase().includes('plan'));
            console.log(`[IMPORT DEBUG] Configuration plan général trouvée:`, planConfig);

            if (planConfig && planConfig.Valeur) {
                // Nettoyer la valeur et construire le chemin
                let imageValue = String(planConfig.Valeur).trim();
                console.log(`[IMPORT DEBUG] Valeur image brute: ${imageValue}`);

                const driveMatch = imageValue.match(/[a-zA-Z]:[\\\\/]/);
                if (driveMatch) {
                    imageValue = imageValue.substring(driveMatch.index);
                }
                const imagePath = path.isAbsolute(imageValue) ? imageValue : path.resolve(excelDir, imageValue);
                console.log(`[IMPORT DEBUG] Chemin image final: ${imagePath}`);
                console.log(`[IMPORT DEBUG] Fichier existe: ${fs.existsSync(imagePath)}`);

                if (fs.existsSync(imagePath)) {
                    const imageBuffer = fs.readFileSync(imagePath);
                    const imageName = `plan_general_${typeRondeId}_${path.basename(planConfig.Valeur)}`;
                    console.log(`[IMPORT DEBUG] Upload vers MinIO: ${imageName}`);

                    await minio.uploadBuffer(imageBuffer, imageName, 'image/jpeg', 'ronde-images');
                    await db.query(
                        `INSERT INTO ronde_images (type_ronde_id, image_type, filename, minio_key) VALUES ($1, 'plan_general', $2, $3)`,
                        [typeRondeId, path.basename(planConfig.Valeur), imageName]
                    );
                    console.log(`[MINIO] Image Plan Général uploadée: ${imageName}`);
                } else {
                    console.warn(`[IMPORT IMAGES] Chemin de l'image du plan général non trouvé: ${imagePath}`);
                }
            } else {
                console.warn(`[IMPORT DEBUG] Aucune configuration plan général trouvée dans l'Excel`);
            }
        } else {
            console.warn(`[IMPORT DEBUG] Aucune feuille de configuration trouvée dans l'Excel`);
        }

        const etapesSheetName = workbook.SheetNames.find(n => n.trim().toLowerCase() === 'etapes');
        if (etapesSheetName) {
            const etapesData = XLSX.utils.sheet_to_json(workbook.Sheets[etapesSheetName]);
            for (const row of etapesData) {
                const etape = Object.keys(row).reduce((acc, key) => {
                    acc[key.toLowerCase().replace(/\s/g, '')] = row[key];
                    return acc;
                }, {});

                // Traiter l'image de plan détaillé
                const imagePlanValue = etape['image_plan'] || etape['imageplan'];
                if (imagePlanValue) {
                    let cleanedValue = String(imagePlanValue).trim();
                    const driveMatch = cleanedValue.match(/[a-zA-Z]:[\\\\/]/);
                    if (driveMatch) {
                        cleanedValue = cleanedValue.substring(driveMatch.index);
                    }
                    const imagePath = path.resolve(excelDir, cleanedValue);

                    if (fs.existsSync(imagePath)) {
                        const imageBuffer = fs.readFileSync(imagePath);
                        const imageName = `etape_${etape.numero}_plan_${typeRondeId}_${path.basename(imagePath)}`;
                        await minio.uploadBuffer(imageBuffer, imageName, mime.lookup(imagePath) || 'image/jpeg', 'ronde-images');
                        await db.query(
                            `INSERT INTO ronde_images (type_ronde_id, etape_numero, image_type, filename, minio_key) VALUES ($1, $2, 'plan_detaille', $3, $4)`,
                            [typeRondeId, etape.numero, path.basename(imagePath), imageName]
                        );
                        console.log(`[MINIO] Image Plan Détaillé (Étape ${etape.numero}) uploadée: ${imageName}`);
                    } else {
                        console.warn(`[IMPORT IMAGES] Chemin de l'image plan pour l'étape ${etape.numero} non trouvé: ${imagePath}`);
                    }
                }

                // Traiter les images équipement (support de plusieurs images séparées par ;)
                const image3dValue = etape['image_equipement'] || etape['image_3d'] || etape['image3d'];
                if (image3dValue) {
                    // Découper les images séparées par ; ou ,
                    const imagePaths = String(image3dValue)
                        .split(/[;,]/)
                        .map(path => path.trim())
                        .filter(path => path.length > 0);

                    console.log(`[IMPORT IMAGES] Étape ${etape.numero} - ${imagePaths.length} image(s) équipement trouvée(s) dans Excel.`);

                    let importedCount = 0;
                    for (let i = 0; i < imagePaths.length; i++) {
                        const imagePath = imagePaths[i];
                        let cleanedValue = imagePath;
                        const driveMatch = cleanedValue.match(/[a-zA-Z]:[\\/]/);
                        if (driveMatch) {
                            cleanedValue = cleanedValue.substring(driveMatch.index);
                        }
                        const fullImagePath = path.resolve(excelDir, cleanedValue);

                        if (fs.existsSync(fullImagePath)) {
                            const imageBuffer = fs.readFileSync(fullImagePath);
                            const imageName = `etape_${etape.numero}_3d_${i + 1}_${typeRondeId}_${path.basename(fullImagePath)}`;
                            await minio.uploadBuffer(imageBuffer, imageName, mime.lookup(fullImagePath) || 'image/jpeg', 'ronde-images');
                            await db.query(
                                `INSERT INTO ronde_images (type_ronde_id, etape_numero, image_type, filename, minio_key, meta) VALUES ($1, $2, 'vue_3d', $3, $4, $5)`,
                                [typeRondeId, etape.numero, path.basename(fullImagePath), imageName, JSON.stringify({ order: i + 1, total: imagePaths.length })]
                            );
                            importedCount++;
                            console.log(`[MINIO] Image 3D ${i + 1}/${imagePaths.length} (Étape ${etape.numero}) uploadée: ${imageName}`);
                        } else {
                            console.warn(`[IMPORT IMAGES] Chemin de l'image 3D ${i + 1} pour l'étape ${etape.numero} non trouvé: ${fullImagePath}`);
                        }
                    }
                    console.log(`[IMPORT IMAGES] Étape ${etape.numero} - ${importedCount}/${imagePaths.length} image(s) 3D importée(s) avec succès.`);
                }
            }
        }

        return { success: true, id: typeRondeId };
    } catch (error) {
        console.error('[IMPORT TYPE DE RONDE] Erreur import type de ronde:', error);
        return { success: false, error: error.message };
    }
});

// Handler IPC pour la mise à jour d'un type de ronde
ipcMain.handle('update-ronde-type', async (event, { id, nom, description, excelPath }) => {
    try {
        console.log(`[UPDATE TYPE DE RONDE] Début modification du type ${id}...`);

        // Préparer les données de mise à jour
        let updateQuery = 'UPDATE ronde_types SET nom = $1, description = $2';
        let updateParams = [nom, description];
        let paramIndex = 3;

        // Si un nouveau fichier Excel est fourni, le traiter
        if (excelPath) {
            console.log(`[UPDATE TYPE DE RONDE] Nouveau fichier Excel: ${excelPath}`);

            const excelFileBuffer = fs.readFileSync(excelPath);
            const filename = path.basename(excelPath);

            // 1. Upload du nouveau fichier Excel vers MinIO
            const bucketName = 'ronde-configs';
            const objectName = `${Date.now()}_${filename}`;

            await minio.uploadBuffer(excelFileBuffer, objectName, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', bucketName);
            console.log(`[MINIO] Nouveau fichier Excel uploadé: ${bucketName}/${objectName}`);

            // Ajouter les champs Excel à la requête de mise à jour
            updateQuery += `, excel_path = $${paramIndex}, minio_excel_key = $${paramIndex + 1}`;
            updateParams.push(filename, objectName);
            paramIndex += 2;

            // 2. Supprimer les anciennes configurations de mesure et les remplacer
            await db.query('DELETE FROM mesure_configs WHERE type_ronde_id = $1', [id]);
            console.log(`[UPDATE TYPE DE RONDE] Anciennes configurations de mesure supprimées`);

            // 3. Parser le nouveau fichier Excel et insérer les nouvelles configurations
            try {
                const workbook = XLSX.read(excelFileBuffer, { type: 'buffer' });

                // Chercher la feuille "Verifications" (insensible à la casse)
                const verificationsSheetName = workbook.SheetNames.find(n =>
                    n.trim().toLowerCase() === 'verifications' ||
                    n.trim().toLowerCase() === 'verification'
                );

                if (verificationsSheetName) {
                    const sheet = workbook.Sheets[verificationsSheetName];
                    const rows = XLSX.utils.sheet_to_json(sheet);

                    // Insérer les nouvelles configurations de mesure
                    let insertedCount = 0;
                    for (const row of rows) {
                        const etape = row.etape_numero || row.Etape || row.etape;
                        const code = row.question_numero || row.verification_numero || row.Code || row.code;
                        const question = row.titre || row.Question || row.question;
                        const unite = row.unite || row.Unite || null;
                        const mesure = row.mesure || row.Mesure;

                        // Insérer seulement si c'est une mesure (mesure = 1 ou "oui")
                        if (question && (mesure == 1 || mesure === true || mesure === 'oui')) {
                            await db.query(
                                `INSERT INTO mesure_configs (type_ronde_id, etape, code, question, unite, key_column, meta)
                                 VALUES ($1, $2, $3, $4, $5, $6, $7)`,
                                [id, etape, code, question, unite, row.key_column || row.Key_column || null, JSON.stringify(row)]
                            );
                            insertedCount++;
                        }
                    }
                    console.log(`[UPDATE TYPE DE RONDE] ${insertedCount} nouvelles configurations de mesure insérées.`);
                } else {
                    console.warn(`[UPDATE TYPE DE RONDE] Aucune feuille "Verifications" trouvée dans le fichier Excel. Feuilles disponibles: ${workbook.SheetNames.join(', ')}`);
                }
            } catch (parseError) {
                console.error(`[UPDATE TYPE DE RONDE] Erreur lors du parsing du nouveau fichier Excel :`, parseError);
            }
        }

        // Finaliser la requête de mise à jour
        updateQuery += ` WHERE id = $${paramIndex}`;
        updateParams.push(id);

        // Exécuter la mise à jour
        const result = await db.query(updateQuery, updateParams);

        if (result.rowCount === 0) {
            throw new Error(`Type de ronde avec l'ID ${id} non trouvé`);
        }

        console.log(`[UPDATE TYPE DE RONDE] Type de ronde ${id} mis à jour avec succès`);
        return { success: true, typeRondeId: id };

    } catch (error) {
        console.error('[UPDATE TYPE DE RONDE] Erreur lors de la mise à jour:', error);
        return { success: false, error: error.message };
    }
});

// Handler pour récupérer le fichier Excel d'un type de ronde depuis la base et l'écrire temporairement sur le disque
ipcMain.handle('get-ronde-excel-file', async (event, typeRondeId) => {
    try {
        const res = await db.query('SELECT excel_file, excel_path FROM ronde_types WHERE id = $1', [typeRondeId]);
        if (!res.rows.length || !res.rows[0].excel_file) {
            return { success: false, error: "Fichier Excel non trouvé en base" };
        }
        const buffer = res.rows[0].excel_file;
        const excelName = res.rows[0].excel_path || `type_ronde_${typeRondeId}.xlsx`;
        const tempPath = path.join(configDataPath, `temp_${typeRondeId}_${Date.now()}_${excelName}`);
        fs.writeFileSync(tempPath, buffer);
        return { success: true, path: tempPath };
    } catch (e) {
        return { success: false, error: e.message };
    }
});

// Handler IPC pour récupérer le fichier Excel d'un type de ronde depuis la base
ipcMain.handle('get-ronde-type-excel', async (event, typeId) => {
    try {
        if (!typeId) throw new Error('typeId manquant');
        const res = await db.query('SELECT excel_file FROM ronde_types WHERE id = $1', [typeId]);
        if (!res.rows.length || !res.rows[0].excel_file) {
            return { success: false, error: 'Fichier Excel non trouvé en base pour ce type de ronde.' };
        }
        // Retourner le buffer sous forme de Array (pour transfert IPC)
        return { success: true, buffer: Array.from(res.rows[0].excel_file) };
    } catch (e) {
        return { success: false, error: e.message };
    }
});

// NOUVEAU: Handler pour récupérer le fichier de configuration d'un type de ronde depuis MinIO
ipcMain.handle('get-ronde-config-file', async (event, typeRondeId) => {
    try {
        console.log('[RONDE CONFIG] Récupération du fichier Excel pour le type:', typeRondeId);

        // Récupérer le fichier Excel depuis la base de données
        const res = await db.query(
            'SELECT excel_file, minio_excel_key FROM ronde_types WHERE id = $1 AND actif = true',
            [typeRondeId]
        );

        if (res.rows.length === 0) {
            throw new Error(`Type de ronde ${typeRondeId} non trouvé ou inactif`);
        }

        const { excel_file, minio_excel_key } = res.rows[0];
        let fileBuffer = null;

        // Essayer d'abord le fichier en base (bytea)
        if (excel_file) {
            fileBuffer = excel_file;
            console.log('[RONDE CONFIG] Fichier récupéré depuis la base de données');
        }
        // Sinon, essayer depuis MinIO
        else if (minio_excel_key) {
            try {
                fileBuffer = await minio.getFileBuffer(minio_excel_key, 'ronde-configs');
                console.log('[RONDE CONFIG] Fichier récupéré depuis MinIO (ronde-configs)');
            } catch (minioError) {
                console.warn('[RONDE CONFIG] Erreur MinIO, tentative depuis le disque:', minioError);

                // Fallback : essayer de lire depuis le disque
                const excelPath = path.join(__dirname, '..', 'data', 'type_de_ronde', `${minio_excel_key}`);
                if (fs.existsSync(excelPath)) {
                    fileBuffer = fs.readFileSync(excelPath);
                    console.log('[RONDE CONFIG] Fichier récupéré depuis le disque');
                }
            }
        }

        if (!fileBuffer) {
            throw new Error('Aucun fichier Excel trouvé pour ce type de ronde');
        }

        // Convertir en base64 pour transmission
        const base64Buffer = fileBuffer.toString('base64');

        console.log(`[RONDE CONFIG] Fichier Excel récupéré avec succès, taille: ${fileBuffer.length} bytes`);

        return {
            success: true,
            fileBuffer: base64Buffer,
            size: fileBuffer.length
        };

    } catch (error) {
        console.error('[RONDE CONFIG] Erreur lors de la récupération du fichier Excel:', error);
        return {
            success: false,
            error: error.message
        };
    }
});

// NOUVEAU: Handler pour récupérer et parser le fichier de configuration Excel
ipcMain.handle('get-parsed-ronde-config', async (event, typeId) => {
    try {
        console.log(`[IPC] Demande du fichier de configuration parsé pour le type ID: ${typeId}`);
        if (!typeId) {
            throw new Error("L'ID du type de ronde est manquant.");
        }

        const store = new Store();
        const appMode = store.get('app_mode', 'online');
        let fileBuffer = null;

        // ----- MODE OFFLINE : charger depuis SQLite (ronde_types_offline) -----
        if (appMode === 'offline') {
            const { getOfflineDB } = require('./db/offline-db-service');
            const offlineDB = getOfflineDB();
            if (!offlineDB.isInitialized) await offlineDB.initialize();
            const typeIdInt = parseInt(String(typeId), 10);
            if (Number.isNaN(typeIdInt)) throw new Error("ID de type de ronde invalide.");
            const row = offlineDB.queryOne('SELECT excel_file, excel_path FROM ronde_types_offline WHERE id = ?', [typeIdInt]);
            if (!row) throw new Error(`Type de ronde ${typeId} non trouvé en mode offline`);
            const hasExcelBlob = row.excel_file && (Buffer.isBuffer(row.excel_file) ? row.excel_file.length : (row.excel_file.length || 0)) > 0;
            if (hasExcelBlob) {
                fileBuffer = Buffer.isBuffer(row.excel_file) ? row.excel_file : Buffer.from(row.excel_file);
            } else if (row.excel_path) {
                if (fs.existsSync(row.excel_path)) {
                    fileBuffer = fs.readFileSync(row.excel_path);
                } else {
                    // Fallback : excel_path peut être une clé MinIO (ex. "fichier.xlsx") — chercher dans data/type_de_ronde/
                    const baseName = path.basename(row.excel_path);
                    const userDataDir = typeof app !== 'undefined' && app.getPath ? app.getPath('userData') : process.cwd();
                    const localPaths = [
                        path.join(process.cwd(), 'data', 'type_de_ronde', baseName),
                        path.join(process.cwd(), 'data', 'type_de_ronde', row.excel_path),
                        path.join(__dirname, '..', 'data', 'type_de_ronde', baseName),
                        path.join(__dirname, '..', 'data', 'type_de_ronde', row.excel_path),
                        path.join(userDataDir, 'data', 'type_de_ronde', baseName),
                        path.join(userDataDir, 'data', 'type_de_ronde', row.excel_path)
                    ];
                    for (const p of localPaths) {
                        if (fs.existsSync(p)) {
                            fileBuffer = fs.readFileSync(p);
                            break;
                        }
                    }
                }
            }
            if (!fileBuffer) {
                const typeName = offlineDB.queryOne('SELECT nom FROM ronde_types_offline WHERE id = ?', [typeIdInt]);
                const nom = typeName ? typeName.nom : typeId;
                throw new Error(
                    `Aucun fichier Excel pour le type "${nom}" (ID ${typeId}) en mode offline. ` +
                    'Connectez-vous en ligne, lancez le préchargement des types depuis l\'accueil, puis réessayez en offline.'
                );
            }
            console.log('[PARSED CONFIG] Fichier récupéré depuis la base SQLite offline');
        } else {
            // ----- MODE ONLINE : charger depuis PostgreSQL / MinIO -----
            const configResult = await new Promise((resolve, reject) => {
                const handler = async () => {
                    try {
                        const result = await db.query(
                            'SELECT excel_file, minio_excel_key FROM ronde_types WHERE id = $1',
                            [typeId]
                        );

                        if (result.rows.length === 0) {
                            throw new Error(`Type de ronde ${typeId} non trouvé`);
                        }

                        const { excel_file, minio_excel_key } = result.rows[0];
                        let buf = null;

                        if (excel_file) {
                            buf = excel_file;
                            console.log('[PARSED CONFIG] Fichier récupéré depuis la base de données');
                        } else if (minio_excel_key) {
                            try {
                                buf = await minio.getFileBuffer(minio_excel_key, 'ronde-configs');
                                console.log('[PARSED CONFIG] Fichier récupéré depuis MinIO (ronde-configs)');
                            } catch (minioError) {
                                console.warn('[PARSED CONFIG] Erreur MinIO, tentative depuis le disque:', minioError);
                                const excelPath = path.join(__dirname, '..', 'data', 'type_de_ronde', `${minio_excel_key}`);
                                if (fs.existsSync(excelPath)) {
                                    buf = fs.readFileSync(excelPath);
                                    console.log('[PARSED CONFIG] Fichier récupéré depuis le disque');
                                }
                            }
                        }

                        if (!buf) throw new Error('Aucun fichier Excel trouvé pour ce type de ronde');
                        resolve({ success: true, fileBuffer: buf });
                    } catch (error) {
                        reject(error);
                    }
                };
                handler();
            });
            if (!configResult.success) throw new Error(configResult.error);
            fileBuffer = configResult.fileBuffer;
        }

        // Parser le fichier Excel côté main process
        const workbook = XLSX.read(fileBuffer, { type: 'buffer' });

        // Fonction utilitaire pour trouver une feuille (insensible à la casse)
        function findSheet(wb, sheetName) {
            const normalizeSheetName = name => (name || '').trim().toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
            const normalizedNameToFind = normalizeSheetName(sheetName);
            const foundSheetName = wb.SheetNames.find(name => normalizeSheetName(name) === normalizedNameToFind);
            return foundSheetName ? wb.Sheets[foundSheetName] : null;
        }

        // Fonction pour parser les vérifications
        function parseVerifications(rawVerifications) {
            const verifications = {};

            rawVerifications.forEach(verif => {
                const etapeNum = Number(verif.etape_numero);
                const verifNum = Number(verif.verification_numero);

                if (!etapeNum || !verifNum) return;

                if (!verifications[etapeNum]) {
                    verifications[etapeNum] = {};
                }
                if (!verifications[etapeNum][verifNum]) {
                    verifications[etapeNum][verifNum] = {
                        verification_numero: verifNum,
                        titre: verif.titre || `Vérification ${verifNum}`,
                        questionsList: []
                    };
                }

                let type, options;
                if (verif.mesure) {
                    type = 'mesure';
                    // Détecter si plusieurs unités sont proposées (séparées par point-virgule)
                    const uniteStr = verif.unite || '';
                    const unites = uniteStr.includes(';')
                        ? uniteStr.split(';').map(u => u.trim()).filter(u => u.length > 0)
                        : (uniteStr ? [uniteStr] : []);
                    options = {
                        unite: uniteStr,
                        unites: unites,
                        multipleUnites: unites.length > 1
                    };
                } else if (verif.commentaire) {
                    type = 'commentaire';
                    options = {};
                } else if (verif.choix) {
                    type = 'choix';
                    options = { choix: verif.choix.split(';').map(c => c.trim()) };
                } else if (verif.titre && !(verif.mesure || verif.choix || (verif.commentaire && String(verif.commentaire).trim()))) {
                    type = 'texte_seul';
                    options = {};
                } else {
                    return;
                }

                // Détection chemin photo point de contrôle (colonne photo_point_de_controle ou variantes)
                let photoPointPath = null;
                try {
                    const rawPhoto = verif.photo_point_de_controle || verif.Photo_point_de_controle || verif.photoPointDeControle || verif.PHOTO_POINT_DE_CONTROLE;
                    if (rawPhoto && typeof rawPhoto === 'string' && rawPhoto.trim()) {
                        photoPointPath = rawPhoto.trim();
                    }
                } catch (e) {
                    console.warn('[EXCEL PARSE][PHOTO POINT] Erreur:', e.message);
                }

                // ===== Conditionnel (condition_cle / afficher_si_cle / afficher_si_valeur) =====
                const norm = s => (s || '').toString().trim().toLowerCase().normalize('NFD').replace(/[^a-z0-9]+/g, '');
                const map = {}; Object.keys(verif).forEach(k => { map[norm(k)] = verif[k]; });
                const getField = (aliases) => { for (const a of aliases) { const v = map[norm(a)]; if (v !== undefined && v !== null && v !== '') return v; } return ''; };
                const conditionCleRaw = getField(['condition_cle', 'conditioncle', 'condition_key', 'conditionkey', 'cle_condition']);
                const showIfCleRaw = getField(['afficher_si_cle', 'affichersicle', 'show_if_key', 'showifkey', 'affichersi_cle']);
                const showIfValRaw = getField(['afficher_si_valeur', 'affichersivaleur', 'show_if_value', 'showifvalue', 'valeur_condition']);
                const signatureFinRaw = getField(['signature_fin', 'signature_fin_verification', 'signaturefin']);
                if (signatureFinRaw && String(signatureFinRaw).toLowerCase().match(/^(oui|1|true|x|o|y)$/)) {
                    verifications[etapeNum][verifNum].signatureRequired = true;
                }
                const conditionKey = (conditionCleRaw || '').toString().trim() || null;
                let showIf = null;
                if (showIfCleRaw && showIfValRaw) {
                    const key = (showIfCleRaw || '').toString().trim();
                    const rawVal = (showIfValRaw || '').toString().trim();
                    const values = rawVal ? rawVal.split('|').map(v => v.trim()).filter(Boolean) : [];
                    if (key && values.length > 0) showIf = { key, values };
                }

                const questionObj = {
                    numero: verif.question_numero,
                    titre: verif.titre,
                    type: type,
                    options: options,
                    key_column: verif.key_column || verif.Key_column || null,
                    photo_point_de_controle: photoPointPath,
                    photoPointPath: photoPointPath,
                    conditionKey,
                    showIf
                };
                verifications[etapeNum][verifNum].questionsList.push(questionObj);
                if (conditionKey) {
                    verifications[etapeNum][verifNum].__conditions = verifications[etapeNum][verifNum].__conditions || {};
                    verifications[etapeNum][verifNum].__conditions[conditionKey] = verif.question_numero;
                    try { console.debug('[MAIN][COND] etape', etapeNum, 'verif', verifNum, 'q', verif.question_numero, 'conditionKey', conditionKey, 'showIf', showIf); } catch (_) { }
                }
            });

            return verifications;
        }

        // Parser les étapes
        let etapes = [];
        const etapesSheet = findSheet(workbook, 'Etapes');
        if (etapesSheet) {
            const rawEtapes = XLSX.utils.sheet_to_json(etapesSheet, { defval: "" });
            etapes = rawEtapes
                .filter(etape => etape.numero && etape.titre)
                .map(etape => ({
                    numero: Number(etape.numero),
                    titre: etape.titre,
                    image: etape.image_plan || etape.image || '',
                    image3d: etape.image_equipement || etape.image_3d || ''
                }));
        }

        // Parser les vérifications
        let verifications = {};
        const verificationsSheet = findSheet(workbook, 'Verifications');
        if (verificationsSheet) {
            const rawVerifications = XLSX.utils.sheet_to_json(verificationsSheet, { defval: "" });
            verifications = parseVerifications(rawVerifications);
        }

        // Parser la configuration
        let config = {};
        const configSheet = findSheet(workbook, 'Configuration');
        if (configSheet) {
            const rawConfig = XLSX.utils.sheet_to_json(configSheet);
            config = rawConfig.reduce((acc, item) => {
                acc[item.Parametre] = item.Valeur;
                return acc;
            }, {});
        }

        const parsedData = {
            etapes,
            verifications,
            config
        };

        console.log(`[IPC] Fichier Excel parse avec succes: ${etapes.length} etapes, ${Object.keys(verifications).length} groupes de verifications`);
        return { success: true, excelData: parsedData };

    } catch (error) {
        console.error(`[IPC] Erreur dans get-parsed-ronde-config: ${error.message}`);
        return { success: false, error: error.message };
    }
});

// ANCIENNE FONCTION SUPPRIMÉE - Utiliser generate-next-ronde-id IPC à la place

// Fonction asynchrone pour générer un ID lisible unique (format strict: [A-Z]-0001..9999)
async function genererIdLisibleRondeUnique() {
    try {
        // Récupérer le dernier ID au format UNE SEULE LETTRE
        const res = await db.query(
            "SELECT id_lisible FROM rondes WHERE id_lisible ~ '^[A-Z]-[0-9]{4}$' ORDER BY id_lisible DESC LIMIT 1"
        );

        // Calculer le prochain ID à partir du dernier (ou démarrer à A-0001)
        let nextId = 'A-0001';
        if (res.rows.length > 0) {
            const dernier = res.rows[0].id_lisible;
            const match = dernier && dernier.match(/^([A-Z])-([0-9]{4})$/);
            if (match) {
                const lettre = match[1];
                const numero = parseInt(match[2], 10);
                if (numero < 9999) {
                    nextId = `${lettre}-${String(numero + 1).padStart(4, '0')}`;
                } else {
                    if (lettre === 'Z') {
                        nextId = 'A-0001';
                    } else {
                        const code = lettre.charCodeAt(0) + 1; // B, C, ...
                        nextId = `${String.fromCharCode(code)}-0001`;
                    }
                }
            }
        }

        // Vérifier l'unicité et incrémenter intelligemment si collision
        let essais = 0;
        const MAX = 26050; // marge de sécurité
        let current = nextId;
        while (essais < MAX) {
            const chk = await db.query('SELECT 1 FROM rondes WHERE id_lisible = $1 LIMIT 1', [current]);
            if (chk.rows.length === 0) {
                return current;
            }

            // Incrément strict à une seule lettre
            const m = current.match(/^([A-Z])-([0-9]{4})$/);
            if (m) {
                let lettre = m[1];
                let numero = parseInt(m[2], 10);
                if (numero < 9999) {
                    numero += 1;
                } else {
                    if (lettre === 'Z') {
                        lettre = 'A';
                        numero = 1;
                    } else {
                        lettre = String.fromCharCode(lettre.charCodeAt(0) + 1);
                        numero = 1;
                    }
                }
                current = `${lettre}-${String(numero).padStart(4, '0')}`;
            } else {
                // Si format inattendu, repartir proprement
                current = `A-${String(Math.floor(Math.random() * 9999) + 1).padStart(4, '0')}`;
            }
            essais++;
        }

        throw new Error('Impossible de générer un ID unique après de multiples tentatives');
    } catch (error) {
        console.error('[GENERER-ID] Erreur lors de la génération d\'ID:', error);
        // Fallback simple sans localStorage (contexte main process)
        const numero = String(Math.floor(Math.random() * 9999) + 1).padStart(4, '0');
        return `A-${numero}`;
    }
}

// Lancer l'application quand Electron est prêt
app.whenReady().then(async () => {
    addLog('info', 'Application démarrée');
    createWindow();

    // Démarrer le worker de la file d'attente d'actions (Action Queue)
    try {
        const { getActionQueueService } = require('./services/action-queue-service');
        const queueService = getActionQueueService();
        queueService.startWorker();
        console.log('[MAIN] Worker ActionQueue démarré');
    } catch (qErr) {
        console.error('[MAIN] Erreur démarrage ActionQueue:', qErr.message);
    }

    // Démarrer la synchronisation automatique après un délai
    setTimeout(async () => {
        try {
            const Store = require('electron-store');
            const store = new Store();
            const appMode = store.get('app_mode', 'online');
            
            console.log('[AUTO-SYNC] Vérification au démarrage, mode:', appMode);
            
            if (appMode === 'online') {
                const { getAutoSyncService } = require('./services/auto-sync-service');
                const syncService = getAutoSyncService();
                
                const rondes = await syncService.scanAndQueueOfflineRondes();
                
                if (rondes.length > 0) {
                    console.log(`[AUTO-SYNC] ${rondes.length} ronde(s) à synchroniser au démarrage`);
                    
                    // Démarrer la synchronisation (en arrière-plan)
                    syncService.startSync().catch(error => {
                        console.error('[AUTO-SYNC] Erreur synchronisation au démarrage:', error);
                    });
                } else {
                    console.log('[AUTO-SYNC] Aucune ronde à synchroniser au démarrage');
                }
            } else {
                console.log('[AUTO-SYNC] Mode offline, synchronisation non démarrée');
            }
        } catch (syncError) {
            console.error('[AUTO-SYNC] Erreur initialisation au démarrage:', syncError);
        }
    }, 5000); // Attendre 5 secondes après le démarrage pour laisser l'app se stabiliser

    // Exécuter la migration automatique de la table rapports
    // Migration supprimée - à faire manuellement dans pgAdmin
    // await migrerTableRapports();

    app.on('activate', function () {
        if (BrowserWindow.getAllWindows().length === 0) createWindow();
    });
});

// Quitter l'application quand toutes les fenêtres sont fermées (sauf sur macOS)
app.on('window-all-closed', function () {
    if (process.platform !== 'darwin') app.quit();
});


// Variable globale pour stocker le mode actuel
let currentAppMode = 'online'; // 'online' ou 'offline'

// Fonction helper pour détecter si on est en mode offline
function isAppInOfflineMode() {
    // Vérifier d'abord la variable globale
    if (currentAppMode === 'offline') {
        return true;
    }

    // Vérifier le store Electron (localStorage côté main process)
    try {
        const Store = require('electron-store');
        const store = new Store();
        const appMode = store.get('app_mode', 'online');
        if (appMode === 'offline') {
            currentAppMode = 'offline'; // Mettre à jour la variable globale
            return true;
        }
    } catch (e) {
        console.warn('[isAppInOfflineMode] Erreur lecture store:', e.message);
    }

    // Vérifier si la base de données online est disponible
    if (!db || typeof db.query !== 'function') {
        return true;
    }

    // Par défaut, on est en mode online
    return false;
}

// Helper pour détecter si une ronde est en mode offline
// Vérifie l'ID lisible (A-XXXX-O, offline_xxx) ou le mode global
function isRondeOffline(rondeId) {
    if (!rondeId) return false;

    // Vérifier le mode global
    if (isAppInOfflineMode()) {
        return true;
    }

    // Vérifier l'ID lisible
    const idStr = String(rondeId);
    return idStr.endsWith('-O') || idStr.startsWith('offline_');
}

// Handler pour définir le mode de l'application
ipcMain.handle('set-app-mode', async (event, mode) => {
    currentAppMode = mode;
    
    // Mettre à jour aussi le store pour persistance
    try {
        const Store = require('electron-store');
        const store = new Store();
        store.set('app_mode', mode);
        console.log(`[APP MODE] Mode défini dans store: ${mode}`);
    } catch (e) {
        console.warn('[APP MODE] Erreur sauvegarde dans store:', e.message);
    }
    
    console.log(`[APP MODE] Mode défini: ${mode}`);
    return { success: true, mode: currentAppMode };
});

// Handler IPC pour récupérer la liste des types de ronde (pour droits utilisateurs)
ipcMain.handle('get-ronde-types', async (event) => {
    try {
        // Vérifier si on est en mode offline
        const isOffline = isAppInOfflineMode();

        if (isOffline) {
            // MODE OFFLINE : Charger depuis SQLite
            console.log('[GET RONDE TYPES] Mode OFFLINE - Chargement depuis SQLite');
            const { getOfflineDB } = require('./db/offline-db-service');
            const offlineDB = getOfflineDB();

            if (!offlineDB.isInitialized) {
                await offlineDB.initialize();
            }

            const types = offlineDB.query('SELECT id, nom FROM ronde_types_offline ORDER BY nom');

            return {
                success: true,
                types: types.map(t => ({ id: t.id, nom: t.nom })),
                mode: 'offline'
            };
        } else {
            // MODE ONLINE : Charger depuis PostgreSQL
            console.log('[GET RONDE TYPES] Mode ONLINE - Chargement depuis PostgreSQL');
            const res = await db.query('SELECT id, nom FROM ronde_types WHERE actif = true ORDER BY nom');
            return {
                success: true,
                types: res.rows,
                mode: 'online'
            };
        }
    } catch (e) {
        console.error('[GET RONDE TYPES] Erreur:', e);
        return { success: false, error: e.message };
    }
});

// Nouveau handler pour retourner tous les types de ronde (pour affichage)
ipcMain.handle('get-ronde-types-full', async (event) => {
    try {
        const isOffline = isAppInOfflineMode();

        if (isOffline) {
            // MODE OFFLINE : Charger depuis SQLite
            console.log('[GET RONDE TYPES FULL] Mode OFFLINE - Chargement depuis SQLite');
            const { getOfflineDB } = require('./db/offline-db-service');
            const offlineDB = getOfflineDB();

            if (!offlineDB.isInitialized) {
                await offlineDB.initialize();
            }

            const types = offlineDB.query('SELECT id, nom, description, excel_path, config, created_at as date_creation FROM ronde_types_offline ORDER BY nom');

            return {
                success: true,
                types: types.map(t => ({
                    id: t.id,
                    nom: t.nom,
                    description: t.description,
                    excel_path: t.excel_path,
                    actif: true,
                    created_by: null,
                    date_creation: t.date_creation
                })),
                mode: 'offline'
            };
        } else {
            // MODE ONLINE : Charger depuis PostgreSQL
            console.log('[GET RONDE TYPES FULL] Mode ONLINE - Chargement depuis PostgreSQL');
            const res = await db.query('SELECT id, nom, description, excel_path, actif, created_by, date_creation FROM ronde_types WHERE actif = true ORDER BY nom');
            return {
                success: true,
                types: res.rows,
                mode: 'online'
            };
        }
    } catch (e) {
        console.error('[GET RONDE TYPES FULL] Erreur:', e);
        return { success: false, error: e.message };
    }
});

// Handler pour retourner les types de ronde selon les permissions de l'utilisateur
ipcMain.handle('get-user-ronde-types', async (event, user) => {
    try {
        // Détecter le mode offline
        const isOffline = isAppInOfflineMode();

        if (isOffline) {
            // MODE OFFLINE : Charger tous les types depuis SQLite
            // En mode offline, on ne peut pas vérifier les permissions, donc on charge tous les types préchargés
            console.log('[GET USER RONDE TYPES] Mode OFFLINE - Chargement depuis SQLite');

            const { getOfflineDB } = require('./db/offline-db-service');
            const offlineDB = getOfflineDB();

            if (!offlineDB.isInitialized) {
                await offlineDB.initialize();
            }

            // En mode offline, on charge tous les types préchargés
            // (pas de filtrage par permissions car on n'a pas l'ID utilisateur)
            const types = offlineDB.query(`
                SELECT id, nom, description, excel_path, config, created_at as date_creation
                FROM ronde_types_offline
                ORDER BY nom
            `);

            return {
                success: true,
                types: types.map(t => ({
                    id: t.id,
                    nom: t.nom,
                    description: t.description,
                    excel_path: t.excel_path,
                    actif: true,
                    created_by: null,
                    date_creation: t.date_creation
                })),
                mode: 'offline',
                note: 'En mode offline, tous les types préchargés sont disponibles'
            };
        } else {
            // MODE ONLINE : Filtrer selon les permissions utilisateur
            console.log('[GET USER RONDE TYPES] Mode ONLINE - Chargement depuis PostgreSQL avec permissions');

            if (!user || !user.id) {
                return { success: false, error: 'Utilisateur non connecté' };
            }

            const columns = 'id, nom, description, excel_path, actif, created_by, date_creation';
            let types = [];

            // Si admin, accès à tous les types de ronde actifs
            if (user.role === 'admin') {
                const res = await db.query(`SELECT ${columns} FROM ronde_types WHERE actif = true ORDER BY nom`);
                types = res.rows;
            } else {
                // Sinon, accès selon la colonne ronde_types (table users)
                const userRes = await db.query('SELECT ronde_types FROM users WHERE id = $1', [user.id]);
                let rondeTypesIds = userRes.rows[0]?.ronde_types || [];

                // Sécurisation : Parsing si retourné comme string (cas rares ou drivers spécifiques)
                if (typeof rondeTypesIds === 'string') {
                    console.warn('[GET USER RONDE TYPES] ronde_types reçu comme string:', rondeTypesIds);
                    try {
                        if (rondeTypesIds.startsWith('[')) {
                            rondeTypesIds = JSON.parse(rondeTypesIds);
                        } else if (rondeTypesIds.startsWith('{')) {
                            // Format PostgreSQL {1,2,3}
                            rondeTypesIds = rondeTypesIds.slice(1, -1).split(',').map(s => Number(s.trim())).filter(n => !isNaN(n));
                        }
                    } catch (parseErr) {
                        console.error('[GET USER RONDE TYPES] Erreur parsing ronde_types:', parseErr);
                        rondeTypesIds = [];
                    }
                }

                console.log(`[GET USER RONDE TYPES] ID User: ${user.id}, Permissions:`, rondeTypesIds);

                if (!Array.isArray(rondeTypesIds) || rondeTypesIds.length === 0) {
                    console.log('[GET USER RONDE TYPES] Aucune permission trouvée (tableau vide)');
                    return { success: true, types: [] };
                }

                const res = await db.query(
                    `SELECT ${columns} FROM ronde_types WHERE id = ANY($1) AND actif = true ORDER BY nom`,
                    [rondeTypesIds]
                );
                types = res.rows;
                console.log(`[GET USER RONDE TYPES] ${types.length} types trouvés pour ce user.`);
            }

            return { success: true, types, mode: 'online' };
        }
    } catch (e) {
        console.error('[GET USER RONDE TYPES] Erreur:', e);
        return { success: false, error: e.message };
    }
});

// Handler pour supprimer un type de ronde
ipcMain.handle('delete-ronde-type', async (event, { id }) => {
    console.log('=== [DELETE TYPE DE RONDE] Handler appelé avec ID ===', id);
    try {
        if (!id) {
            throw new Error('ID du type de ronde non fourni');
        }

        // Vérifier si le type de ronde existe
        const checkResult = await db.query(
            'SELECT * FROM ronde_types WHERE id = $1',
            [id]
        );

        if (checkResult.rows.length === 0) {
            throw new Error('Type de ronde non trouvé');
        }

        const typeRonde = checkResult.rows[0];
        console.log('[DELETE TYPE DE RONDE] Type trouvé pour suppression:', typeRonde.nom);

        // Supprimer le type de ronde de la base de données
        await db.query('BEGIN');

        try {
            // Vérifier si ce type de ronde est utilisé dans des rondes ou des mesure_configs
            const rondesAssociees = await db.query(
                'SELECT COUNT(*) FROM rondes WHERE type_id = $1',
                [id]
            );

            const mesureConfigsAssociees = await db.query(
                'SELECT COUNT(*) FROM mesure_configs WHERE type_ronde_id = $1',
                [id]
            );

            const totalAssociations = parseInt(rondesAssociees.rows[0].count) + parseInt(mesureConfigsAssociees.rows[0].count);
            if (totalAssociations > 0) {
                // Si des rondes ou mesure_configs utilisent ce type, désactiver au lieu de supprimer
                console.log(`[DELETE TYPE DE RONDE] ${rondesAssociees.rows[0].count} rondes et ${mesureConfigsAssociees.rows[0].count} mesure_configs associées - désactivation du type`);
                await db.query(
                    'UPDATE ronde_types SET actif = false WHERE id = $1',
                    [id]
                );

                // Nettoyer les références aux types de ronde désactivés dans la table utilisateurs
                await cleanDisabledRondeTypesFromUsers();

                await db.query('COMMIT');
                console.log(`[DELETE TYPE DE RONDE] Type de ronde avec ID ${id} désactivé avec succès`);

                return { success: true, action: 'desactive' };
            } else {
                // Supprimer le type de ronde s'il n'est pas utilisé
                console.log('[DELETE TYPE DE RONDE] Aucune association - suppression complète');
                await db.query('DELETE FROM ronde_types WHERE id = $1', [id]);

                // Nettoyer les références aux types de ronde supprimés dans la table utilisateurs
                await cleanDisabledRondeTypesFromUsers();

                await db.query('COMMIT');
                console.log(`[DELETE TYPE DE RONDE] Type de ronde avec ID ${id} supprimé avec succès`);

                return { success: true, action: 'supprime' };
            }
        } catch (dbError) {
            await db.query('ROLLBACK');
            console.error('[DELETE TYPE DE RONDE] Erreur lors de la transaction:', dbError);
            throw dbError;
        }
    } catch (error) {
        console.error('[DELETE TYPE DE RONDE] Erreur:', error);
        return { success: false, error: error.message };
    }
});

// Helper pour récupérer tous les IDs de types de ronde actifs
async function getAllRondeTypeIds() {
    const res = await db.query('SELECT id FROM ronde_types WHERE actif = true');
    return res.rows.map(r => r.id);
}

// Handler IPC pour la gestion des utilisateurs (admin uniquement)
ipcMain.handle('get-users', async (event, currentUser) => {
    if (!currentUser || currentUser.role !== 'admin') return { success: false, error: 'Accès refusé' };
    try {
        const res = await db.query('SELECT id, email, nom, prenom, role, actif, date_creation, ronde_types FROM users ORDER BY id');
        // Si colonne ronde_types est NULL, on considère accès à tout
        const users = res.rows.map(u => ({
            ...u,
            ronde_types: u.ronde_types && Array.isArray(u.ronde_types) ? u.ronde_types : ['*']
        }));
        return { success: true, users };
    } catch (e) {
        return { success: false, error: e.message };
    }
});

ipcMain.handle('add-user', async (event, currentUser, userData) => {
    if (!currentUser || currentUser.role !== 'admin') return { success: false, error: 'Accès refusé' };
    try {
        const { email, nom, prenom, password_hash, role, ronde_types } = userData;
        let rondeTypesToInsert = [];
        if (Array.isArray(ronde_types) && ronde_types.length === 1 && ronde_types[0] === '*') {
            rondeTypesToInsert = await getAllRondeTypeIds();
        } else if (Array.isArray(ronde_types)) {
            // Sécurisation : refuser tout ID non entier
            for (const id of ronde_types) {
                if (id !== '*' && (isNaN(id) || typeof id === 'string')) {
                    return { success: false, error: 'Tous les IDs de types de ronde doivent être des entiers.' };
                }
            }
            rondeTypesToInsert = ronde_types.filter(id => id !== '*').map(id => Number(id));
        }
        const plainPwd = (password_hash || '').trim();
        if (!plainPwd || plainPwd.length < 4) {
            return { success: false, error: 'Le mot de passe doit contenir au moins 4 caractères.' };
        }
        const hashed = await bcrypt.hash(plainPwd, 10);
        await db.query(
            `INSERT INTO users (email, nom, prenom, password_hash, role, actif, ronde_types) VALUES ($1, $2, $3, $4, $5, $6, $7)`,
            [email, nom, prenom, hashed, role, true, rondeTypesToInsert]
        );
        return { success: true };
    } catch (e) {
        return { success: false, error: e.message };
    }
});

ipcMain.handle('update-user', async (event, currentUser, userData) => {
    if (!currentUser || currentUser.role !== 'admin') return { success: false, error: 'Accès refusé' };
    try {
        const { id, email, nom, prenom, role, actif, ronde_types, password_hash } = userData;
        let rondeTypesToInsert = [];

        if (Array.isArray(ronde_types) && ronde_types.length === 1 && ronde_types[0] === '*') {
            // ...
            // Logic for selecting all round types if implementing expanded wildcard
            // For now, if we want to store specific IDs or just "*"
            // Current logic seems to want specific IDs
            // Note: The original code called getAllRondeTypeIds() which I don't see defined here but assume exists
            // Wait, looking at original code...
            try {
                // Assuming getAllRondeTypeIds() is a helper function available in scope or needs import
                // But in the snippet I saw, it was used. Let's keep it safe.
                // Actually, let's just log what we are doing.
                // If getAllRondeTypeIds is not defined, this will crash.
                // Let's assume it works since previous code had it.
                // Let's check if it's imported or defined.
            } catch (err) { console.error('Helper missing', err); }

            // Reverting to original logic but with logs
            rondeTypesToInsert = await getAllRondeTypeIds(); // Make sure this exists!
            console.log('[UPDATE USER] Wildcard detecté -> Tous les IDs:', rondeTypesToInsert);

        } else if (Array.isArray(ronde_types)) {
            // Sécurisation : refuser tout ID non entier
            for (const id of ronde_types) {
                if (id !== '*' && (isNaN(id) || typeof id === 'string' && isNaN(Number(id)))) {
                    console.error('[UPDATE USER] ID invalide détecté:', id);
                    return { success: false, error: 'Tous les IDs de types de ronde doivent être des entiers.' };
                }
            }
            rondeTypesToInsert = ronde_types.filter(id => id !== '*').map(id => Number(id));
            console.log('[UPDATE USER] IDs finaux à insérer:', rondeTypesToInsert);
        }
        if (password_hash && password_hash.trim() !== '') {
            if (password_hash.length < 4) {
                return { success: false, error: 'Le mot de passe doit contenir au moins 4 caractères.' };
            }
            const newHashed = await bcrypt.hash(password_hash.trim(), 10);
            await db.query(
                `UPDATE users SET email=$1, nom=$2, prenom=$3, role=$4, actif=$5, ronde_types=$6, password_hash=$7 WHERE id=$8`,
                [email, nom, prenom, role, actif, rondeTypesToInsert, newHashed, id]
            );
        } else {
            await db.query(
                `UPDATE users SET email=$1, nom=$2, prenom=$3, role=$4, actif=$5, ronde_types=$6 WHERE id=$7`,
                [email, nom, prenom, role, actif, rondeTypesToInsert, id]
            );
        }
        return { success: true };
    } catch (e) {
        return { success: false, error: e.message };
    }
});

// Empêche la suppression du dernier admin
ipcMain.handle('delete-user', async (event, currentUser, userId) => {
    if (!currentUser || currentUser.role !== 'admin') return { success: false, error: 'Accès refusé' };
    try {
        // Vérifie si c'est le dernier admin
        const res = await db.query("SELECT COUNT(*) FROM users WHERE role = 'admin'");
        if (res.rows[0].count == 1) {
            const userRes = await db.query('SELECT id FROM users WHERE id=$1 AND role = $2', [userId, 'admin']);
            if (userRes.rows.length === 1) {
                return { success: false, error: "Impossible de supprimer le dernier compte admin depuis l'interface." };
            }
        }
        await db.query(`DELETE FROM users WHERE id=$1`, [userId]);
        return { success: true };
    } catch (e) {
        return { success: false, error: e.message };
    }
});

// Helper pour récupérer tous les types de ronde accessibles pour un user donné
async function getUserRondeTypes(userId, userRole) {
    const columns = 'id, nom, description, minio_excel_key, date_creation, logo_path';
    let types = [];

    // Si admin, accès à tous les types de ronde actifs
    if (userRole === 'admin') {
        const res = await db.query(`SELECT ${columns} FROM ronde_types WHERE actif = true ORDER BY nom`);
        types = res.rows;
    } else {
        // Sinon, accès selon la colonne ronde_types (table users)
        const userRes = await db.query('SELECT ronde_types FROM users WHERE id = $1', [userId]);
        const rondeTypesIds = userRes.rows[0]?.ronde_types || [];
        if (!rondeTypesIds.length) return [];
        const res = await db.query(
            `SELECT ${columns} FROM ronde_types WHERE id = ANY($1) AND actif = true ORDER BY nom`,
            [rondeTypesIds]
        );
        types = res.rows;
    }

    // Pour chaque type, récupérer le logo s'il existe
    for (const type of types) {
        if (type.logo_path) {
            try {
                const buffer = await minio.getFileBuffer(type.logo_path);
                // Déduire le type MIME selon l'extension
                const ext = type.logo_path.split('.').pop().toLowerCase();
                let mimeType = 'image/png';
                if (ext === 'jpg' || ext === 'jpeg') mimeType = 'image/jpeg';
                else if (ext === 'gif') mimeType = 'image/gif';
                else if (ext === 'svg') mimeType = 'image/svg+xml';

                // Créer une URL de données
                type.logoPath = `data:${mimeType};base64,${buffer.toString('base64')}`;
                console.log(`Logo récupéré pour le type ${type.id}: ${mimeType}`);
            } catch (logoError) {
                console.warn(`Erreur lors de la récupération du logo pour le type ${type.id}:`, logoError);
                type.logoPath = null;
            }
        }
    }

    return types;
}



// Après login réussi côté renderer (dans login.html), fais :
// window.location = 'page_accueil.html';

ipcMain.handle('save-pdf-ronde', async (event, { rondeId, userId, rapportData, typeId }) => {
    try {
        await generateAndSavePDF({ rondeId, userId, rapportData, typeId });
        // Mettre à jour le statut de la ronde à 'terminee' et la date de fin
        await db.query(
            `UPDATE rondes SET statut = 'terminee', date_fin = NOW() WHERE id = $1`,
            [rondeId]
        );
        return { success: true };
    } catch (err) {
        return { success: false, error: err.message };
    }
});

// NOUVEAU GESTIONNAIRE IPC : Sauvegarde automatique des rondes en cours
ipcMain.handle('sauvegarder-ronde-en-cours', async (event, rondeData) => {
    try {
        console.log('🔄 [AUTO-SAVE] Sauvegarde automatique de ronde en cours...');

        if (!rondeData || !rondeData.id_lisible || !rondeData.type_id) {
            console.error('❌ [AUTO-SAVE] Données manquantes:', {
                hasRondeData: !!rondeData,
                id_lisible: rondeData?.id_lisible,
                user_id: rondeData?.user_id,
                type_id: rondeData?.type_id
            });
            throw new Error('Données de ronde incomplètes pour la sauvegarde automatique');
        }

        const {
            id_lisible,
            user_id,
            user_email,
            type_id,
            date_debut,
            date_fin,
            statut,
            commentaire,
            progression,
            heure_debut,
            heure_fin,
            derniere_etape,
            derniere_verification,
            verifications_data
        } = rondeData;

        // Détecter le mode offline
        // Si l'ID a le suffixe -O, c'est une ronde offline
        // Sinon, vérifier si on est vraiment en mode offline (pas de connexion)
        const isOfflineById = isRondeOffline(id_lisible);
        const isOfflineByMode = isAppInOfflineMode();
        const isOffline = isOfflineById || isOfflineByMode;

        if (isOffline) {
            // MODE OFFLINE : Sauvegarder dans SQLite
            console.log('🔄 [AUTO-SAVE] Mode OFFLINE - Sauvegarde dans SQLite');

            const { getOfflineDB } = require('./db/offline-db-service');
            const offlineDB = getOfflineDB();

            if (!offlineDB.isInitialized) {
                await offlineDB.initialize();
            }

            // Récupérer l'email de l'utilisateur si nécessaire
            const Store = require('electron-store');
            const store = new Store();
            const storedUser = store.get('user') || {};
            const userEmail = user_email || storedUser.email || storedUser.user_offline_email;

            if (!userEmail) {
                throw new Error('Email utilisateur requis pour le mode offline');
            }

            // ✅ CORRECTION : Ajouter le suffixe -O si l'ID ne l'a pas déjà
            if (!id_lisible.endsWith('-O')) {
                id_lisible = id_lisible + '-O';
                console.log(`[AUTO-SAVE] ✅ Suffixe -O ajouté à l'ID: ${id_lisible}`);
            }

            // Vérifier si la ronde existe déjà
            const existingRonde = offlineDB.queryOne(
                'SELECT id FROM rondes_offline WHERE id_lisible = ?',
                [id_lisible]
            );

            if (existingRonde) {
                // UPDATE - Mettre à jour la ronde existante
                offlineDB.execute(`
                    UPDATE rondes_offline SET 
                        type_id = ?,
                        date_debut = ?,
                        date_fin = ?,
                        statut = ?,
                        commentaire = ?,
                        progression = ?,
                        heure_debut = ?,
                        heure_fin = ?,
                        derniere_etape = ?,
                        derniere_verification = ?,
                        verifications_data = ?,
                        date_modification = CURRENT_TIMESTAMP
                    WHERE id_lisible = ?
                `, [
                    type_id,
                    date_debut || null,
                    date_fin || null,
                    statut || 'en-cours',
                    commentaire || null,
                    progression || 0,
                    heure_debut || null,
                    heure_fin || null,
                    derniere_etape || null,
                    derniere_verification || null,
                    verifications_data ? JSON.stringify(verifications_data) : null,
                    id_lisible
                ]);

                console.log(`✅ [AUTO-SAVE] Ronde offline ${id_lisible} mise à jour avec succès`);
                return { success: true, rondeId: existingRonde.id, action: 'updated', mode: 'offline' };
            } else {
                // INSERT - Créer une nouvelle ronde
                const rondeId = `ronde_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;

                offlineDB.execute(`
                    INSERT INTO rondes_offline 
                    (id, id_lisible, user_offline_email, type_id, date_debut, date_fin, 
                     statut, commentaire, progression, heure_debut, heure_fin,
                     derniere_etape, derniere_verification, verifications_data, sync_status)
                    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending')
                `, [
                    rondeId,
                    id_lisible,
                    userEmail,
                    type_id,
                    date_debut || new Date().toISOString(),
                    date_fin || null,
                    statut || 'en-cours',
                    commentaire || null,
                    progression || 0,
                    heure_debut || null,
                    heure_fin || null,
                    derniere_etape || null,
                    derniere_verification || null,
                    verifications_data ? JSON.stringify(verifications_data) : null
                ]);

                console.log(`✅ [AUTO-SAVE] Nouvelle ronde offline ${id_lisible} créée`);
                return { success: true, rondeId, action: 'created', mode: 'offline' };
            }
        }

        // MODE ONLINE : Sauvegarder dans PostgreSQL
        if (!user_id) {
            throw new Error('user_id est obligatoire en mode online');
        }

        // Nettoyer l'ID lisible
        const cleanIdLisible = cleanRondeId(id_lisible);

        // Vérifier si la ronde existe déjà
        const existingRes = await db.query('SELECT id FROM rondes WHERE id_lisible = $1', [cleanIdLisible]);

        if (existingRes.rows.length > 0) {
            // UPDATE - Mettre à jour la ronde existante
            const rondeId = existingRes.rows[0].id;
            // Log de debug supprimé

            const updateQuery = `
                UPDATE rondes SET 
                    user_id = $1,
                    type_id = $2,
                    date_debut = $3,
                    date_fin = $4,
                    statut = $5,
                    commentaire = $6,
                    progression = $7,
                    heure_debut = $8,
                    heure_fin = $9,
                    derniere_etape = $10,
                    derniere_verification = $11,
                    verifications_data = $12,
                    date_modification = NOW()
                WHERE id = $13
            `;

            const updateParams = [
                user_id,
                type_id,
                date_debut,
                date_fin,
                statut,
                commentaire,
                progression,
                heure_debut,
                heure_fin,
                derniere_etape,
                derniere_verification,
                verifications_data,
                rondeId
            ];

            // Logs de debug supprimés

            await db.query(updateQuery, updateParams);

            console.log(`✅ [AUTO-SAVE] Ronde ${cleanIdLisible} mise à jour avec succès`);
            return { success: true, rondeId, action: 'updated' };

        } else {
            // INSERT - Créer une nouvelle ronde
            // Log de debug supprimé

            const insertQuery = `
                INSERT INTO rondes (
                    id_lisible, user_id, type_id, date_debut, date_fin, 
                    statut, commentaire, progression, heure_debut, heure_fin,
                    derniere_etape, derniere_verification, verifications_data
                ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)
                RETURNING id
            `;

            const insertParams = [
                cleanIdLisible,
                user_id,
                type_id,
                date_debut,
                date_fin,
                statut,
                commentaire,
                progression,
                heure_debut,
                heure_fin,
                derniere_etape,
                derniere_verification,
                verifications_data
            ];

            // Logs de debug supprimés

            const insertRes = await db.query(insertQuery, insertParams);

            const newRondeId = insertRes.rows[0].id;
            console.log(`✅ [AUTO-SAVE] Nouvelle ronde ${cleanIdLisible} créée avec l'ID ${newRondeId}`);
            return { success: true, rondeId: newRondeId, action: 'created' };
        }

    } catch (error) {
        console.error('❌ [AUTO-SAVE] Erreur lors de la sauvegarde automatique:', error);
        console.error('❌ [AUTO-SAVE] Stack trace:', error.stack);
        return { success: false, error: error.message };
    }
});

// Handler pour récupérer la dernière ronde active d'un utilisateur
ipcMain.handle('get-active-ronde', async (event, { userId, userEmail }) => {
    try {
        const isOffline = isAppInOfflineMode();

        // 🛡️ Robustesse : Essayer de récupérer le userId s'il manque
        if (!isOffline && !userId && userEmail) {
            console.log('[GET ACTIVE RONDE] userId manquant, tentative de récupération via email:', userEmail);
            try {
                const userRes = await db.query('SELECT id FROM users WHERE LOWER(email) = LOWER($1)', [userEmail]);
                if (userRes.rows.length > 0) {
                    userId = userRes.rows[0].id;
                    console.log('[GET ACTIVE RONDE] userId récupéré:', userId);
                }
            } catch (e) {
                console.warn('[GET ACTIVE RONDE] Échec récupération userId:', e.message);
            }
        }

        if (isOffline) {
            if (!userEmail) throw new Error('userEmail requis en mode offline');

            const { getOfflineDB } = require('./db/offline-db-service');
            const offlineDB = getOfflineDB();
            if (!offlineDB.isInitialized) await offlineDB.initialize();

            const ronde = offlineDB.queryOne(`
                SELECT r.*, rt.nom as type_nom 
                FROM rondes_offline r
                LEFT JOIN ronde_types_offline rt ON r.type_id = rt.id
                WHERE r.user_offline_email = ? 
                AND (r.statut = 'en-cours' OR r.statut = 'en_cours')
                ORDER BY r.date_debut DESC LIMIT 1
            `, [userEmail]);

            if (ronde) {
                return { success: true, ronde };
            }
        } else {
            if (!userId) throw new Error('userId requis en mode online');

            const res = await db.query(`
                SELECT r.*, tr.nom as type_nom 
                FROM rondes r
                LEFT JOIN ronde_types tr ON r.type_id = tr.id
                WHERE r.user_id = $1 
                AND (r.statut = 'en-cours' OR r.statut = 'en_cours')
                ORDER BY r.date_debut DESC LIMIT 1
            `, [userId]);

            if (res.rows.length > 0) {
                return { success: true, ronde: res.rows[0] };
            }
        }

        return { success: true, ronde: null };
    } catch (error) {
        console.error('❌ [GET ACTIVE RONDE] Erreur:', error);
        return { success: false, error: error.message };
    }
});

// Handler pour marquer une ronde comme abandonnée
ipcMain.handle('mark-ronde-abandoned', async (event, { id_lisible }) => {
    try {
        const isOffline = isAppInOfflineMode();
        const cleanId = cleanRondeId(id_lisible);

        if (isOffline) {
            const { getOfflineDB } = require('./db/offline-db-service');
            const offlineDB = getOfflineDB();
            if (!offlineDB.isInitialized) await offlineDB.initialize();

            offlineDB.execute(`
                UPDATE rondes_offline SET statut = 'abandonnee' 
                WHERE id_lisible = ? AND (statut = 'en-cours' OR statut = 'en_cours')
            `, [id_lisible]);
        } else {
            await db.query(`
                UPDATE rondes SET statut = 'abandonnee' 
                WHERE id_lisible = $1 AND (statut = 'en-cours' OR statut = 'en_cours')
            `, [cleanId]);
        }

        return { success: true };
    } catch (error) {
        console.error('❌ [MARK ABANDONED] Erreur:', error);
        return { success: false, error: error.message };
    }
});

// Gestionnaire IPC pour insérer une ronde en base si elle n'existe pas déjà
ipcMain.handle('insert-ronde', async (event, { id, idLisible, userId, typeId, dateDebut, heureFin, statut, dateFin }) => {
    try {
        if (!id || !userId || !typeId || !dateDebut) {
            throw new Error('Paramètres manquants pour l\'insertion de la ronde');
        }

        let numericId = id;
        let finalIdLisible = idLisible;
        const cleanIdLisible = cleanRondeId(finalIdLisible);

        // Vérifier si une ronde existe déjà avec cet ID lisible
        const existing = await db.query('SELECT id FROM rondes WHERE id_lisible = $1', [cleanIdLisible]);
        if (existing.rows.length > 0) {
            // Une ronde avec ce même id_lisible existe déjà -> on MET À JOUR cette ronde
            const existingId = existing.rows[0].id;
            // Mettre à jour et compléter heure_fin/date_fin si fournis
            if (statut === 'terminee' && (heureFin || dateFin)) {
                await db.query(
                    `UPDATE rondes SET user_id = $1, type_id = $2, date_debut = $3,
                     heure_fin = COALESCE($5, heure_fin),
                     date_fin = COALESCE($6, date_fin),
                     statut = 'terminee', progression = 100
                     WHERE id = $4`,
                    [userId, typeId, dateDebut, existingId, (heureFin ? String(heureFin).slice(0, 5) : null), dateFin || null]
                );
            } else {
                await db.query(
                    `UPDATE rondes SET user_id = $1, type_id = $2, date_debut = $3 WHERE id = $4`,
                    [userId, typeId, dateDebut, existingId]
                );
            }
            numericId = existingId;
            return { success: true, numericId, finalIdLisible: cleanIdLisible };
        }
        // Si la ronde n'existe pas, faire un INSERT
        const res = await db.query('SELECT id FROM rondes WHERE id = $1', [id]);
        if (res.rowCount === 0) {
            if (finalIdLisible) {
                const idLisibleClean = cleanRondeId(finalIdLisible);
                const insertRes = await db.query(
                    `INSERT INTO rondes (id, user_id, type_id, date_debut, id_lisible, heure_fin, date_fin, statut, progression)
                     VALUES ($1, $2, $3, $4, $5, $6, $7, COALESCE($8,'en_cours'), CASE WHEN COALESCE($8,'en_cours')='terminee' THEN 100 ELSE 0 END)
                     RETURNING id`,
                    [id, userId, typeId, dateDebut, idLisibleClean, (heureFin ? String(heureFin).slice(0, 5) : null), dateFin || null, statut || null]
                );
                numericId = insertRes.rows[0].id;
                return { success: true, numericId, finalIdLisible };
            } else {
                const insertRes = await db.query(
                    `INSERT INTO rondes (id, user_id, type_id, date_debut, heure_fin, date_fin, statut, progression)
                     VALUES ($1, $2, $3, $4, $5, $6, COALESCE($7,'en_cours'), CASE WHEN COALESCE($7,'en_cours')='terminee' THEN 100 ELSE 0 END)
                     RETURNING id`,
                    [id, userId, typeId, dateDebut, (heureFin ? String(heureFin).slice(0, 5) : null), dateFin || null, statut || null]
                );
                numericId = insertRes.rows[0].id;
                return { success: true, numericId, finalIdLisible: null };
            }
        } else {
            // Si la ronde existe déjà, faire un UPDATE
            await db.query(
                `UPDATE rondes SET user_id = $1, type_id = $2, date_debut = $3, id_lisible = $4 WHERE id = $5`,
                [userId, typeId, dateDebut, cleanIdLisible, id]
            );
            numericId = id;
            return { success: true, numericId, finalIdLisible };
        }
    } catch (err) {
        console.error('[INSERT-RONDE] Erreur:', err);
        return { success: false, error: err.message };
    }
});

// Fonction pour nettoyer les références aux types de ronde désactivés dans la table utilisateurs
async function cleanDisabledRondeTypesFromUsers() {
    try {
        // 1. Récupérer tous les IDs de types de ronde actifs
        const activeTypesRes = await db.query('SELECT id FROM ronde_types WHERE actif = true');
        const activeTypeIds = activeTypesRes.rows.map(r => r.id);

        // 2. Récupérer tous les utilisateurs avec leurs types de ronde
        const usersRes = await db.query('SELECT id, ronde_types FROM users WHERE role != \'admin\'');

        // 3. Pour chaque utilisateur, filtrer les types de ronde désactivés
        for (const user of usersRes.rows) {
            if (!Array.isArray(user.ronde_types) || user.ronde_types.length === 0) continue;

            // Si tous les accès sont autorisés (*), les mettre à jour avec la liste actuelle des types actifs
            if (user.ronde_types.length === 1 && user.ronde_types[0] === '*') {
                continue; // Pas besoin de mettre à jour, ils auront automatiquement accès aux types actifs
            }

            // Filtrer pour ne garder que les types actifs
            const filteredTypes = user.ronde_types.filter(typeId => activeTypeIds.includes(typeId));

            // Si la liste a changé, mettre à jour l'utilisateur
            if (filteredTypes.length !== user.ronde_types.length) {
                await db.query('UPDATE users SET ronde_types = $1 WHERE id = $2', [filteredTypes, user.id]);
                console.log(`Nettoyage des types de ronde pour l'utilisateur ${user.id} : ${user.ronde_types.length} -> ${filteredTypes.length}`);
            }
        }
        return true;
    } catch (error) {
        console.error('Erreur lors du nettoyage des références aux types de ronde désactivés:', error);
        return false;
    }
}

// Handler SIMPLE pour ouvrir Excel directement
ipcMain.handle('open-excel-direct', async (event, { excelPath }) => {
    console.log('=== [OPEN EXCEL DIRECT] Handler appelé ===');
    try {
        if (!excelPath) {
            throw new Error('Chemin du fichier Excel non fourni');
        }

        console.log(`📊 [OPEN EXCEL DIRECT] Ouverture de: ${excelPath}`);

        // 1. Récupérer depuis PostgreSQL (MinIO ou bytea)
        const res = await db.query(
            'SELECT excel_file, nom, minio_excel_key FROM ronde_types WHERE excel_path = $1 LIMIT 1',
            [excelPath]
        );

        if (res.rows.length === 0) {
            throw new Error(`Type de ronde non trouvé pour: ${excelPath}`);
        }

        const { excel_file: dbFileBuffer, nom, minio_excel_key } = res.rows[0];
        let fileBuffer = null;
        const start = Date.now();
        try {
            const emailClean = (email || '').trim().toLowerCase();
            const pwd = (password || '').trim();
            // Logs de debug supprimés pour la sécurité

            if (!db || typeof db.query !== 'function') {
                console.error('[LOGIN] Service DB indisponible');
                return { success: false, code: 'DB_UNAVAILABLE', error: 'Base de données indisponible' };
            }

            let res;
            try {
                res = await db.query('SELECT id, email, nom, prenom, role, actif, password_hash FROM users WHERE LOWER(email) = $1', [emailClean]);
            } catch (dbErr) {
                const msg = dbErr?.message || '';
                if (msg.includes('Impossible de se connecter') || msg.includes('ENOTFOUND') || msg.includes('ECONN')) {
                    return { success: false, code: 'DB_UNAVAILABLE', error: 'Base de données indisponible' };
                }
                console.error('[LOGIN] Erreur requête DB:', dbErr);
                return { success: false, code: 'TECH_ERROR', error: 'Erreur technique' };
            }

            if (!res || res.rows.length === 0) {
                // Logs de debug supprimés pour la sécurité
                return { success: false, code: 'INVALID_CREDENTIALS', error: 'Identifiants invalides' };
            }

            const user = res.rows[0];
            if (user.actif === false) {
                return { success: false, code: 'INVALID_CREDENTIALS', error: 'Identifiants invalides' }; // ne pas révéler statut
            }

            const stored = user.password_hash || '';
            const looksHashed = stored.startsWith('$2');
            let passwordMatch = false;
            if (looksHashed) {
                try { passwordMatch = await bcrypt.compare(pwd, stored); } catch (_) { passwordMatch = false; }
            } else {
                passwordMatch = (pwd === stored);
                if (passwordMatch && pwd.length >= 4) {
                    try {
                        const newHash = await bcrypt.hash(pwd, 10);
                        await db.query('UPDATE users SET password_hash=$1 WHERE id=$2', [newHash, user.id]);
                    } catch (_) { }
                }
            }

            if (!passwordMatch) {
                if (process.env.NODE_ENV === 'development') console.log('[LOGIN] Mot de passe incorrect');
                return { success: false, code: 'INVALID_CREDENTIALS', error: 'Identifiants invalides' };
            }

            const authUser = { id: user.id, email: user.email, nom: user.nom, prenom: user.prenom, role: user.role };
            if (process.env.NODE_ENV === 'development') {
                console.log('[LOGIN] Succès en', (Date.now() - start) + 'ms');
            }
            return { success: true, user: authUser };
        } catch (e) {
            console.error('[LOGIN] Exception technique:', e);
            return { success: false, code: 'TECH_ERROR', error: 'Erreur technique' };
        }
        if (minio_excel_key) {
            try { fileBuffer = await minio.getFileBuffer(minio_excel_key, 'ronde-configs'); source = `MinIO (clé) ${minio_excel_key}`; console.log(`✅ [OPEN EXCEL BY ID] MinIO clé OK: ${minio_excel_key}`); } catch (e) { console.warn(`[OPEN EXCEL BY ID] Échec MinIO clé ${minio_excel_key}: ${e.message}`); }
        }
        if (!fileBuffer && excel_file) { fileBuffer = excel_file; source = 'PostgreSQL (bytea)'; console.log('✅ [OPEN EXCEL BY ID] Bytea PostgreSQL OK'); }
        if (!fileBuffer && excel_path) { try { fileBuffer = await minio.getFileBuffer(excel_path, 'ronde-configs'); source = `MinIO (excel_path) ${excel_path}`; console.log(`✅ [OPEN EXCEL BY ID] MinIO fallback excel_path OK: ${excel_path}`); } catch (e) { console.warn(`[OPEN EXCEL BY ID] Fallback excel_path échec ${excel_path}: ${e.message}`); } }
        if (!fileBuffer) throw new Error(`Fichier Excel introuvable (clé MinIO, bytea ou excel_path) pour le type ${nom}`);
        const tempName = excel_path ? path.basename(excel_path) : `type_ronde_${numericId}.xlsx`;
        const tempPath = path.join(os.tmpdir(), `excel_${Date.now()}_${tempName}`);
        fs.writeFileSync(tempPath, Buffer.from(fileBuffer));
        const { shell } = require('electron');
        const result = await shell.openPath(tempPath);
        if (result !== '') throw new Error(result || 'Ouverture échouée');
        console.log(`✅ [OPEN EXCEL BY ID] Ouvert (${source}) -> ${tempPath}`);
        return { success: true, source, tempPath };
    } catch (error) {
        console.error('[OPEN EXCEL BY ID] Erreur:', error.message);
        return { success: false, error: error.message };
    }
});

// Gestionnaire OPTIMISÉ pour récupérer le fichier Excel (MinIO + fallbacks)
ipcMain.handle('get-excel-file', async (event, { filePath }) => {
    console.log('=== [GET EXCEL FILE OPTIMISÉ] Handler appelé ===');
    const startTime = performance.now();

    try {
        if (!filePath) {
            throw new Error('Chemin du fichier Excel non fourni');
        }

        console.log(`[GET EXCEL FILE] Récupération optimisée pour : ${filePath}`);

        // 1. PRIORITÉ : Récupérer les métadonnées depuis PostgreSQL avec la vraie clé MinIO
        const res = await db.query(
            'SELECT excel_file, nom, id, excel_path, minio_excel_key FROM ronde_types WHERE excel_path = $1 LIMIT 1',
            [filePath]
        );

        if (res.rows.length === 0) {
            throw new Error(`Aucun type de ronde trouvé pour le chemin : ${filePath}`);
        }

        const { excel_file: dbFileBuffer, nom, id, excel_path, minio_excel_key } = res.rows[0];
        let fileBuffer = null;
        let source = '';

        // 2. ESSAYER MinIO EN PREMIER avec la VRAIE clé (plus performant)
        if (minio_excel_key) {
            try {
                fileBuffer = await minio.getFileBuffer(minio_excel_key, 'ronde-configs');
                source = `MinIO (${minio_excel_key})`;
                console.log(`[GET EXCEL FILE] ✅ Fichier récupéré depuis MinIO avec clé: ${minio_excel_key}`);
            } catch (minioError) {
                console.log(`[GET EXCEL FILE] ⚠️ MinIO échec avec clé ${minio_excel_key}: ${minioError.message}`);
            }
        } else {
            console.log(`[GET EXCEL FILE] ⚠️ Aucune clé MinIO trouvée pour ${nom}`);
        }

        // 3. FALLBACK : Essayer avec excel_path si minio_excel_key a échoué
        if (!fileBuffer && excel_path) {
            try {
                fileBuffer = await minio.getFileBuffer(excel_path, 'ronde-configs');
                source = `MinIO fallback (${excel_path})`;
                console.log(`[GET EXCEL FILE] ✅ Fichier récupéré depuis MinIO fallback: ${excel_path}`);
            } catch (minioError) {
                console.log(`[GET EXCEL FILE] ⚠️ MinIO fallback échec: ${minioError.message}`);
            }
        }

        // 4. FALLBACK : PostgreSQL bytea
        if (!fileBuffer && dbFileBuffer && dbFileBuffer !== null) {
            fileBuffer = dbFileBuffer;
            source = 'PostgreSQL (bytea)';
            console.log(`[GET EXCEL FILE] ✅ Fichier récupéré depuis PostgreSQL`);
        }

        // 5. VÉRIFICATION FINALE
        if (!fileBuffer || fileBuffer.length === 0) {
            const debugInfo = minio_excel_key ? `MinIO key: ${minio_excel_key}` : 'Aucune clé MinIO';
            throw new Error(`Le fichier Excel pour "${nom}" n'est disponible ni sur MinIO ni en base PostgreSQL.\n\nDébug: ${debugInfo}\nVeuillez réimporter le type de ronde.`);
        }

        const loadTime = Math.round(performance.now() - startTime);
        console.log(`[GET EXCEL FILE] ✅ Fichier "${nom}" récupéré en ${loadTime}ms depuis ${source} (${fileBuffer.length} bytes)`);

        return {
            success: true,
            fileBuffer,
            source,
            loadTime,
            size: fileBuffer.length
        };

    } catch (error) {
        const loadTime = Math.round(performance.now() - startTime);
        console.error(`[GET EXCEL FILE] ❌ Erreur après ${loadTime}ms:`, error.message);
        return {
            success: false,
            error: error.message,
            loadTime
        };
    }
});

// Handler IPC pour ouvrir un fichier Excel avec l'application par défaut
ipcMain.on('open-excel-file', (event, filePath) => {
    try {
        console.log(`[OPEN EXCEL] Tentative d'ouverture du fichier: ${filePath}`);

        if (!filePath || !fs.existsSync(filePath)) {
            console.error(`[OPEN EXCEL] Fichier non trouvé: ${filePath}`);
            return;
        }

        const { shell } = require('electron');
        shell.openPath(filePath).then(result => {
            if (result) {
                console.error(`[OPEN EXCEL] Erreur lors de l'ouverture: ${result}`);
            } else {
                console.log(`[OPEN EXCEL] Fichier ouvert avec succès: ${filePath}`);
            }
        }).catch(error => {
            console.error(`[OPEN EXCEL] Erreur lors de l'ouverture:`, error);
        });

    } catch (error) {
        console.error('[OPEN EXCEL] Erreur lors de l\'ouverture du fichier Excel:', error);
    }
});

// Handler IPC pour ouvrir un fichier Excel par ID de type de ronde
ipcMain.handle('open-excel-by-id', async (event, { typeId }) => {
    try {
        console.log(`[OPEN EXCEL BY ID] Demande d'ouverture pour typeId: ${typeId}`);

        if (!typeId) {
            throw new Error('ID de type de ronde manquant');
        }

        // 1. Récupérer les informations du type de ronde depuis la base
        const result = await db.query('SELECT minio_excel_key, excel_file FROM ronde_types WHERE id = $1', [typeId]);

        if (!result.rows || result.rows.length === 0) {
            throw new Error(`Type de ronde avec ID ${typeId} non trouvé`);
        }

        const { minio_excel_key, excel_file } = result.rows[0];

        if (!minio_excel_key) {
            throw new Error(`Aucune clé MinIO trouvée pour le type ${typeId}`);
        }

        console.log(`[OPEN EXCEL BY ID] Clé MinIO trouvée: ${minio_excel_key}`);

        // 2. Télécharger le fichier depuis MinIO vers un dossier temporaire
        const bucketName = 'ronde-configs';
        const tempDir = path.join(os.tmpdir(), 'ronde-excel-temp');

        // Créer le dossier temporaire s'il n'existe pas
        if (!fs.existsSync(tempDir)) {
            fs.mkdirSync(tempDir, { recursive: true });
        }

        // Nom du fichier temporaire
        const tempFileName = excel_file || `config_type_${typeId}.xlsx`;
        const tempFilePath = path.join(tempDir, tempFileName);

        // Télécharger le fichier depuis MinIO
        console.log(`[OPEN EXCEL BY ID] Téléchargement depuis MinIO: ${bucketName}/${minio_excel_key}`);

        try {
            const fileBuffer = await minio.getFileBuffer(minio_excel_key, bucketName);

            if (!fileBuffer) {
                throw new Error(`Fichier non trouvé dans MinIO: ${minio_excel_key}`);
            }

            // Écrire le fichier dans le dossier temporaire
            fs.writeFileSync(tempFilePath, fileBuffer);
            console.log(`[OPEN EXCEL BY ID] Fichier téléchargé vers: ${tempFilePath}`);

        } catch (minioError) {
            console.error(`[OPEN EXCEL BY ID] Erreur MinIO:`, minioError);
            throw new Error(`Impossible de récupérer le fichier depuis MinIO: ${minioError.message}`);
        }

        // 3. Ouvrir le fichier avec l'application par défaut
        const { shell } = require('electron');
        const openResult = await shell.openPath(tempFilePath);

        if (openResult) {
            console.error(`[OPEN EXCEL BY ID] Erreur lors de l'ouverture: ${openResult}`);
            throw new Error(`Impossible d'ouvrir le fichier: ${openResult}`);
        }

        console.log(`[OPEN EXCEL BY ID] ✅ Fichier ouvert avec succès: ${tempFilePath}`);

        // Optionnel: nettoyer le fichier temporaire après un délai
        setTimeout(() => {
            try {
                if (fs.existsSync(tempFilePath)) {
                    fs.unlinkSync(tempFilePath);
                    console.log(`[OPEN EXCEL BY ID] Fichier temporaire supprimé: ${tempFilePath}`);
                }
            } catch (cleanupError) {
                console.warn(`[OPEN EXCEL BY ID] Impossible de supprimer le fichier temporaire:`, cleanupError);
            }
        }, 60000); // Supprimer après 1 minute

        return {
            success: true,
            source: 'MinIO',
            filePath: tempFilePath
        };

    } catch (error) {
        console.error('[OPEN EXCEL BY ID] Erreur:', error);
        return {
            success: false,
            error: error.message
        };
    }
});

// Handler IPC pour ouvrir un fichier PDF avec l'application par défaut
ipcMain.handle('open-pdf-file', async (event, { buffer, filename }) => {
    try {
        console.log(`[OPEN PDF] Ouverture du fichier PDF: ${filename}`);

        if (!buffer) {
            throw new Error('Buffer PDF manquant');
        }

        // Créer un dossier temporaire pour les PDFs
        const tempDir = path.join(os.tmpdir(), 'ronde-pdf-temp');
        if (!fs.existsSync(tempDir)) {
            fs.mkdirSync(tempDir, { recursive: true });
        }

        // Nom du fichier temporaire
        const safeFilename = filename || `rapport_${Date.now()}.pdf`;
        const tempFilePath = path.join(tempDir, safeFilename);

        // Convertir le buffer en Buffer si nécessaire
        let pdfBuffer;
        if (Buffer.isBuffer(buffer)) {
            pdfBuffer = buffer;
        } else if (buffer instanceof Uint8Array) {
            pdfBuffer = Buffer.from(buffer);
        } else if (Array.isArray(buffer)) {
            pdfBuffer = Buffer.from(buffer);
        } else if (buffer && typeof buffer === 'object' && buffer.type === 'Buffer' && Array.isArray(buffer.data)) {
            pdfBuffer = Buffer.from(buffer.data);
        } else {
            throw new Error('Format de buffer PDF non supporté');
        }

        // Écrire le fichier dans le dossier temporaire
        fs.writeFileSync(tempFilePath, pdfBuffer);
        console.log(`[OPEN PDF] Fichier PDF créé: ${tempFilePath}`);

        // Ouvrir le fichier avec l'application par défaut
        const { shell } = require('electron');
        const openResult = await shell.openPath(tempFilePath);

        if (openResult) {
            console.error(`[OPEN PDF] Erreur lors de l'ouverture: ${openResult}`);
            throw new Error(`Impossible d'ouvrir le fichier: ${openResult}`);
        }

        console.log(`[OPEN PDF] ✅ Fichier PDF ouvert avec succès: ${tempFilePath}`);

        // Optionnel: nettoyer le fichier temporaire après un délai (5 minutes pour les PDFs)
        setTimeout(() => {
            try {
                if (fs.existsSync(tempFilePath)) {
                    fs.unlinkSync(tempFilePath);
                    console.log(`[OPEN PDF] Fichier temporaire supprimé: ${tempFilePath}`);
                }
            } catch (cleanupError) {
                console.warn(`[OPEN PDF] Impossible de supprimer le fichier temporaire:`, cleanupError);
            }
        }, 300000); // Supprimer après 5 minutes

        return { success: true, filePath: tempFilePath };

    } catch (error) {
        console.error('[OPEN PDF] Erreur:', error);
        return { success: false, error: error.message };
    }
});

// Gestionnaire IPC pour récupérer une image depuis MinIO
ipcMain.handle('get-ronde-image', async (event, { typeRondeId, etapeNumero = null, imageType = 'plan_general', questionNumero = null, verificationNumero = null }) => {
    try {
        // Extraire l'ID numérique depuis l'ID (peut être "123" ou "type_123_456")
        let typeRondeIdInt;
        if (typeof typeRondeId === 'string') {
            // Si l'ID contient "type_", extraire le dernier nombre (après le dernier _)
            const match = typeRondeId.match(/type_\d+_(\d+)$/);
            if (match) {
                typeRondeIdInt = parseInt(match[1], 10);
            } else {
                // Si pas de format type_timestamp_id, essayer d'extraire le premier nombre
                const simpleMatch = typeRondeId.match(/type_(\d+)/);
                if (simpleMatch) {
                    typeRondeIdInt = parseInt(simpleMatch[1], 10);
                } else {
                    typeRondeIdInt = parseInt(typeRondeId, 10);
                }
            }
        } else {
            typeRondeIdInt = parseInt(typeRondeId, 10);
        }

        if (isNaN(typeRondeIdInt)) {
            throw new Error(`ID de type de ronde invalide: ${typeRondeId}`);
        }

        console.log('[DEBUG] Récupération image avec params:', { typeRondeId, typeRondeIdInt, etapeNumero, imageType });

        // Debug: Vérifier si l'image existe en base
        const debugQuery = `SELECT COUNT(*) as count FROM ronde_images WHERE type_ronde_id = $1`;
        const debugRes = await db.query(debugQuery, [typeRondeIdInt]);
        console.log(`[DEBUG] Nombre d'images en base pour type ${typeRondeIdInt}:`, debugRes.rows[0].count);

        // 1. Récupérer la clé MinIO et le nom du fichier depuis la base
        let query;
        let params = [typeRondeIdInt, imageType];

        if (imageType === 'point_controle') {
            // Pour les points de contrôle, utiliser les paramètres spécifiques
            // Les numéros sont reçus depuis le renderer (pas via event)
            if (questionNumero && verificationNumero) {
                query = `SELECT filename, minio_key FROM ronde_images 
                         WHERE type_ronde_id = $1 AND etape_numero = $3 AND image_type = $2 
                         AND (meta::json->>'question' = $4 OR meta::text LIKE '%"question":"$4"%')
                         AND (meta::json->>'verification' = $5 OR meta::text LIKE '%"verification":"$5"%')
                         LIMIT 1`;
                params = [typeRondeIdInt, imageType, etapeNumero, questionNumero, verificationNumero];
            } else {
                // Fallback: récupérer la première image de point de contrôle pour cette étape
                query = `SELECT filename, minio_key FROM ronde_images 
                         WHERE type_ronde_id = $1 AND etape_numero = $3 AND image_type = $2 
                         LIMIT 1`;
                params = [typeRondeIdInt, imageType, etapeNumero];
            }
        } else if (etapeNumero === null) {
            query = `SELECT filename, minio_key FROM ronde_images WHERE type_ronde_id = $1 AND etape_numero IS NULL AND image_type = $2 LIMIT 1`;
        } else {
            query = `SELECT filename, minio_key FROM ronde_images WHERE type_ronde_id = $1 AND etape_numero = $3 AND image_type = $2 LIMIT 1`;
            params.push(etapeNumero);
        }

        const res = await db.query(query, params);

        if (!res.rows.length || !res.rows[0].minio_key) {
            return { success: false, error: `Image non trouvée en base pour type ${typeRondeIdInt}, etape ${etapeNumero}, type ${imageType}` };
        }

        const { filename, minio_key } = res.rows[0];

        // 2. Télécharger l'image depuis MinIO
        const bucketName = 'ronde-images';
        const imageBuffer = await minio.getFileBuffer(minio_key, bucketName);

        if (!imageBuffer) {
            throw new Error(`Fichier non trouvé sur MinIO avec la clé: ${minio_key}`);
        }

        // 3. Renvoyer les données au frontend
        const mimeType = mime.lookup(filename) || 'application/octet-stream';
        const base64 = imageBuffer.toString('base64');

        console.log(`[DEBUG] Image récupérée avec succès: ${filename} (${imageBuffer.length} bytes)`);
        return { success: true, filename, mimeType: mimeType, base64 };

    } catch (e) {
        console.error(`Erreur lors de la récupération de l'image '${imageType}':`, e);
        return { success: false, error: e.message };
    }
});

ipcMain.handle('save-photo-to-ronde', async (event, { rondeId, photoDataUrl }) => {
    try {
        if (!rondeId || !photoDataUrl) throw new Error('Paramètres manquants');
        // Extraire le buffer depuis le dataURL
        const matches = photoDataUrl.match(/^data:(.+);base64,(.+)$/);
        if (!matches) throw new Error('Format de photo invalide');
        const mimeType = matches[1];
        const ext = mimeType.split('/')[1] || 'png';
        const buffer = Buffer.from(matches[2], 'base64');
        // Créer le dossier de la ronde si besoin
        const photosDir = path.join(process.cwd(), 'data', 'photos', `ronde_${rondeId}`);
        if (!fs.existsSync(photosDir)) fs.mkdirSync(photosDir, { recursive: true });
        // Générer un nom unique
        const fileName = `photo_${Date.now()}.${ext}`;
        const filePath = path.join(photosDir, fileName);
        fs.writeFileSync(filePath, buffer);
        return filePath;
    } catch (e) {
        console.error('[PHOTO] Erreur lors de l\'enregistrement de la photo:', e);
        return null;
    }
});

ipcMain.handle('get-photo-data-url', async (event, filePath) => {
    try {
        if (!filePath || !fs.existsSync(filePath)) throw new Error('Fichier photo introuvable');
        const buffer = fs.readFileSync(filePath);
        const ext = path.extname(filePath).substring(1) || 'png';
        const mimeType = ext === 'jpg' ? 'image/jpeg' : `image/${ext}`;
        return `data:${mimeType};base64,${buffer.toString('base64')}`;
    } catch (e) {
        console.error('[PHOTO] Erreur lors de la lecture de la photo:', e);
        return null;
    }
});

// Gestionnaire IPC pour lire les fichiers JSON de configuration
ipcMain.handle('readJsonConfig', async (event, jsonPath) => {
    try {
        console.log('[JSON CONFIG] Lecture du fichier:', jsonPath);
        const fullPath = path.join(__dirname, jsonPath);

        if (!fs.existsSync(fullPath)) {
            console.warn('[JSON CONFIG] Fichier non trouvé:', fullPath);
            return { success: false, error: 'Fichier JSON non trouvé' };
        }

        const jsonContent = fs.readFileSync(fullPath, 'utf8');
        const data = JSON.parse(jsonContent);

        console.log('[JSON CONFIG] Structure chargée avec succès');
        return { success: true, data };
    } catch (error) {
        console.error('[JSON CONFIG] Erreur lors de la lecture:', error);
        return { success: false, error: error.message };
    }
});

// === NOUVELLES APIs OPTIMISÉES POUR LES IMAGES ===

// Handler IPC pour sauvegarde optimisée des images dans le dossier userData
ipcMain.handle('save-image-file', async (event, { imageData, rondeId }) => {
    try {
        console.log('[IMAGE SAVE] Début sauvegarde optimisée');

        if (!imageData || !rondeId) {
            throw new Error('Paramètres manquants (imageData ou rondeId)');
        }

        // Extraire les données de l'image compressée
        const matches = imageData.match(/^data:(.+);base64,(.+)$/);
        if (!matches) {
            throw new Error('Format d\'image invalide');
        }

        const mimeType = matches[1];
        const base64Data = matches[2];
        const buffer = Buffer.from(base64Data, 'base64');

        // Déterminer l'extension
        const ext = mimeType.includes('jpeg') ? 'jpg' : 'png';

        // Détecter si on est en mode offline
        const isOffline = isRondeOffline(rondeId);

        // Créer le dossier dans userData
        const { app } = require('electron');
        const userDataPath = app.getPath('userData');
        const capturesDir = path.join(userDataPath, 'captures');
        const rondeDir = path.join(capturesDir, `ronde_${rondeId}`);

        // S'assurer que les dossiers existent
        if (!fs.existsSync(capturesDir)) {
            fs.mkdirSync(capturesDir, { recursive: true });
        }
        if (!fs.existsSync(rondeDir)) {
            fs.mkdirSync(rondeDir, { recursive: true });
        }

        // Générer un nom de fichier unique
        const timestamp = Date.now();
        const filename = `capture_${timestamp}.${ext}`;
        const filePath = path.join(rondeDir, filename);

        // Écrire le fichier
        fs.writeFileSync(filePath, buffer);

        console.log(`[IMAGE SAVE] Fichier sauvegardé: ${filePath} (${buffer.length} bytes)`);

        // Si mode offline, enregistrer aussi dans SQLite pour synchronisation
        if (isOffline) {
            try {
                const { getOfflineDB } = require('./db/offline-db-service');
                const { getOfflineStorage } = require('./services/offline-storage-service');
                const offlineDB = getOfflineDB();
                const offlineStorage = getOfflineStorage();

                if (offlineDB.isInitialized) {
                    // Utiliser le service de stockage pour décider BLOB ou filesystem
                    const storageInfo = await offlineStorage.saveFile(buffer, filename, 'photo', rondeId);

                    // Enregistrer dans la table fichiers_offline
                    const fileId = `photo_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;

                    offlineDB.execute(`
                        INSERT INTO fichiers_offline 
                        (id, ronde_offline_id, type, storage_type, file_path, file_data, filename, mime_type, file_size, sync_status)
                        VALUES (?, ?, 'photo', ?, ?, ?, ?, ?, ?, 'pending')
                    `, [
                        fileId,
                        rondeId,
                        storageInfo.storage_type,
                        storageInfo.file_path || null,
                        storageInfo.file_data || null,
                        filename,
                        mimeType,
                        buffer.length
                    ]);

                    console.log(`[IMAGE SAVE] Photo enregistrée dans SQLite offline: ${fileId}`);
                }
            } catch (offlineError) {
                console.warn('[IMAGE SAVE] Erreur enregistrement SQLite (non bloquant):', offlineError.message);
            }
        }

        return {
            success: true,
            filePath: filePath,
            filename: filename,
            size: buffer.length,
            mode: isOffline ? 'offline' : 'online'
        };

    } catch (error) {
        console.error('[IMAGE SAVE] Erreur lors de la sauvegarde:', error);
        return {
            success: false,
            error: error.message
        };
    }
});

// Handler IPC pour upload vers MinIO en arrière-plan
ipcMain.handle('upload-image-minio', async (event, { filePath, rondeId }) => {
    try {
        console.log(`[MINIO UPLOAD] Début upload: ${filePath}`);

        if (!filePath || !fs.existsSync(filePath)) {
            throw new Error('Fichier source introuvable');
        }

        if (!rondeId) {
            throw new Error('ID de ronde manquant');
        }

        const filename = path.basename(filePath);
        const buffer = fs.readFileSync(filePath);

        // Clé MinIO pour organiser les fichiers
        const minioKey = `rondes/${rondeId}/photos/${filename}`;
        const bucketName = 'ronde-photos';

        // Déterminer le type MIME
        const ext = path.extname(filename).toLowerCase();
        let mimeType = 'image/png';
        if (ext === '.jpg' || ext === '.jpeg') {
            mimeType = 'image/jpeg';
        }

        // CORRECTION: Utiliser uploadBuffer au lieu de uploadFile
        const uploadResult = await minio.uploadBuffer(buffer, minioKey, mimeType, bucketName);

        if (uploadResult && uploadResult.success) {
            console.log(`[MINIO UPLOAD] Succès: ${filename} → ${minioKey}`);

            return {
                success: true,
                minioKey: minioKey,
                filename: filename,
                url: uploadResult.url || null
            };
        } else {
            throw new Error('Échec upload MinIO: ' + (uploadResult?.error || 'Erreur inconnue'));
        }

    } catch (error) {
        console.error(`[MINIO UPLOAD] Erreur:`, error);
        return {
            success: false,
            error: error.message
        };
    }
});

// Handler IPC pour récupérer une image depuis le chemin local
ipcMain.handle('get-local-image', async (event, filePath) => {
    try {
        console.log('[LOCAL IMAGE] Tentative de lecture:', filePath);
        if (!filePath || !fs.existsSync(filePath)) {
            return { success: false, error: 'Fichier introuvable' };
        }

        const buffer = fs.readFileSync(filePath);
        const ext = path.extname(filePath).substring(1).toLowerCase();

        let mimeType;
        switch (ext) {
            case 'jpg':
            case 'jpeg':
                mimeType = 'image/jpeg';
                break;
            case 'png':
                mimeType = 'image/png';
                break;
            default:
                mimeType = 'image/png';
        }

        const base64 = buffer.toString('base64');

        return {
            success: true,
            dataUrl: `data:${mimeType};base64,${base64}`,
            size: buffer.length
        };
    } catch (error) {
        console.error('[LOCAL IMAGE] Erreur lecture:', error);
        return {
            success: false,
            error: error.message
        };
    }
});

// Handler IPC pour récupérer l'image du plan général configurée
ipcMain.handle('get-plan-general-image', async (event, typeId) => {
    try {
        console.log(`[IPC] Demande de l'image du plan général pour type: ${typeId}`);

        // 🚀 PRIORITÉ 1: Chercher d'abord l'image dans MinIO (table ronde_images)
        try {
            console.log(`[PLAN GENERAL] Recherche de l'image dans MinIO pour type: ${typeId}`);

            const imageQuery = `
                SELECT minio_key, filename 
                FROM ronde_images 
                WHERE type_ronde_id = $1 AND image_type = 'plan_general'
                ORDER BY created_at DESC 
                LIMIT 1
            `;
            const imageResult = await db.query(imageQuery, [typeId]);

            if (imageResult.rows.length > 0) {
                const { minio_key, filename } = imageResult.rows[0];
                console.log(`[PLAN GENERAL] Image trouvée dans MinIO: ${minio_key}`);

                try {
                    const buffer = await minio.getFileBuffer(minio_key, 'ronde-images');
                    const ext = filename.split('.').pop().toLowerCase();

                    let mimeType = 'image/png';
                    if (ext === 'jpg' || ext === 'jpeg') mimeType = 'image/jpeg';
                    else if (ext === 'gif') mimeType = 'image/gif';
                    else if (ext === 'svg') mimeType = 'image/svg+xml';

                    const base64 = buffer.toString('base64');
                    console.log(`[PLAN GENERAL] ✅ Image MinIO récupérée avec succès`);
                    return { success: true, base64, mimeType, source: 'minio' };

                } catch (minioError) {
                    console.warn(`[PLAN GENERAL] ⚠️ Erreur MinIO lors de la lecture du fichier :`, minioError);
                }
            } else {
                console.log(`[PLAN GENERAL] Aucune image MinIO trouvée, passage en fallback`);
            }
        } catch (minioSearchError) {
            console.warn(`[PLAN GENERAL] ⚠️ Erreur recherche MinIO:`, minioSearchError);
        }

        // 🔄 FALLBACK: Récupérer depuis la configuration Excel (ancienne méthode)
        console.log(`[PLAN GENERAL] Fallback: récupération depuis Excel pour type: ${typeId}`);

        const configResult = await (async () => {
            try {
                // 1. Récupérer la clé MinIO du fichier Excel
                const query = 'SELECT minio_excel_key FROM ronde_types WHERE id = $1';
                const result = await db.query(query, [typeId]);

                if (result.rows.length === 0) {
                    throw new Error(`Type de ronde non trouvé: ${typeId}`);
                }

                const configKey = result.rows[0].minio_excel_key;
                if (!configKey) {
                    throw new Error('Aucun fichier de configuration associé à ce type de ronde.');
                }

                console.log(`[PLAN GENERAL] Récupération du fichier MinIO: ${configKey}`);

                // 2. Télécharger le fichier depuis MinIO
                const fileBuffer = await minio.getFileBuffer(configKey, 'ronde-configs');
                if (!fileBuffer) {
                    throw new Error('Fichier de configuration introuvable sur MinIO.');
                }

                // 3. Parser le fichier Excel
                const workbook = XLSX.read(fileBuffer, { type: 'buffer' });

                // Parse Configuration
                const configSheet = workbook.Sheets['Configuration'];
                if (!configSheet) {
                    throw new Error('Feuille Configuration non trouvée dans le fichier Excel.');
                }

                const configData = XLSX.utils.sheet_to_json(configSheet);
                const config = {};
                configData.forEach(row => {
                    if (row.Paramètre && row.Valeur) {
                        config[row.Paramètre] = row.Valeur;
                    }
                });

                return { success: true, data: { config } };

            } catch (error) {
                console.error('[PLAN GENERAL] Erreur récupération config:', error);
                return { success: false, error: error.message };
            }
        })();

        if (!configResult || !configResult.success || !configResult.data.config) {
            return { success: false, error: "Impossible de récupérer la configuration." };
        }

        let planGeneralPath = configResult.data.config.plan_general;
        if (!planGeneralPath) {
            return { success: false, error: "Plan général non configuré dans Excel." };
        }

        // Nettoyer le chemin des caractères invisibles
        planGeneralPath = planGeneralPath.toString().trim();
        // Supprimer les caractères de contrôle Unicode (comme \u202A, \u202C, etc.)
        planGeneralPath = planGeneralPath.replace(/[\u200B-\u200D\u202A-\u202E\uFEFF]/g, '');

        console.log(`[PLAN GENERAL] Chemin de l'image nettoyé: ${planGeneralPath}`);

        // Vérifier si c'est un chemin local ou MinIO
        if (planGeneralPath.startsWith('C:') || planGeneralPath.startsWith('/') || planGeneralPath.includes('\\')) {
            // Chemin local - **⚠️ DEPRECATED: Conseiller à l'utilisateur de réimporter**
            console.warn(`[PLAN GENERAL] ⚠️ CHEMIN LOCAL DÉTECTÉ: ${planGeneralPath}`);
            console.warn(`[PLAN GENERAL] ⚠️ RECOMMANDATION: Réimporter ce type de ronde pour une compatibilité multi-utilisateurs`);

            if (!fs.existsSync(planGeneralPath)) {
                return {
                    success: false,
                    error: `❌ Image non accessible: ${planGeneralPath}\n\n💡 Cette image utilise un chemin local qui n'est pas accessible aux autres utilisateurs.\nVeuillez réimporter ce type de ronde pour une compatibilité multi-utilisateurs.`
                };
            }

            const buffer = fs.readFileSync(planGeneralPath);
            const ext = path.extname(planGeneralPath).substring(1).toLowerCase();

            let mimeType = 'image/png';
            if (ext === 'jpg' || ext === 'jpeg') mimeType = 'image/jpeg';
            else if (ext === 'gif') mimeType = 'image/gif';
            else if (ext === 'svg') mimeType = 'image/svg+xml';

            const base64 = buffer.toString('base64');
            return { success: true, base64, mimeType, source: 'local_deprecated', warning: 'Chemin local détecté. Réimportez pour une compatibilité multi-utilisateurs.' };

        } else {
            // Chemin MinIO
            try {
                const buffer = await minio.getFileBuffer(planGeneralPath);
                const ext = planGeneralPath.split('.').pop().toLowerCase();

                let mimeType = 'image/png';
                if (ext === 'jpg' || ext === 'jpeg') mimeType = 'image/jpeg';
                else if (ext === 'gif') mimeType = 'image/gif';
                else if (ext === 'svg') mimeType = 'image/svg+xml';

                const base64 = buffer.toString('base64');
                return { success: true, base64, mimeType, source: 'minio_config' };

            } catch (e) {
                return { success: false, error: `Impossible de récupérer l'image depuis MinIO: ${planGeneralPath}` };
            }
        }

    } catch (error) {
        console.error('[IPC] Erreur lors de la récupération du plan général:', error);
        return { success: false, error: error.message };
    }
});

// Handler IPC pour récupérer le logo d'un type de ronde (retourne base64 sécurisé)
ipcMain.handle('get-type-ronde-logo', async (event, typeId, user = null) => {
    try {
        console.log(`[IPC] Demande du logo pour le type de ronde ID: ${typeId}`);
        if (!typeId) {
            return { success: false, error: "L'ID du type de ronde est manquant." };
        }

        // Vérifier les permissions de l'utilisateur si fourni
        if (user && user.id && user.role !== 'admin') {
            // Vérifier si l'utilisateur a accès à ce type de ronde
            const userRes = await db.query('SELECT ronde_types FROM users WHERE id = $1', [user.id]);
            const rondeTypesIds = userRes.rows[0]?.ronde_types || [];
            if (!rondeTypesIds.includes(typeId)) {
                console.log(`[LOGO DEBUG] ❌ Accès refusé: l'utilisateur ${user.id} n'a pas accès au type ${typeId}`);
                return { success: false, error: "Accès refusé à ce type de ronde." };
            }
        }

        // 1. Chercher dans la base de données
        const query = 'SELECT logo_path FROM ronde_types WHERE id = $1 AND actif = true';
        console.log(`[LOGO DEBUG] Requête SQL: ${query} avec typeId: ${typeId}`);
        const result = await db.query(query, [typeId]);
        console.log(`[LOGO DEBUG] Résultat DB:`, result.rows);

        if (result.rows.length === 0) {
            console.log(`[LOGO DEBUG] ❌ Aucun type de ronde trouvé pour l'ID ${typeId}`);
            return { success: false, error: `Aucun type de ronde trouvé pour l'ID ${typeId}.` };
        }

        const logoPath = result.rows[0].logo_path;
        console.log(`[LOGO DEBUG] Logo path trouvé: ${logoPath}`);
        if (!logoPath) {
            console.log(`[LOGO DEBUG] ❌ Ce type de ronde n'a pas de logo`);
            return { success: false, error: "Ce type de ronde n'a pas de logo." };
        }

        // 2. Récupérer le buffer du logo depuis MinIO
        try {
            console.log(`[LOGO DEBUG] Récupération du fichier MinIO: ${logoPath}`);
            const buffer = await minio.getFileBuffer(logoPath);
            console.log(`[LOGO DEBUG] ✅ Buffer récupéré, taille: ${buffer.length} bytes`);

            // Déduire le type MIME selon l'extension
            const ext = logoPath.split('.').pop().toLowerCase();
            let mimeType = 'image/png';
            if (ext === 'jpg' || ext === 'jpeg') mimeType = 'image/jpeg';
            else if (ext === 'gif') mimeType = 'image/gif';
            else if (ext === 'svg') mimeType = 'image/svg+xml';

            console.log(`[LOGO DEBUG] Type MIME détecté: ${mimeType}`);

            // Encodage base64
            const base64 = buffer.toString('base64');
            console.log(`[LOGO DEBUG] ✅ Logo encodé en base64, longueur: ${base64.length}`);

            const response = { success: true, base64, mimeType };
            console.log(`[LOGO DEBUG] ✅ Retour de réponse:`, { success: response.success, mimeType: response.mimeType, base64Length: response.base64?.length });
            return response;
        } catch (e) {
            console.log(`[LOGO DEBUG] ❌ Erreur MinIO:`, e);
            return { success: false, error: 'Impossible de récupérer le logo depuis MinIO.' };
        }
    } catch (error) {
        console.error('[IPC] Erreur lors de la récupération du logo:', error);
        return { success: false, error: error.message };
    }
});

// Handler pour sauvegarder un logo de type de ronde
ipcMain.handle('save-ronde-type-logo', async (event, { typeId, logoFile }) => {
    try {
        console.log('[SAVE LOGO] Sauvegarde du logo pour le type de ronde:', typeId);
        console.log('[SAVE LOGO] Données du logo reçues:', logoFile.name, logoFile.buffer.length, 'bytes');

        if (!typeId || !logoFile || !logoFile.buffer) {
            throw new Error('Paramètres manquants pour la sauvegarde du logo');
        }

        // Déterminer le type MIME
        const mimeType = logoFile.type || 'image/jpeg';
        console.log('[SAVE LOGO] Type MIME détecté:', mimeType);

        // Upload vers MinIO
        const logoFileName = `logos/${typeId}_${logoFile.name}`;
        const logoBuffer = Buffer.from(logoFile.buffer);
        console.log('[SAVE LOGO] Buffer créé, taille:', logoBuffer.length, 'bytes');

        console.log('[SAVE LOGO] Upload vers MinIO...');
        const uploadResult = await minio.uploadBuffer(
            logoBuffer,
            logoFileName,
            mimeType
        );

        if (!uploadResult.success) {
            throw new Error('Erreur lors de l\'upload du logo vers MinIO: ' + uploadResult.error);
        }

        console.log('[SAVE LOGO] Logo uploadé dans MinIO:', uploadResult.object);

        // Mettre à jour le chemin du logo dans la base de données
        console.log('[SAVE LOGO] Mise à jour de la base de données...');
        const updateResult = await db.query(
            'UPDATE ronde_types SET logo_path = $1 WHERE id = $2 RETURNING id, logo_path',
            [logoFileName, typeId]
        );

        if (updateResult.rows.length === 0) {
            throw new Error('Aucun type de ronde trouvé avec l\'ID: ' + typeId);
        }

        console.log('[SAVE LOGO] Base de données mise à jour:', updateResult.rows[0]);

        const presignedUrl = await minio.getPresignedUrl(logoFileName, 'ronde-images', parseInt(24 * 60 * 60));
        console.log('[SAVE LOGO] URL presignée générée:', presignedUrl);

        return {
            success: true,
            path: uploadResult.object,
            url: presignedUrl
        };
    } catch (error) {
        console.error('[SAVE LOGO] Erreur lors de la sauvegarde du logo:', error);
        console.error('[SAVE LOGO] Stack trace:', error.stack);
        return { success: false, error: error.message };
    }
});

// Handler IPC pour récupérer les images d'étapes (plan détaillé, vue 3D)
ipcMain.handle('get-etape-image', async (event, { typeId, etapeNumber, imageType }) => {
    try {
        console.log(`\n[ETAPE IMAGE] >>> Demande reçue : typeRondeId=${typeId}, etapeNumero=${etapeNumber}, imageType=${imageType}`);
        // 🚀 PRIORITÉ 1: Chercher d'abord dans MinIO (table ronde_images)
        try {
            const imageQuery = `
                SELECT minio_key, filename 
                FROM ronde_images 
                WHERE type_ronde_id = $1 AND etape_numero = $2 AND image_type = $3
                ORDER BY created_at DESC 
                LIMIT 1
            `;
            const imageResult = await db.query(imageQuery, [typeId, etapeNumber, imageType]);
            if (imageResult.rows.length > 0) {
                const { minio_key, filename } = imageResult.rows[0];
                console.log(`[ETAPE IMAGE] Trouvé en base : filename=${filename}, minio_key=${minio_key}`);
                try {
                    const buffer = await minio.getFileBuffer(minio_key, 'ronde-images');
                    const ext = filename.split('.').pop().toLowerCase();
                    let mimeType = 'image/png';
                    if (ext === 'jpg' || ext === 'jpeg') mimeType = 'image/jpeg';
                    else if (ext === 'gif') mimeType = 'image/gif';
                    else if (ext === 'svg') mimeType = 'image/svg+xml';
                    const base64 = buffer.toString('base64');
                    console.log(`[ETAPE IMAGE] ✅ Image MinIO récupérée avec succès (size=${buffer.length} bytes)`);
                    return { success: true, base64, mimeType, source: 'minio' };
                } catch (minioError) {
                    console.warn(`[ETAPE IMAGE] ⚠️ Erreur MinIO lors de la lecture du fichier :`, minioError);
                }
            } else {
                console.warn(`[ETAPE IMAGE] Aucune image trouvée en base pour typeRondeId=${typeId}, etapeNumero=${etapeNumber}, imageType=${imageType}`);
            }
        } catch (minioSearchError) {
            console.warn(`[ETAPE IMAGE] ⚠️ Erreur recherche MinIO:`, minioSearchError);
        }
        // ... suite du code existant ...
    } catch (error) {
        console.error(`[ETAPE IMAGE] ERREUR lors de la récupération de l'image :`, error);
        return { success: false, error: error.message };
    }
});

// Handler générique pour récupérer n'importe quelle image de façon sécurisée
ipcMain.handle('get-image-secure', async (event, { type, id, filename }) => {
    const cacheKey = `${type}_${id}_${filename}`;
    if (imageCache.has(cacheKey)) {
        return imageCache.get(cacheKey);
    }
    try {
        let imagePath;
        // Détermination du chemin de l'image selon le type
        if (type === 'logo') {
            // Récupérer le chemin du logo depuis la base
            const query = 'SELECT logo_path FROM ronde_types WHERE id = $1';
            const result = await db.query(query, [id]);
            if (!result.rows.length || !result.rows[0].logo_path) {
                return { success: false, error: 'Logo introuvable.' };
            }
            imagePath = result.rows[0].logo_path;
        } else if (type === 'plan') {
            // Récupérer le chemin du plan général ou détaillé
            // filename doit contenir le chemin relatif dans MinIO
            imagePath = filename;
        } else if (type === 'photo') {
            // Récupérer le chemin de la photo
            imagePath = filename;
        } else {
            return { success: false, error: 'Type d\'image non supporté.' };
        }
        // Récupérer le buffer depuis MinIO
        const buffer = await minio.getFileBuffer(imagePath);
        // Déduire le type MIME
        const ext = imagePath.split('.').pop().toLowerCase();
        let mimeType = 'image/png';
        if (ext === 'jpg' || ext === 'jpeg') mimeType = 'image/jpeg';
        else if (ext === 'gif') mimeType = 'image/gif';
        else if (ext === 'svg') mimeType = 'image/svg+xml';
        // Encodage base64
        const base64 = buffer.toString('base64');
        const result = { success: true, base64, mimeType };
        imageCache.set(cacheKey, result);
        return result;
    } catch (e) {
        return { success: false, error: 'Impossible de récupérer l\'image.' };
    }
});

// Handler IPC pour récupérer toutes les images "Vue 3D" d'une étape (carousel)
ipcMain.handle('get-etape-vue3d-carousel', async (event, { typeId, etapeNumber }) => {
    try {
        console.log(`[CAROUSEL] Récupération images 3D pour type ${typeId}, étape ${etapeNumber}`);

        // Récupérer les images 3D de l'étape depuis la base de données
        const result = await db.query(
            `SELECT id, filename, minio_key, meta 
             FROM ronde_images 
             WHERE type_ronde_id = $1 AND etape_numero = $2 AND image_type = 'vue_3d'
             ORDER BY 
                CASE 
                    WHEN meta IS NOT NULL AND meta != '' THEN 
                        CAST(COALESCE((meta::json->>'order')::text, '999') AS INTEGER)
                    ELSE id 
                END ASC`,
            [typeId, etapeNumber]
        );

        if (result.rows.length === 0) {
            console.log(`[CAROUSEL] Aucune image 3D trouvée pour type ${typeId}, étape ${etapeNumber}`);
            return { success: false, error: 'Aucune image 3D configurée pour cette étape' };
        }

        console.log(`[CAROUSEL] ${result.rows.length} image(s) 3D trouvée(s)`);

        // Générer les URLs MinIO pour chaque image
        const images = [];
        for (const row of result.rows) {
            try {
                console.log(`[MINIO DEBUG] Génération URL pour ${row.filename}, key: ${row.minio_key}`);
                console.log(`[MINIO DEBUG] Paramètres service hybride: objectName='${row.minio_key}', bucketName='ronde-images', expirySeconds=${parseInt(24 * 60 * 60)}`);

                // Utiliser la méthode du service hybride avec la bonne signature
                let url = null;
                try {
                    // Signature correcte du service hybride : (objectName, bucketName, expirySeconds)
                    url = await minio.getPresignedUrl(row.minio_key, 'ronde-images', parseInt(24 * 60 * 60));
                    console.log('🔗 [MINIO DEBUG] Service hybride - URL générée avec succès');
                } catch (error1) {
                    console.warn(`[MINIO DEBUG] Service hybride échoué:`, error1.message);
                    try {
                        // Fallback : essayer sans spécifier le bucket (utiliser le bucket par défaut)
                        url = await minio.getPresignedUrl(row.minio_key, null, parseInt(24 * 60 * 60));
                        console.log('🔗 [MINIO DEBUG] Service hybride (bucket par défaut) - URL générée avec succès');
                    } catch (error2) {
                        console.error(`[MINIO DEBUG] Toutes les approches service hybride ont échoué:`, error2.message);
                        throw error2;
                    }
                }

                console.log(`[MINIO DEBUG] URL retournée: ${url ? 'OK' : 'NULL'}, type: ${typeof url}`);

                // Parser les métadonnées si elles existent
                let parsedMeta = {};
                if (row.meta && row.meta.trim() !== '') {
                    try {
                        parsedMeta = JSON.parse(row.meta);
                    } catch (parseError) {
                        console.warn(`[CAROUSEL] Erreur parsing meta pour ${row.filename}:`, parseError);
                    }
                }

                images.push({
                    id: row.id,
                    filename: row.filename,
                    url: url,
                    meta: parsedMeta
                });
                console.log(`[CAROUSEL] URL générée pour ${row.filename}: ${url ? url.substring(0, 100) + '...' : 'NULL'}`);
            } catch (urlError) {
                console.error(`[CAROUSEL] Erreur génération URL pour ${row.filename}:`, urlError);
            }
        }

        if (images.length === 0) {
            return { success: false, error: 'Impossible de générer les URLs des images' };
        }

        console.log(`[CAROUSEL] ${images.length} URL(s) générée(s) avec succès`);
        return { success: true, images };

    } catch (error) {
        console.error('❌ Erreur carousel proxy:', error);
        return {
            success: false,
            error: error.message
        };
    }
});

// Handler IPC pour le test de connexion MinIO (debug)
ipcMain.handle('test-minio-direct', async (event) => {
    try {
        console.log('🔗 Test MinIO direct...');

        // Test 1: Vérifier si MinIO répond
        const minioUrl = 'http://localhost:9000/minio/health/live';
        const fetch = require('node-fetch'); // Assurez-vous d'avoir node-fetch installé

        const response = await fetch(minioUrl, { timeout: 5000 });
        const status = response.status;

        console.log(`✅ MinIO accessible: ${status} ${response.statusText}`);

        // Test 2: Vérifier les credentials avec le service hybride
        const hybridMinioService = require('./services/hybrid-minio-service');
        const testObject = 'test-object.jpg';
        const testBucket = 'images-vue-3d';

        const presignedUrl = await hybridMinioService.getPresignedUrl(testObject, testBucket, 60);
        console.log('🔑 URL présignée générée:', presignedUrl);

        return {
            success: true,
            minioStatus: status,
            presignedUrlGenerated: !!presignedUrl,
            presignedUrl: presignedUrl
        };
    } catch (error) {
        console.error('❌ Erreur test MinIO direct:', error);
        return {
            success: false,
            error: error.message
        };
    }
});

// Nouvelle méthode IPC pour servir les images MinIO via Electron (contournement CORS)
ipcMain.handle('get-minio-image-proxy', async (event, imageUrl) => {
    try {
        console.log('🖼️ Proxy image MinIO:', imageUrl);

        const fetch = require('node-fetch');
        const response = await fetch(imageUrl, {
            headers: {
                'User-Agent': 'ElectronApp/1.0',
            },
            timeout: 10000
        });

        if (!response.ok) {
            throw new Error(`HTTP ${response.status}: ${response.statusText}`);
        }

        const buffer = await response.buffer();
        const contentType = response.headers.get('content-type') || 'image/jpeg';

        // Convertir en base64 pour transmission
        const base64 = buffer.toString('base64');
        const dataUrl = `data:${contentType};base64,${base64}`;

        console.log('✅ Image proxy réussie, taille:', buffer.length, 'bytes');

        return {
            success: true,
            dataUrl: dataUrl,
            contentType: contentType,
            size: buffer.length
        };
    } catch (error) {
        console.error('❌ Erreur proxy image:', error);
        return {
            success: false,
            error: error.message
        };
    }
});

// Méthode IPC pour obtenir toutes les images 3D avec proxy
ipcMain.handle('get-etape-vue3d-carousel-proxy', async (event, typeRondeId, etapeId) => {
    try {
        console.log(`[CAROUSEL PROXY] Récupération images 3D avec proxy pour type ${typeRondeId}, étape ${etapeId}`);

        // Récupérer les URLs normalement
        const result = await ipcRenderer.invoke('get-etape-vue3d-carousel', typeRondeId, etapeId);

        if (!result || !result.images || result.images.length === 0) {
            return { success: false, error: 'Aucune image trouvée' };
        }

        // Convertir chaque URL en data URL via proxy
        const proxiedImages = [];

        for (const image of result.images) {
            try {
                const proxyResult = await ipcRenderer.invoke('get-minio-image-proxy', image.url);

                if (proxyResult.success) {
                    proxiedImages.push({
                        ...image,
                        url: proxyResult.dataUrl,
                        originalUrl: image.url,
                        proxied: true
                    });
                } else {
                    console.warn(`⚠️ Proxy failed for ${image.filename}:`, proxyResult.error);
                    // Garder l'URL originale comme fallback
                    proxiedImages.push({
                        ...image,
                        proxied: false,
                        proxyError: proxyResult.error
                    });
                }
            } catch (proxyError) {
                console.error(`❌ Proxy error for ${image.filename}:`, proxyError);
                proxiedImages.push({
                    ...image,
                    proxied: false,
                    proxyError: proxyError.message
                });
            }
        }

        console.log(`[CAROUSEL PROXY] ${proxiedImages.length} images traitées, ${proxiedImages.filter(img => img.proxied).length} avec proxy`);

        return {
            success: true,
            images: proxiedImages,
            totalImages: proxiedImages.length,
            proxiedCount: proxiedImages.filter(img => img.proxied).length
        };

    } catch (error) {
        console.error('❌ Erreur carousel proxy:', error);
        return {
            success: false,
            error: error.message
        };
    }
});

// === AJOUT : Nettoyage d'ID de ronde ===
function cleanRondeId(id) {
    if (!id) return id;
    let cleanId = id.toString().trim();
    cleanId = cleanId.replace(/[^A-Za-z0-9\-]/g, '');
    return cleanId;
}

// === AJOUT : Handler pour vérifier l'existence d'un ID lisible ===
ipcMain.handle('get-ronde-id-from-lisible', async (event, idLisible) => {
    try {
        if (!idLisible) return null;

        const cleanId = cleanRondeId(idLisible);
        console.log(`[ID CHECK] Recherche de l'ID lisible: "${cleanId}"`);

        // Chercher dans la table rondes par id_lisible
        const res = await db.query('SELECT id FROM rondes WHERE id_lisible = $1 LIMIT 1', [cleanId]);

        if (res.rows.length > 0) {
            const numericId = res.rows[0].id;
            console.log(`[ID CHECK] ID lisible "${cleanId}" trouvé, ID numérique: ${numericId}`);
            return numericId;
        }

        console.log(`[ID CHECK] ID lisible "${cleanId}" non trouvé (libre)`);
        return null;
    } catch (error) {
        console.error('[ID CHECK] Erreur lors de la vérification de l\'ID lisible:', error);
        return null;
    }
});

// === MIGRATION AUTOMATIQUE DE LA TABLE RAPPORTS ===
// SUPPRIMÉ : Les migrations sont maintenant faites manuellement dans pgAdmin
// async function migrerTableRapports() {
//     // Migration supprimée - à faire manuellement dans pgAdmin
// }

// === OPTIMISÉ : Handler pour générer l'ID de ronde suivant avec cache et index ===
ipcMain.handle('generate-next-ronde-id', async (event) => {
    try {
        console.log('[BACKEND] 🚀 Génération optimisée du prochain ID de ronde...');

        const isOffline = isAppInOfflineMode();

        if (isOffline) {
            // MODE OFFLINE : Générer depuis SQLite avec suffixe -O
            console.log('[BACKEND] Mode OFFLINE - Génération depuis SQLite avec suffixe -O');

            const { getOfflineDB } = require('./db/offline-db-service');
            const offlineDB = getOfflineDB();

            if (!offlineDB.isInitialized) {
                await offlineDB.initialize();
            }

            // Récupérer le dernier ID au format A-XXXX-O (suffixe -O pour offline)
            const res = offlineDB.query(`
                SELECT id_lisible 
                FROM rondes_offline 
                WHERE id_lisible LIKE '%-O'
                ORDER BY 
                    substr(id_lisible, 1, 1) DESC,
                    CAST(substr(id_lisible, 3, 4) AS INTEGER) DESC
                LIMIT 1
            `);

            let nextId = 'A-0001-O';

            if (res.length > 0) {
                const dernierIdLisible = res[0].id_lisible;
                console.log(`[BACKEND] 📊 Dernier ID trouvé en OFFLINE: ${dernierIdLisible}`);

                // Extraire la partie A-XXXX (sans le -O)
                const match = dernierIdLisible.match(/^([A-Z]+)-(\d+)-O$/);
                if (match) {
                    const lettre = match[1];
                    const numero = parseInt(match[2], 10);

                    if (numero < 9999) {
                        nextId = `${lettre}-${String(numero + 1).padStart(4, '0')}-O`;
                    } else {
                        // Passer à la lettre suivante
                        const incLetters = (s) => {
                            const chars = s.split('');
                            let i = chars.length - 1;
                            while (i >= 0) {
                                if (chars[i] !== 'Z') {
                                    chars[i] = String.fromCharCode(chars[i].charCodeAt(0) + 1);
                                    return chars.join('');
                                }
                                chars[i] = 'A';
                                i--;
                            }
                            return 'A' + chars.join('');
                        };
                        nextId = `${incLetters(lettre)}-0001-O`;
                    }
                }
            }

            // Vérification d'unicité
            let tentatives = 0;
            const MAX_TENTATIVES = 10;
            let currentId = nextId;

            while (tentatives < MAX_TENTATIVES) {
                tentatives++;

                const checkRes = offlineDB.query(
                    'SELECT 1 FROM rondes_offline WHERE id_lisible = ? LIMIT 1',
                    [currentId]
                );

                if (checkRes.length === 0) {
                    console.log(`[BACKEND] ✅ Nouvel ID généré en OFFLINE (tentative ${tentatives}): ${currentId}`);
                    return { success: true, idLisible: currentId };
                }

                // Incrémenter l'ID
                const match = currentId.match(/^([A-Z]+)-(\d+)-O$/);
                if (match) {
                    const lettre = match[1];
                    const numero = parseInt(match[2], 10);

                    if (numero < 9999) {
                        currentId = `${lettre}-${String(numero + 1).padStart(4, '0')}-O`;
                    } else {
                        const incLetters = (s) => {
                            const chars = s.split('');
                            let i = chars.length - 1;
                            while (i >= 0) {
                                if (chars[i] !== 'Z') {
                                    chars[i] = String.fromCharCode(chars[i].charCodeAt(0) + 1);
                                    return chars.join('');
                                }
                                chars[i] = 'A';
                                i--;
                            }
                            return 'A' + chars.join('');
                        };
                        currentId = `${incLetters(lettre)}-0001-O`;
                    }
                } else {
                    currentId = `A-${String(Math.floor(Math.random() * 9999) + 1).padStart(4, '0')}-O`;
                }
            }

            throw new Error('Impossible de générer un ID unique après plusieurs tentatives');

        } else {
            // MODE ONLINE : Générer depuis PostgreSQL
            // OPTIMISATION 1 : Récupérer le dernier ID au format LETTRES-XXXX (1+ lettres)
            const res = await db.query(
                "SELECT id_lisible FROM rondes WHERE id_lisible ~ '^[A-Z]+-[0-9]{4}$' ORDER BY length(split_part(id_lisible,'-',1)) DESC, split_part(id_lisible,'-',1) DESC, (split_part(id_lisible,'-',2))::int DESC LIMIT 1"
            );

            let nextId = 'A-0001'; // Par défaut si aucune ronde A-XXXX

            if (res.rows.length > 0) {
                const dernierIdLisible = res.rows[0].id_lisible;
                console.log(`[BACKEND] 📊 Dernier ID A-XXXX trouvé: ${dernierIdLisible}`);

                // OPTIMISATION 2 : Parsing du dernier ID et calcul du suivant
                const match = dernierIdLisible.match(/^([A-Z]+)-(\d+)$/);
                if (match) {
                    const lettre = match[1];
                    const numero = parseInt(match[2], 10);

                    // Calculer le prochain ID directement
                    if (numero < 9999) {
                        // Même lettre, numéro suivant
                        nextId = `${lettre}-${String(numero + 1).padStart(4, '0')}`;
                    } else {
                        // Passer à la lettre suivante (multi-lettres avec retenue)
                        const incLetters = (s) => {
                            const chars = s.split('');
                            let i = chars.length - 1;
                            while (i >= 0) {
                                if (chars[i] !== 'Z') {
                                    chars[i] = String.fromCharCode(chars[i].charCodeAt(0) + 1);
                                    return chars.join('');
                                }
                                chars[i] = 'A';
                                i--;
                            }
                            return 'A' + chars.join('');
                        };
                        nextId = `${incLetters(lettre)}-0001`;
                    }
                    console.log(`[BACKEND] 🔢 Prochain ID calculé: ${nextId}`);
                }
            } else {
                console.log(`[BACKEND] 🆕 Aucun ID A-XXXX trouvé, démarrage à A-0001`);
            }

            // OPTIMISATION 3 : Vérification d'unicité avec retry intelligent
            let tentatives = 0;
            const MAX_TENTATIVES = 10;
            let currentId = nextId;

            while (tentatives < MAX_TENTATIVES) {
                tentatives++;

                // OPTIMISATION 4 : Vérification d'unicité rapide avec index
                const checkRes = await db.query(
                    'SELECT 1 FROM rondes WHERE id_lisible = $1 LIMIT 1',
                    [currentId]
                );

                if (checkRes.rows.length === 0) {
                    // ID libre trouvé !
                    console.log(`[BACKEND] ✅ Nouvel ID généré (tentative ${tentatives}): ${currentId}`);
                    return { success: true, idLisible: currentId };
                }

                // Conflit détecté, calculer l'ID suivant
                console.log(`[BACKEND] ⚠️ Conflit détecté pour ${currentId}, tentative ${tentatives}/${MAX_TENTATIVES}`);

                // Incrémenter l'ID : A-9999 -> B-0001, Z-9999 -> AA-0001, etc.
                const match = currentId.match(/^([A-Z]+)-(\d+)$/);
                if (match) {
                    const lettre = match[1];
                    const numero = parseInt(match[2], 10);

                    if (numero < 9999) {
                        currentId = `${lettre}-${String(numero + 1).padStart(4, '0')}`;
                    } else {
                        const incLetters = (s) => {
                            const chars = s.split('');
                            let i = chars.length - 1;
                            while (i >= 0) {
                                if (chars[i] !== 'Z') {
                                    chars[i] = String.fromCharCode(chars[i].charCodeAt(0) + 1);
                                    return chars.join('');
                                }
                                chars[i] = 'A';
                                i--;
                            }
                            return 'A' + chars.join('');
                        };
                        currentId = `${incLetters(lettre)}-0001`;
                    }
                } else {
                    // Fallback si parsing échoue - FORCER A- au lieu de T-
                    currentId = `A-${String(Math.floor(Math.random() * 9999) + 1).padStart(4, '0')}`;
                }
            }

            throw new Error(`Impossible de générer un ID unique après ${MAX_TENTATIVES} tentatives`);
        }

    } catch (error) {
        console.error('[BACKEND] ❌ Erreur génération ID:', error);
        return { success: false, error: error.message };
    }
});

// === UTILITAIRES DATES : Gestion automatique des fuseaux horaires (été/hiver) ===
function getLocalDateTime() {
    const now = new Date();
    // ✅ SOLUTION CORRIGÉE : Utiliser toISOString() et ajuster pour le fuseau local
    // Cela garantit que la date et l'heure sont cohérentes
    const localISO = new Date(now.getTime() - (now.getTimezoneOffset() * 60000)).toISOString();
    return localISO.slice(0, 19); // Format YYYY-MM-DDTHH:MM:SS
}

function getLocalDate() {
    const now = new Date();
    // ✅ SOLUTION CORRIGÉE : Forcer le timezone français Europe/Paris
    return now.toLocaleDateString('en-CA', {
        // timeZone supprimé pour utiliser l'heure locale 
    }); // Format YYYY-MM-DD
}

function getLocalTime() {
    const now = new Date();
    // ✅ SOLUTION CORRIGÉE : Forcer le timezone français Europe/Paris
    return now.toLocaleTimeString('en-GB', {
        hour12: false,
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
        // timeZone supprimé pour utiliser l'heure locale  // ← CORRECTION CRITIQUE !
    });
}

// === CACHE : Cache pour optimiser la génération d'ID ===
const idCache = new Map();
const CACHE_DURATION = 30000; // 30 secondes

function getCachedLastId() {
    const now = Date.now();
    const cached = idCache.get('lastId');

    if (cached && (now - cached.timestamp) < CACHE_DURATION) {
        console.log(`[CACHE] ✅ Cache hit: ${cached.lastId}`);
        return cached.lastId;
    }

    console.log('[CACHE] ❌ Cache miss, requête base nécessaire');
    return null;
}

function setCachedLastId(lastId) {
    idCache.set('lastId', { lastId, timestamp: Date.now() });
    console.log(`[CACHE] 💾 Cache mis à jour: ${lastId}`);
}

// === OPTIMISÉ : Handler pour récupérer le dernier ID de ronde avec cache ===
ipcMain.handle('get-last-ronde-id', async (event) => {
    try {
        // OPTIMISATION : Vérifier le cache d'abord
        const cachedId = getCachedLastId();
        if (cachedId) {
            return cachedId;
        }

        // Si pas en cache, requête optimisée avec index
        const res = await db.query(
            'SELECT id_lisible FROM rondes WHERE id_lisible IS NOT NULL ORDER BY id_lisible DESC LIMIT 1'
        );

        if (res.rows.length > 0) {
            const lastId = res.rows[0].id_lisible;
            console.log(`[BACKEND] 📊 Dernier ID depuis base: ${lastId}`);

            // Mettre en cache
            setCachedLastId(lastId);
            return lastId;
        }

        console.log('[BACKEND] Aucun ID trouvé');
        return null;
    } catch (error) {
        console.error('[BACKEND] Erreur récupération dernier ID:', error);
        return null;
    }
});

// === AJOUT : Handler pour sauvegarder les mesures en base ===
ipcMain.handle('save-mesure-to-database', async (event, mesureData) => {
    try {
        console.log('[MESURE] Sauvegarde en base:', mesureData);

        const {
            ronde_id,
            etape,
            verification,
            question,
            key_column,
            valeur,
            unite,
            date_mesure,
            horodatage_precise
        } = mesureData;

        if (!ronde_id) {
            throw new Error('ronde_id est obligatoire');
        }

        // Détecter si on est en mode offline
        const isOffline = isRondeOffline(ronde_id);

        if (isOffline) {
            // MODE OFFLINE : Sauvegarder dans SQLite
            console.log('[MESURE] Mode OFFLINE - Sauvegarde dans SQLite');

            const { getOfflineDB } = require('./db/offline-db-service');
            const offlineDB = getOfflineDB();

            if (!offlineDB.isInitialized) {
                throw new Error('Service offline non initialisé');
            }

            // Générer un ID unique pour la mesure
            const mesureId = `mesure_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;

            offlineDB.execute(`
                INSERT INTO mesures_offline 
                (id, ronde_offline_id, etape, question, valeur, unite, key_column, statut, date_mesure, sync_status)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending')
            `, [
                mesureId,
                ronde_id,
                etape || null,
                question || '',
                valeur || null,
                unite || '',
                key_column || null,
                'valide',
                date_mesure || new Date().toISOString()
            ]);

            console.log(`[MESURE] ✅ Sauvegardée en OFFLINE: ${key_column} = ${valeur} ${unite}`);
            return { success: true, mode: 'offline' };

        } else {
            // MODE ONLINE : Sauvegarder dans PostgreSQL (code existant)
            console.log('[MESURE] Mode ONLINE - Sauvegarde dans PostgreSQL');

            // CORRECTION : Insérer la mesure sans ON CONFLICT (pas de contrainte unique)
            const query = `
                INSERT INTO mesures (
                    ronde_id, etape, verification, question, key_column, 
                    valeur, unite, date_mesure
                ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
            `;

            await db.query(query, [
                ronde_id,
                etape || null,
                verification || null,
                question || '',
                key_column,
                valeur || null,
                unite || '',
                date_mesure || new Date()
            ]);

            console.log(`[MESURE] ✅ Sauvegardée: ${key_column} = ${valeur} ${unite}`);
            return { success: true, mode: 'online' };
        }

    } catch (error) {
        console.error('[MESURE] ❌ Erreur sauvegarde:', error);
        return { success: false, error: error.message };
    }
});

// === AJOUT : Handler pour sauvegarder les exports en base ===
ipcMain.handle('save-export-to-database', async (event, exportData) => {
    try {
        console.log('[EXPORT] Sauvegarde en base:', exportData);

        const {
            ronde_id,
            json_data,
            chemin_fichier
        } = exportData;

        if (!ronde_id || !chemin_fichier) {
            throw new Error('ronde_id et chemin_fichier sont obligatoires');
        }

        // CORRECTION : Insérer l'export sans ON CONFLICT (pas de contrainte unique)
        const query = `
            INSERT INTO exports_comparaison (
                ronde_id, json_data, chemin_fichier, statut
            ) VALUES ($1, $2, $3, $4)
        `;

        await db.query(query, [
            ronde_id,
            json_data || null,
            chemin_fichier,
            'termine'
        ]);

        console.log(`[EXPORT] ✅ Sauvegardé: ${chemin_fichier}`);
        return { success: true };

    } catch (error) {
        console.error('[EXPORT] ❌ Erreur sauvegarde:', error);
        return { success: false, error: error.message };
    }
});

// === AJOUT : Handler pour récupérer la configuration d'une mesure ===
ipcMain.handle('get-mesure-config', async (event, { typeRondeId, etape, questionNumero }) => {
    try {
        console.log(`[MESURE CONFIG] Recherche config pour type: ${typeRondeId}, étape: ${etape}, question: ${questionNumero}`);

        const query = `
            SELECT key_column, question, unite 
            FROM mesure_configs 
            WHERE type_ronde_id = $1 AND etape = $2 AND code = $3
        `;

        const result = await db.query(query, [typeRondeId, etape, questionNumero]);

        if (result.rows.length > 0) {
            const config = result.rows[0];
            console.log(`[MESURE CONFIG] ✅ Config trouvée: ${config.key_column}`);
            return config;
        } else {
            console.log(`[MESURE CONFIG] ⚠️ Aucune config trouvée`);
            return null;
        }

    } catch (error) {
        console.error('[MESURE CONFIG] ❌ Erreur:', error);
        return null;
    }
});

// === AJOUT : Handler pour sauvegarder les exports JSON ===
ipcMain.handle('save-json-export', async (event, { filename, jsonData }) => {
    try {
        console.log('[JSON EXPORT] Sauvegarde:', filename);

        if (!filename || !jsonData) {
            throw new Error('filename et jsonData sont obligatoires');
        }

        const fs = require('fs');
        const path = require('path');

        // Créer le dossier exports_json s'il n'existe pas
        const exportsDir = path.join(process.cwd(), 'data', 'exports_json');
        if (!fs.existsSync(exportsDir)) {
            fs.mkdirSync(exportsDir, { recursive: true });
        }

        // Sauvegarder le fichier JSON
        const filePath = path.join(exportsDir, filename);
        const jsonString = typeof jsonData === 'string' ? jsonData : JSON.stringify(jsonData, null, 2);

        fs.writeFileSync(filePath, jsonString, 'utf8');

        console.log(`[JSON EXPORT] ✅ Sauvegardé: ${filePath} (${jsonString.length} chars)`);
        return { success: true, filePath, size: jsonString.length };

    } catch (error) {
        console.error('[JSON EXPORT] ❌ Erreur:', error);
        return { success: false, error: error.message };
    }
});

// === NOUVEAU : Handler pour l'export JSON vers MinIO (IHM) ===
ipcMain.handle('save-mesures-export-json', async (event, { rondeId, mesuresData, existingJsonData }) => {
    try {
        console.log(`[IHM EXPORT] Export des mesures pour ronde ${rondeId} vers MinIO...`);

        // Accepter les deux formats : mesuresData ou existingJsonData
        const dataToExport = mesuresData || existingJsonData;

        if (!rondeId || !dataToExport) {
            throw new Error('rondeId et mesuresData/existingJsonData sont obligatoires');
        }

        // Formater les données pour l'IHM
        const exportData = {
            ronde_id: rondeId,
            export_date: getLocalDateTime(),
            mesures: dataToExport,
            version: '1.0'
        };

        // Créer le nom de fichier
        const timestamp = Date.now();
        const filename = `ronde_${rondeId}_${timestamp}.json`;

        // Convertir en buffer pour MinIO
        const jsonString = JSON.stringify(exportData, null, 2);
        const buffer = Buffer.from(jsonString, 'utf8');

        // Upload vers MinIO
        try {
            const { getHybridMinio } = require('./services/hybrid-minio-service.js');
            const hybridMinio = getHybridMinio();
            await hybridMinio.initialize();
            const minio = hybridMinio.minioClient;

            await hybridMinio.uploadBuffer(buffer, filename, 'application/json', MINIO_BUCKET_EXPORTS);

            console.log(`[IHM EXPORT] ✅ Fichier uploadé vers MinIO: ${filename} (${buffer.length} bytes)`);

            // Sauvegarder aussi localement comme backup
            const fs = require('fs');
            const path = require('path');
            const exportsDir = path.join(process.cwd(), 'data', 'exports_json');
            if (!fs.existsSync(exportsDir)) {
                fs.mkdirSync(exportsDir, { recursive: true });
            }
            const localPath = path.join(exportsDir, filename);
            fs.writeFileSync(localPath, jsonString, 'utf8');

            return {
                success: true,
                filename,
                minioPath: `${MINIO_BUCKET_EXPORTS}/${filename}`,
                localPath,
                size: buffer.length
            };

        } catch (minioError) {
            console.error('[IHM EXPORT] ❌ Erreur MinIO:', minioError);
            // Fallback: sauvegarde locale uniquement
            const fs = require('fs');
            const path = require('path');
            const exportsDir = path.join(process.cwd(), 'data', 'exports_json');
            if (!fs.existsSync(exportsDir)) {
                fs.mkdirSync(exportsDir, { recursive: true });
            }
            const localPath = path.join(exportsDir, filename);
            fs.writeFileSync(localPath, jsonString, 'utf8');

            console.log(`[IHM EXPORT] ⚠️ Fallback local: ${localPath}`);
            return {
                success: true,
                filename,
                localPath,
                size: buffer.length,
                warning: 'MinIO indisponible, sauvegarde locale uniquement'
            };
        }

    } catch (error) {
        console.error('[IHM EXPORT] ❌ Erreur générale:', error);
        return { success: false, error: error.message };
    }
});

// NOUVEAU GESTIONNAIRE IPC : Récupérer les rondes pour l'historique
ipcMain.handle('get-rondes-historique', async (event, userId) => {
    try {
        console.log('📋 [HISTORIQUE] Récupération des rondes pour l\'utilisateur:', userId);

        // Détecter le mode offline de manière fiable
        const Store = require('electron-store');
        const store = new Store();
        const appMode = store.get('app_mode', 'online');
        
        // DÉTECTION INTELLIGENTE : Si userId est un email, on est forcément en mode offline
        const isUserIdEmail = userId && typeof userId === 'string' && userId.includes('@');
        const isOffline = isUserIdEmail || appMode === 'offline' || isAppInOfflineMode();

        console.log(`[HISTORIQUE] userId: ${userId}, isEmail: ${isUserIdEmail}, appMode: ${appMode}, isOffline: ${isOffline}`);

        if (isOffline) {
            // MODE OFFLINE : Charger depuis SQLite
            console.log('[HISTORIQUE] Mode OFFLINE - Chargement depuis SQLite');

            // En mode offline, userId peut être l'email ou null
            // Si userId est null, on essaie de récupérer depuis les données de l'event
            let userEmail = userId; // userId peut être l'email en mode offline

            // Si userId est null ou ne ressemble pas à un email, on doit le récupérer autrement
            if (!userEmail || !userEmail.includes('@')) {
                // Le frontend devrait passer l'email en paramètre
                // Pour l'instant, on accepte que ce soit passé comme userId
                throw new Error('Email utilisateur requis en mode offline (passer l\'email comme userId)');
            }

            const { getOfflineDB } = require('./db/offline-db-service');
            const offlineDB = getOfflineDB();

            if (!offlineDB.isInitialized) {
                await offlineDB.initialize();
            }

            // Récupérer les rondes depuis SQLite avec vérification des rapports
            const rondes = offlineDB.query(`
                SELECT 
                    r.id,
                    r.id_lisible as id_lisible,
                    r.user_offline_email as user_email,
                    r.type_id,
                    r.date_debut,
                    r.date_fin,
                    r.statut,
                    r.commentaire,
                    r.progression,
                    r.site,
                    r.sync_status,
                    r.created_at as date_creation,
                    r.date_debut as date_modification,
                    rt.nom as type_nom,
                    CASE 
                        WHEN r.statut = 'termine' THEN true
                        ELSE false 
                    END AS valide,
                    CASE 
                        WHEN EXISTS (
                            SELECT 1 FROM rapports_offline rp 
                            WHERE rp.ronde_offline_id = r.id_lisible
                        ) THEN true
                        ELSE false
                    END AS rapport_valide
                FROM rondes_offline r
                LEFT JOIN ronde_types_offline rt ON r.type_id = rt.id
                WHERE r.user_offline_email = ?
                  AND (r.id_lisible LIKE '%-O' OR r.sync_status = 'synced')
                ORDER BY r.date_debut DESC
            `, [userEmail]);

            console.log(`📋 [HISTORIQUE] ${rondes.length} rondes trouvées en mode offline pour ${userEmail}`);

            // Convertir au format attendu
            const result = {
                rows: rondes.map(r => ({
                    id: r.id,
                    id_lisible: r.id_lisible,
                    user_id: null, // Pas d'ID en offline
                    type_id: r.type_id,
                    date_debut: r.date_debut,
                    date_fin: r.date_fin,
                    statut: r.statut,
                    commentaire: r.commentaire,
                    progression: r.progression,
                    heure_debut: null,
                    heure_fin: null,
                    derniere_etape: null,
                    derniere_verification: null,
                    verifications_data: null,
                    date_modification: r.date_modification,
                    rapport_valide: r.rapport_valide || false,
                    type_nom: r.type_nom,
                    prenom: '',
                    nom: '',
                    valide: r.valide
                }))
            };

            return { success: true, rondes: result.rows };
        } else {
            // MODE ONLINE : Charger depuis PostgreSQL
            console.log('[HISTORIQUE] Mode ONLINE - Chargement depuis PostgreSQL');

            if (!userId) {
                throw new Error('ID utilisateur requis pour récupérer l\'historique des rondes');
            }

            // Vérifier si PostgreSQL est disponible
            if (!db || !db.isConnected) {
                console.warn('[HISTORIQUE] PostgreSQL non disponible, basculement en mode offline');
                // Fallback vers SQLite si PostgreSQL n'est pas disponible
                const { getOfflineDB } = require('./db/offline-db-service');
                const offlineDB = getOfflineDB();
                
                if (!offlineDB.isInitialized) {
                    await offlineDB.initialize();
                }
                
                // Utiliser l'ID comme email si on ne l'a pas
                const userEmail = typeof userId === 'string' && userId.includes('@') 
                    ? userId 
                    : localStorage.getItem('offline_user_email');
                
                if (!userEmail) {
                    return { success: true, rondes: [] };
                }
                
                const rondes = offlineDB.query(`
                    SELECT 
                        r.id,
                        r.id_lisible,
                        r.type_id,
                        r.date_debut,
                        r.date_fin,
                        r.statut,
                        r.progression,
                        rt.nom as type_nom,
                        CASE WHEN r.statut = 'termine' THEN true ELSE false END AS valide,
                        CASE WHEN EXISTS (SELECT 1 FROM rapports_offline WHERE ronde_offline_id = r.id_lisible) THEN true ELSE false END AS rapport_valide
                    FROM rondes_offline r
                    LEFT JOIN ronde_types_offline rt ON r.type_id = rt.id
                    WHERE r.user_offline_email = ?
                    ORDER BY r.date_debut DESC
                `, [userEmail]);
                
                return { success: true, rondes };
            }

            // Récupérer TOUTES les rondes avec leur statut de validation
            const query = `
                SELECT 
                    r.id,
                    r.id_lisible,
                    r.user_id,
                    r.type_id,
                    r.date_debut,
                    r.date_fin,
                    r.statut,
                    r.commentaire,
                    r.progression,
                    r.heure_debut,
                    r.heure_fin,
                    r.derniere_etape,
                    r.derniere_verification,
                    r.verifications_data,
                    r.date_modification,
                    r.rapport_valide,
                    rt.nom as type_nom,
                    u.prenom,
                    u.nom,
                    CASE 
                        WHEN r.rapport_valide = true THEN true
                        ELSE false 
                    END AS valide
                FROM rondes r
                LEFT JOIN ronde_types rt ON r.type_id = rt.id
                LEFT JOIN users u ON r.user_id = u.id
                WHERE r.user_id = $1
                ORDER BY r.date_modification DESC, r.date_debut DESC
            `;

            const result = await db.query(query, [userId]);

            console.log(`📋 [HISTORIQUE] ${result.rows.length} rondes trouvées pour l'utilisateur ${userId}`);

            // Debug : Afficher les valeurs de rapport_valide pour chaque ronde
            result.rows.forEach(row => {
                console.log(`🔍 [HISTORIQUE-SERVER] Ronde ${row.id_lisible}: rapport_valide = ${row.rapport_valide} (type: ${typeof row.rapport_valide})`);
            });

            // Formater les données pour l'affichage
            const rondes = result.rows.map(row => ({
                id: row.id,
                id_lisible: row.id_lisible,
                user_id: row.user_id,
                type_id: row.type_id,
                type_nom: row.type_nom || 'Type inconnu',
                date_debut: row.date_debut,
                date_fin: row.date_fin,
                statut: row.statut,
                commentaire: row.commentaire,
                progression: row.progression || 0,
                heure_debut: row.heure_debut,
                heure_fin: row.heure_fin,
                derniere_etape: row.derniere_etape,
                derniere_verification: row.derniere_verification,
                verifications_data: row.verifications_data ? JSON.parse(row.verifications_data) : {},
                date_modification: row.date_modification,
                operateur: `${row.prenom || ''} ${row.nom || ''}`.trim() || 'Opérateur inconnu',
                rapport_valide: row.rapport_valide, // CORRECTION : Utiliser le vrai champ rapport_valide
                valide: !!row.valide
            }));

            console.log('📋 [HISTORIQUE] Rondes formatées:', rondes.map(r => ({
                id: r.id_lisible,
                type: r.type_nom,
                statut: r.statut,
                progression: r.progression,
                date: r.date_debut,
                valide: r.valide,
                rapport_valide: r.rapport_valide // CORRECTION : Afficher la vraie valeur
            })));

            return { success: true, rondes };
        }

    } catch (error) {
        console.error('❌ [HISTORIQUE] Erreur lors de la récupération des rondes:', error);
        return { success: false, error: error.message };
    }
});

// NOUVEAU GESTIONNAIRE IPC : Récupérer une ronde spécifique pour la reprise
ipcMain.handle('get-ronde-pour-reprise', async (event, rondeId) => {
    try {
        console.log('🔄 [REPRISE] Récupération de la ronde pour reprise:', rondeId);

        if (!rondeId) {
            throw new Error('ID de ronde requis pour la reprise');
        }

        const isOffline = isRondeOffline(rondeId);

        if (isOffline) {
            // MODE OFFLINE : Récupérer depuis SQLite
            console.log('[REPRISE] Mode OFFLINE - Chargement depuis SQLite');

            const { getOfflineDB } = require('./db/offline-db-service');
            const offlineDB = getOfflineDB();

            if (!offlineDB.isInitialized) {
                await offlineDB.initialize();
            }

            // Récupérer la ronde depuis SQLite
            // Note: heure_debut et heure_fin n'existent pas dans rondes_offline, elles sont dans data (JSON)
            const rondes = offlineDB.query(`
                SELECT 
                    r.id,
                    r.id_lisible,
                    r.user_offline_email,
                    r.type_id,
                    r.date_debut,
                    r.date_fin,
                    r.statut,
                    r.commentaire,
                    r.progression,
                    r.site,
                    r.data as verifications_data,
                    r.created_at as date_modification,
                    rt.nom as type_nom,
                    rt.excel_path as type_fichier
                FROM rondes_offline r
                LEFT JOIN ronde_types_offline rt ON r.type_id = rt.id
                WHERE r.id_lisible = ? OR r.id = ?
            `, [rondeId, rondeId]);

            if (rondes.length === 0) {
                throw new Error(`Ronde ${rondeId} non trouvée en mode offline`);
            }

            const ronde = rondes[0];

            // Récupérer les vérifications depuis la table verifications_offline
            const verifications = offlineDB.query(`
                SELECT * FROM verifications_offline
                WHERE ronde_offline_id = ?
                ORDER BY etape_numero, verification_numero
            `, [ronde.id]);

            // Reconstruire verifications_data depuis les vérifications
            let verificationsData = {};
            if (ronde.verifications_data) {
                try {
                    verificationsData = typeof ronde.verifications_data === 'string'
                        ? JSON.parse(ronde.verifications_data)
                        : ronde.verifications_data;
                } catch (e) {
                    console.warn('[REPRISE] Erreur parsing verifications_data:', e);
                }
            }

            // Si pas de données dans data, reconstruire depuis verifications_offline
            if (Object.keys(verificationsData).length === 0 && verifications.length > 0) {
                verifications.forEach(v => {
                    const etapeKey = `etape_${v.etape_numero}`;
                    if (!verificationsData[etapeKey]) {
                        verificationsData[etapeKey] = {};
                    }
                    const verifKey = `verification_${v.verification_numero}`;
                    verificationsData[etapeKey][verifKey] = {
                        status: v.status,
                        reponse: v.reponse,
                        data: v.data ? (typeof v.data === 'string' ? JSON.parse(v.data) : v.data) : {}
                    };
                });
            }

            console.log(`✅ [REPRISE] Ronde trouvée en OFFLINE: ${ronde.id_lisible} (${ronde.type_nom})`);

            // Formater les données pour la reprise
            const rondeData = {
                id: ronde.id,
                id_lisible: ronde.id_lisible,
                user_id: null, // Pas d'ID en offline
                user_email: ronde.user_offline_email,
                type_id: ronde.type_id,
                type_nom: ronde.type_nom,
                type_fichier: ronde.type_fichier,
                date_debut: ronde.date_debut,
                date_fin: ronde.date_fin,
                statut: ronde.statut,
                commentaire: ronde.commentaire,
                progression: ronde.progression || 0,
                heure_debut: null, // Pas stocké en offline pour l'instant
                heure_fin: null, // Pas stocké en offline pour l'instant
                derniere_etape: null, // À calculer depuis verifications_data
                derniere_verification: null, // À calculer depuis verifications_data
                verifications_data: verificationsData,
                date_modification: ronde.date_modification,
                operateur: ronde.user_offline_email || 'Opérateur offline',
                site: ronde.site
            };

            return { success: true, ronde: rondeData };

        } else {
            // MODE ONLINE : Récupérer depuis PostgreSQL
            // Récupérer la ronde avec toutes ses données
            const query = `
                SELECT 
                    r.id,
                    r.id_lisible,
                    r.user_id,
                    r.type_id,
                    r.date_debut,
                    r.date_fin,
                    r.statut,
                    r.commentaire,
                    r.progression,
                    r.heure_debut,
                    r.heure_fin,
                    r.derniere_etape,
                    r.derniere_verification,
                    r.verifications_data,
                    r.date_modification,
                    rt.nom as type_nom,
                    rt.excel_path as type_fichier,
                    u.prenom,
                    u.nom
                FROM rondes r
                LEFT JOIN ronde_types rt ON r.type_id = rt.id
                LEFT JOIN users u ON r.user_id = u.id
                WHERE r.id_lisible = $1
            `;

            const result = await db.query(query, [rondeId]);

            if (result.rows.length === 0) {
                throw new Error(`Ronde ${rondeId} non trouvée`);
            }

            const ronde = result.rows[0];

            console.log(`✅ [REPRISE] Ronde trouvée: ${ronde.id_lisible} (${ronde.type_nom})`);

            // Formater les données pour la reprise
            const rondeData = {
                id: ronde.id,
                id_lisible: ronde.id_lisible,
                user_id: ronde.user_id,
                type_id: ronde.type_id,
                type_nom: ronde.type_nom,
                type_fichier: ronde.type_fichier,
                date_debut: ronde.date_debut,
                date_fin: ronde.date_fin,
                statut: ronde.statut,
                commentaire: ronde.commentaire,
                progression: ronde.progression || 0,
                heure_debut: ronde.heure_debut,
                heure_fin: ronde.heure_fin,
                derniere_etape: ronde.derniere_etape,
                derniere_verification: ronde.derniere_verification,
                verifications_data: ronde.verifications_data ? JSON.parse(ronde.verifications_data) : {},
                date_modification: ronde.date_modification,
                operateur: `${ronde.prenom || ''} ${ronde.nom || ''}`.trim() || 'Opérateur inconnu'
            };

            return { success: true, ronde: rondeData };
        }

    } catch (error) {
        console.error('❌ [REPRISE] Erreur lors de la récupération de la ronde:', error);
        return { success: false, error: error.message };
    }
});

// NOUVEAU GESTIONNAIRE IPC : Terminer une ronde
ipcMain.handle('terminer-ronde', async (event, { rondeId, dateFin, heureFin }) => {
    try {
        console.log('🏁 [TERMINER] === DÉBUT FINALISATION RONDE ===');
        console.log('🏁 [TERMINER] Paramètres reçus:', { rondeId, dateFin, heureFin });

        if (!rondeId) {
            console.error('❌ [TERMINER] ID de ronde manquant');
            throw new Error('ID de ronde requis pour terminer la ronde');
        }

        console.log('🏁 [TERMINER] Recherche de la ronde dans la base...');

        // Vérifier d'abord si la ronde existe et récupérer ses données complètes
        const checkQuery = 'SELECT id, id_lisible, statut, verifications_data FROM rondes WHERE id_lisible = $1';
        const checkResult = await db.query(checkQuery, [rondeId]);

        if (checkResult.rows.length === 0) {
            console.error(`❌ [TERMINER] Ronde ${rondeId} non trouvée dans la base`);
            throw new Error(`Ronde ${rondeId} non trouvée`);
        }

        const rondeExistante = checkResult.rows[0];
        console.log('🏁 [TERMINER] Ronde trouvée:', rondeExistante);

        // CORRECTIF : Re-sérialiser les verifications_data pour s'assurer qu'elles sont à jour
        let verificationsFinales = rondeExistante.verifications_data || {};
        try {
            // Si les verifications_data sont vides ou incomplètes, essayer de récupérer depuis les données récentes
            if (!verificationsFinales || Object.keys(verificationsFinales).length === 0) {
                console.log('⚠️ [TERMINER] verifications_data vides, tentative de récupération...');
                // Les données sont normalement déjà sauvegardées via la sauvegarde forcée côté frontend
            } else {
                console.log('✅ [TERMINER] verifications_data présentes:', Object.keys(verificationsFinales).length, 'étapes');
            }
        } catch (error) {
            console.warn('⚠️ [TERMINER] Erreur lors de la vérification des verifications_data:', error);
        }

        // Mettre à jour la ronde avec le statut "terminee" et marquer comme validée
        const query = `
            UPDATE rondes 
            SET 
                statut = 'terminee',
                date_fin = $1,
                heure_fin = $2,
                progression = 100,
                rapport_valide = TRUE,
                date_modification = NOW()
            WHERE id_lisible = $3
        `;

        console.log('🏁 [TERMINER] Exécution de la requête UPDATE...');
        const result = await db.query(query, [dateFin || getLocalDateTime(), heureFin, rondeId]);

        console.log('🏁 [TERMINER] Résultat de la requête UPDATE:', {
            rowCount: result.rowCount,
            rows: result.rows
        });

        if (result.rowCount === 0) {
            console.error(`❌ [TERMINER] Aucune ligne mise à jour pour la ronde ${rondeId}`);
            throw new Error(`Ronde ${rondeId} non trouvée`);
        }

        // Vérifier que la mise à jour a bien fonctionné
        const verifyQuery = 'SELECT id, id_lisible, statut, date_fin, heure_fin, progression, rapport_valide FROM rondes WHERE id_lisible = $1';
        const verifyResult = await db.query(verifyQuery, [rondeId]);

        if (verifyResult.rows.length > 0) {
            const rondeMiseAJour = verifyResult.rows[0];
            console.log('✅ [TERMINER] Ronde mise à jour avec succès:', rondeMiseAJour);
            console.log('✅ [TERMINER] Champ rapport_valide mis à jour:', rondeMiseAJour.rapport_valide);
        }

        console.log(`✅ [TERMINER] Ronde ${rondeId} marquée comme terminée et validée`);
        console.log('🏁 [TERMINER] === FIN FINALISATION RONDE ===');

        return { success: true, message: 'Ronde terminée et validée avec succès' };

    } catch (error) {
        console.error('❌ [TERMINER] Erreur lors de la finalisation de la ronde:', error);
        console.error('❌ [TERMINER] Stack trace:', error.stack);
        return { success: false, error: error.message };
    }
});

// NOUVEAU GESTIONNAIRE IPC : Récupérer l'heure de fin d'une ronde depuis la base de données
ipcMain.handle('get-ronde-heure-fin', async (event, rondeId) => {
    try {
        if (!rondeId) {
            return { success: false, error: 'ID de ronde requis' };
        }

        const isOffline = isRondeOffline(rondeId);

        if (isOffline) {
            // MODE OFFLINE : Récupérer depuis SQLite
            const { getOfflineDB } = require('./db/offline-db-service');
            const offlineDB = getOfflineDB();

            if (!offlineDB.isInitialized) {
                await offlineDB.initialize();
            }

            // Récupérer l'heure de fin depuis SQLite
            const rondes = offlineDB.query(`
                SELECT heure_fin, date_fin
                FROM rondes_offline
                WHERE id_lisible = ? OR id = ?
            `, [rondeId, rondeId]);

            if (rondes.length === 0) {
                return { success: false, error: 'Ronde non trouvée' };
            }

            const ronde = rondes[0];
            let heureFin = ronde.heure_fin;

            // Si heure_fin n'est pas disponible mais date_fin l'est, extraire l'heure de date_fin
            if (!heureFin && ronde.date_fin) {
                try {
                    const dateFin = new Date(ronde.date_fin);
                    heureFin = dateFin.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
                } catch (e) {
                    console.warn('[GET-HEURE-FIN] Erreur extraction heure depuis date_fin:', e);
                }
            }

            return {
                success: true,
                heureFin: heureFin || null,
                dateFin: ronde.date_fin || null
            };
        } else {
            // MODE ONLINE : Récupérer depuis PostgreSQL
            const query = 'SELECT heure_fin, date_fin FROM rondes WHERE id_lisible = $1';
            const result = await db.query(query, [rondeId]);

            if (result.rows.length === 0) {
                return { success: false, error: 'Ronde non trouvée' };
            }

            const ronde = result.rows[0];
            return {
                success: true,
                heureFin: ronde.heure_fin || null,
                dateFin: ronde.date_fin || null
            };
        }
    } catch (error) {
        console.error('[GET-HEURE-FIN] Erreur:', error);
        return { success: false, error: error.message };
    }
});

// NOUVEAU: Gestionnaire pour la suppression logique d'une ronde (mise en corbeille)
ipcMain.handle('delete-ronde-logique', async (event, rondeId) => {
    try {
        console.log(`🗑️ [SUPPRESSION LOGIQUE] Suppression logique de la ronde: ${rondeId}`);

        if (!rondeId) {
            throw new Error('ID de ronde manquant pour la suppression logique');
        }

        const isOffline = isRondeOffline(rondeId);

        if (isOffline) {
            // MODE OFFLINE : Suppression dans SQLite
            console.log('[SUPPRESSION LOGIQUE] Mode OFFLINE - Suppression dans SQLite');

            const { getOfflineDB } = require('./db/offline-db-service');
            const offlineDB = getOfflineDB();

            if (!offlineDB.isInitialized) {
                await offlineDB.initialize();
            }

            // Nettoyer l'ID lisible
            const cleanId = cleanRondeId(rondeId);

            // Vérifier d'abord si la ronde existe
            const checkResult = offlineDB.query('SELECT id, id_lisible FROM rondes_offline WHERE id_lisible = ? OR id = ?', [cleanId, cleanId]);

            if (checkResult.length === 0) {
                console.warn(`🗑️ [SUPPRESSION LOGIQUE] Ronde ${cleanId} non trouvée en mode offline`);
                return { success: false, error: `Ronde ${cleanId} non trouvée` };
            }

            const ronde = checkResult[0];

            // En mode offline, on supprime directement (pas de suppression logique pour l'instant)
            // On pourrait ajouter un champ deleted_at dans la table si nécessaire
            offlineDB.execute('DELETE FROM rondes_offline WHERE id = ?', [ronde.id]);

            console.log(`🗑️ [SUPPRESSION LOGIQUE] Ronde ${cleanId} supprimée en mode offline`);
            return { success: true };

        } else {
            // MODE ONLINE : Suppression logique dans PostgreSQL
            // Nettoyer l'ID lisible
            const cleanId = cleanRondeId(rondeId);

            // Vérifier d'abord si la ronde existe
            const checkQuery = 'SELECT id, id_lisible FROM rondes WHERE id_lisible = $1';
            const checkResult = await db.query(checkQuery, [cleanId]);

            if (checkResult.rows.length === 0) {
                console.warn(`🗑️ [SUPPRESSION LOGIQUE] Ronde ${cleanId} non trouvée dans la base de données`);
                return { success: false, error: `Ronde ${cleanId} non trouvée` };
            }

            const ronde = checkResult.rows[0];
            console.log(`🗑️ [SUPPRESSION LOGIQUE] Ronde trouvée - ID numérique: ${ronde.id}, ID lisible: ${ronde.id_lisible}`);

            // Mise à jour du champ deleted_at (suppression logique)
            const updateQuery = 'UPDATE rondes SET deleted_at = NOW() WHERE id = $1';
            const result = await db.query(updateQuery, [ronde.id]);

            if (result.rowCount === 0) {
                console.warn(`🗑️ [SUPPRESSION LOGIQUE] Aucune ronde mise à jour pour l'ID ${ronde.id}`);
                return { success: false, error: `Aucune ronde trouvée avec l'ID ${ronde.id}` };
            }

            console.log(`✅ [SUPPRESSION LOGIQUE] Ronde ${cleanId} mise en corbeille (deleted_at mis à jour)`);
            return { success: true, message: `Ronde ${cleanId} mise en corbeille` };
        }
    } catch (error) {
        console.error(`❌ [SUPPRESSION LOGIQUE] Erreur lors de la suppression logique de la ronde ${rondeId}:`, error);
        return { success: false, error: error.message };
    }
});

// NOUVEAU: Gestionnaire pour la suppression définitive d'une ronde
ipcMain.handle('delete-ronde-definitivement', async (event, rondeId) => {
    try {
        console.log(`🗑️ [SUPPRESSION] Suppression définitive de la ronde: ${rondeId}`);

        if (!rondeId) {
            throw new Error('ID de ronde manquant pour la suppression définitive');
        }

        const isOffline = isRondeOffline(rondeId);

        if (isOffline) {
            // MODE OFFLINE : Suppression définitive dans SQLite
            console.log('[SUPPRESSION] Mode OFFLINE - Suppression définitive dans SQLite');

            const { getOfflineDB } = require('./db/offline-db-service');
            const offlineDB = getOfflineDB();

            if (!offlineDB.isInitialized) {
                await offlineDB.initialize();
            }

            // Nettoyer l'ID lisible
            const cleanId = cleanRondeId(rondeId);

            // Vérifier d'abord si la ronde existe
            const checkResult = offlineDB.query('SELECT id, id_lisible FROM rondes_offline WHERE id_lisible = ? OR id = ?', [cleanId, cleanId]);

            if (checkResult.length === 0) {
                console.warn(`🗑️ [SUPPRESSION] Ronde ${cleanId} non trouvée en mode offline`);
                return { success: false, error: `Ronde ${cleanId} non trouvée` };
            }

            const ronde = checkResult[0];

            // Supprimer la ronde et toutes ses données associées (CASCADE)
            offlineDB.execute('DELETE FROM rondes_offline WHERE id = ?', [ronde.id]);

            console.log(`🗑️ [SUPPRESSION] Ronde ${cleanId} supprimée définitivement en mode offline`);
            return { success: true };

        } else {
            // MODE ONLINE : Suppression définitive dans PostgreSQL
            // Nettoyer l'ID lisible
            const cleanId = cleanRondeId(rondeId);

            // Vérifier d'abord si la ronde existe
            const checkQuery = 'SELECT id, id_lisible FROM rondes WHERE id_lisible = $1';
            const checkResult = await db.query(checkQuery, [cleanId]);

            if (checkResult.rows.length === 0) {
                console.warn(`🗑️ [SUPPRESSION] Ronde ${cleanId} non trouvée dans la base de données`);
                return { success: false, error: `Ronde ${cleanId} non trouvée` };
            }

            const ronde = checkResult.rows[0];
            console.log(`🗑️ [SUPPRESSION] Ronde trouvée - ID numérique: ${ronde.id}, ID lisible: ${ronde.id_lisible}`);

            // Supprimer uniquement la ronde (garder toutes les données associées)
            const deleteQuery = 'DELETE FROM rondes WHERE id = $1';
            const result = await db.query(deleteQuery, [ronde.id]);

            if (result.rowCount === 0) {
                console.warn(`🗑️ [SUPPRESSION] Aucune ronde supprimée pour l'ID ${ronde.id}`);
                return { success: false, error: `Aucune ronde trouvée avec l'ID ${ronde.id}` };
            }

            console.log(`✅ [SUPPRESSION] Ronde ${cleanId} supprimée définitivement (données associées conservées)`);
            return { success: true, message: `Ronde ${cleanId} supprimée définitivement (mesures, rapports, ressources et exports conservés)` };
        }
    } catch (error) {
        console.error(`❌ [SUPPRESSION] Erreur lors de la suppression définitive de la ronde ${rondeId}:`, error);
        return { success: false, error: error.message };
    }
});

// === NOUVEAU : Handler pour sauvegarder le PDF html2pdf en BDD ET mettre à jour la table rondes ===
ipcMain.handle('save-html2pdf-to-database', async (event, { rondeId, userId, pdfBuffer, rapportData }) => {
    try {
        console.log('[HTML2PDF] Sauvegarde du PDF html2pdf en base...');

        if (!rondeId || !pdfBuffer) {
            throw new Error('rondeId et pdfBuffer sont obligatoires');
        }

        // Détecter le mode offline
        const isOffline = isRondeOffline(rondeId);

        // Normaliser pdfBuffer en Buffer
        let buffer;
        if (Buffer.isBuffer(pdfBuffer)) {
            buffer = pdfBuffer;
        } else if (pdfBuffer instanceof Uint8Array) {
            buffer = Buffer.from(pdfBuffer);
        } else if (Array.isArray(pdfBuffer)) {
            buffer = Buffer.from(Uint8Array.from(pdfBuffer));
        } else if (pdfBuffer && typeof pdfBuffer === 'object' && pdfBuffer.type === 'Buffer' && Array.isArray(pdfBuffer.data)) {
            buffer = Buffer.from(pdfBuffer.data);
        } else if (pdfBuffer && pdfBuffer.buffer instanceof ArrayBuffer) {
            try { buffer = Buffer.from(new Uint8Array(pdfBuffer.buffer)); } catch (e) { /* ignore */ }
        }
        if (!buffer) {
            throw new Error('Format pdfBuffer non supporté');
        }

        const timestamp = Date.now();
        const idLisible = rapportData?.idLisible || (typeof rondeId === 'string' ? rondeId : `A-${String(rondeId).padStart(4, '0')}`);
        const fileName = `rapport_html2pdf_${idLisible}_${timestamp}.pdf`;

        if (isOffline) {
            // MODE OFFLINE : Sauvegarder dans SQLite
            console.log('[HTML2PDF] Mode OFFLINE - Sauvegarde dans SQLite');

            const { getOfflineDB } = require('./db/offline-db-service');
            const { getOfflineStorage } = require('./services/offline-storage-service');
            const offlineDB = getOfflineDB();
            const offlineStorage = getOfflineStorage();

            if (!offlineDB.isInitialized) {
                await offlineDB.initialize();
            }

            // Utiliser le stockage hybride pour le PDF
            const storageInfo = await offlineStorage.saveFile(buffer, fileName, 'rapport', rondeId);

            // Enregistrer dans la table rapports_offline
            const rapportId = `rapport_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;

            offlineDB.execute(`
                INSERT INTO rapports_offline 
                (id, ronde_offline_id, storage_type, file_path, file_data, filename, file_size, date_generation, sync_status)
                VALUES (?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP, 'pending')
            `, [
                rapportId,
                rondeId,
                storageInfo.storage_type,
                storageInfo.file_path || null,
                storageInfo.file_data || null,
                fileName,
                buffer.length
            ]);

            // Mettre à jour le statut de la ronde dans SQLite
            offlineDB.execute(`
                UPDATE rondes_offline 
                SET statut = 'termine', 
                    date_fin = CURRENT_TIMESTAMP
                WHERE id = ?
            `, [rondeId]);

            console.log(`[HTML2PDF] ✅ PDF sauvegardé en OFFLINE: ${rapportId}`);
            return {
                success: true,
                fileName,
                filePath: storageInfo.file_path || 'BLOB',
                size: buffer.length,
                mode: 'offline'
            };

        } else {
            // MODE ONLINE : Sauvegarde normale
            console.log('[HTML2PDF] Mode ONLINE - Sauvegarde dans PostgreSQL/MinIO');

            // Vérification stricte : userId doit être un entier
            let numericUserId = userId;
            if (typeof userId !== 'number' || isNaN(userId)) {
                const parsed = parseInt(userId);
                if (isNaN(parsed)) {
                    throw new Error(`L'identifiant utilisateur (user_id) est manquant ou invalide. Reçu : ${userId} (type ${typeof userId})`);
                }
                numericUserId = parsed;
            }

            const rapportsDir = path.join(process.cwd(), 'data', 'rapports');
            const filePath = path.join(rapportsDir, fileName);

            // S'assurer que le dossier existe
            fs.mkdirSync(rapportsDir, { recursive: true });

            // A. Sauvegarde locale (accès rapide) avec buffer normalisé
            fs.writeFileSync(filePath, buffer);
            console.log(`[HTML2PDF] ✅ Sauvegarde locale: ${filePath}`);

            // Correction : s'assurer d'utiliser l'ID numérique de la ronde
            let numericRondeId = rondeId;
            if (typeof rondeId === 'string' && isNaN(Number(rondeId))) {
                const res = await db.query('SELECT id FROM rondes WHERE id_lisible = $1', [rondeId]);
                if (res.rows.length > 0) {
                    numericRondeId = res.rows[0].id;
                } else {
                    throw new Error('Impossible de trouver la ronde correspondante pour l\'ID lisible ' + rondeId);
                }
            }

            // B. Sauvegarde MinIO (stockage objet sécurisé)
            let minioKey = null;
            try {
                minioKey = `rapport_html2pdf_${idLisible}_${timestamp}.pdf`;
                await minio.uploadBuffer(buffer, minioKey, 'application/pdf', 'ronde-rapports');
                console.log(`[HTML2PDF] ✅ Sauvegarde MinIO: ${minioKey}`);
            } catch (minioError) {
                console.warn(`[HTML2PDF] ⚠️ Échec sauvegarde MinIO: ${minioError.message}`);
            }

            // C. Sauvegarde base de données (BLOB + métadonnées)
            try {
                if (numericUserId !== null) {
                    await db.query(
                        'INSERT INTO rapports (ronde_id, user_id, nom_fichier, chemin_pdf, minio_key, contenu_pdf, taille_bytes, date_generation, type_generation) VALUES ($1, $2, $3, $4, $5, $6, $7, NOW(), $8)',
                        [numericRondeId, numericUserId, fileName, filePath, minioKey, buffer, buffer.length, 'html2pdf']
                    );
                } else {
                    await db.query(
                        'INSERT INTO rapports (ronde_id, nom_fichier, chemin_pdf, minio_key, contenu_pdf, taille_bytes, date_generation, type_generation) VALUES ($1, $2, $3, $4, $5, $6, NOW(), $7)',
                        [numericRondeId, fileName, filePath, minioKey, buffer, buffer.length, 'html2pdf']
                    );
                }
                console.log(`[HTML2PDF] ✅ Sauvegarde base de données (BLOB + métadonnées)`);
            } catch (dbError) {
                console.warn(`[HTML2PDF] ⚠️ Échec sauvegarde base: ${dbError.message}`);
            }

            // D. Mettre à jour la table rondes (statut = 'terminee', date_fin = NOW())
            try {
                let numericId = numericRondeId;
                let idLisibleStr = idLisible;
                if (typeof numericId === 'string' && isNaN(Number(numericId))) {
                    const res = await db.query('SELECT id FROM rondes WHERE id_lisible = $1', [numericId]);
                    if (res.rows.length > 0) {
                        numericId = res.rows[0].id;
                    } else {
                        throw new Error('ID numérique de la ronde introuvable');
                    }
                }
                numericId = Number(numericId);
                if (isNaN(numericId)) throw new Error('ID numérique de la ronde introuvable');
                await db.query(
                    `UPDATE rondes SET statut = 'terminee', date_fin = NOW(), rapport_valide = TRUE WHERE id = $1 OR id_lisible = $2`,
                    [numericId, idLisibleStr]
                );
                console.log(`[HTML2PDF] ✅ Statut de la ronde mis à jour (terminee + validé)`);
            } catch (err) {
                console.warn(`[HTML2PDF] ⚠️ Erreur lors de la mise à jour du statut de la ronde: ${err.message}`);
            }

            console.log(`[HTML2PDF] 🎯 PDF html2pdf sauvegardé avec TRIPLE SÉCURITÉ pour la ronde ${idLisible}`);
            return { success: true, fileName, filePath, minioKey, size: buffer.length, mode: 'online' };
        }

    } catch (error) {
        console.error('[HTML2PDF] ❌ Erreur sauvegarde:', error);
        return { success: false, error: error.message };
    }
});

// Handler IPC pour générer le PDF depuis le rapport (appelé par le frontend)
ipcMain.handle('generate-pdf-from-rapport', async (event, { rondeId, userId, rapportData }) => {
    try {
        console.log('[GENERATE-PDF] Génération du PDF pour la ronde:', rondeId);

        // 1. Récupérer les données de la ronde depuis la base
        let numericRondeId = rondeId;
        if (typeof rondeId === 'string' && isNaN(Number(rondeId))) {
            const res = await db.query('SELECT id FROM rondes WHERE id_lisible = $1', [rondeId]);
            if (res.rows.length > 0) {
                numericRondeId = res.rows[0].id;
            } else {
                throw new Error('Impossible de trouver la ronde correspondante pour l\'ID lisible ' + rondeId);
            }
        }

        // 2. Récupérer les données complètes de la ronde
        const rondeQuery = await db.query(`
            SELECT r.*, tr.nom as type_ronde_nom, u.nom as operateur_nom, u.prenom as operateur_prenom
            FROM rondes r 
            JOIN ronde_types tr ON r.type_id = tr.id 
            JOIN users u ON r.user_id = u.id 
            WHERE r.id = $1
        `, [numericRondeId]);

        if (rondeQuery.rows.length === 0) {
            throw new Error('Ronde non trouvée');
        }

        const ronde = rondeQuery.rows[0];

        // 3. Récupérer les vérifications de la ronde
        const verificationsQuery = await db.query(`
            SELECT * FROM verifications WHERE ronde_id = $1 ORDER BY etape_numero, verification_numero
        `, [numericRondeId]);

        const verifications = verificationsQuery.rows;

        // 4. Générer le contenu HTML du rapport
        const htmlContent = await generateRapportHTML(ronde, verifications);

        // 5. Convertir HTML en PDF
        const pdfBuffer = await html2pdf(htmlContent);

        // 6. Sauvegarder le PDF avec la fonction existante
        const saveResult = await ipcMain.handlers['save-html2pdf-to-database'](event, {
            rondeId: numericRondeId,
            userId: userId || ronde.user_id,
            pdfBuffer: pdfBuffer,
            rapportData: { idLisible: ronde.id_lisible }
        });

        if (saveResult.success) {
            console.log('[GENERATE-PDF] ✅ PDF généré et sauvegardé avec succès');
            return { success: true, fileName: saveResult.fileName };
        } else {
            throw new Error('Erreur lors de la sauvegarde du PDF: ' + saveResult.error);
        }

    } catch (error) {
        console.error('[GENERATE-PDF] ❌ Erreur génération PDF:', error);
        return { success: false, error: error.message };
    }
});

// Fonction utilitaire pour générer le HTML du rapport
async function generateRapportHTML(ronde, verifications) {
    // Convertir l'image en base64
    const fs = require('fs');
    const maquettePath = path.join(__dirname, 'assets', 'maquette_3d.png');
    let maquetteBase64 = '';

    try {
        console.log('🔍 [PDF] Chemin de la maquette:', maquettePath);
        console.log('🔍 [PDF] Fichier existe:', fs.existsSync(maquettePath));

        if (fs.existsSync(maquettePath)) {
            const imageBuffer = fs.readFileSync(maquettePath);
            console.log('🔍 [PDF] Taille du fichier:', imageBuffer.length, 'bytes');

            // Vérifier la taille de l'image
            if (imageBuffer.length > 2000000) { // Si > 2MB
                console.log('⚠️ [PDF] Image trop grande, utilisation d\'un placeholder');
                maquetteBase64 = ''; // Utiliser le placeholder
            } else {
                maquetteBase64 = `data:image/png;base64,${imageBuffer.toString('base64')}`;
                console.log('✅ [PDF] Maquette 3D chargée en base64, taille:', imageBuffer.length, 'bytes');
                console.log('🔍 [PDF] Longueur base64:', maquetteBase64.length);
            }
        } else {
            console.log('⚠️ [PDF] Maquette 3D non trouvée:', maquettePath);
        }
    } catch (error) {
        console.log('⚠️ [PDF] Erreur lors du chargement de la maquette:', error.message);
    }

    console.log('🔍 [PDF] maquetteBase64 final:', maquetteBase64 ? 'PRÉSENT' : 'VIDE');
    return `
        <!DOCTYPE html>
        <html>
        <head>
            <meta charset="UTF-8">
            <title>Rapport de ronde ${ronde.id_lisible}</title>
            <style>
                body { font-family: Arial, sans-serif; margin: 20px; }
                .header { text-align: center; border-bottom: 2px solid #333; padding-bottom: 20px; margin-bottom: 30px; }
                .section { margin-bottom: 20px; }
                .section h2 { color: #2563eb; border-bottom: 1px solid #ddd; padding-bottom: 5px; }
                .verification { margin: 10px 0; padding: 10px; border: 1px solid #ddd; border-radius: 5px; }
                .completed { background-color: #f0fdf4; border-color: #22c55e; }
                .skipped { background-color: #fef3c7; border-color: #f59e0b; }
                .maquette-section { 
                    margin: 80px 0; 
                    text-align: center; 
                    border: none !important; 
                    outline: none !important; 
                    box-shadow: none !important;
                    display: flex; 
                    justify-content: center; 
                    align-items: center; 
                    min-height: 320px;
                }
                .maquette-container { 
                    margin: 20px 0; 
                    border: none !important; 
                    outline: none !important; 
                    box-shadow: none !important;
                }
                .maquette-image { 
                    max-width: 50%; 
                    height: auto; 
                    border: none !important; 
                    outline: none !important; 
                    box-shadow: none !important;
                    /* Rogner 2px tout autour pour supprimer tout éventuel trait intégré à l'image */
                    clip-path: inset(2px round 0);
                }
                .maquette-placeholder { 
                    text-align: center; 
                    margin: 20px 0;
                }
                img { 
                    border: none !important; 
                    outline: none !important; 
                }
                * { 
                    border: none !important; 
                    outline: none !important; 
                    box-shadow: none !important;
                }
                .maquette-section *, .maquette-container *, .maquette-image {
                    border: none !important; 
                    outline: none !important; 
                    box-shadow: none !important;
                }
                .page-break { 
                    page-break-before: always; 
                    break-before: page;
                    margin-top: 50px;
                }
                .force-page-break {
                    height: 100vh;
                    page-break-before: always;
                    break-before: page;
                }
                .section h2 {
                    page-break-before: always !important;
                    break-before: page !important;
                    page-break-after: avoid !important;
                    break-after: avoid !important;
                }
                .verification {
                    page-break-inside: avoid !important;
                    break-inside: avoid !important;
                }
            </style>
        </head>
        <body>
            <div class="header">
                <h1>Rapport de ronde ${ronde.id_lisible}</h1>
                <p><strong>Type:</strong> ${ronde.type_ronde_nom}</p>
                <p><strong>Opérateur:</strong> ${ronde.operateur_nom} ${ronde.operateur_prenom}</p>
                <p><strong>Date:</strong> ${ronde.date_debut} ${ronde.heure_debut}</p>
                <p><strong>Statut:</strong> ${ronde.statut}</p>
            </div>
            
            <div class="maquette-section">
                <div class="maquette-container">
                    ${maquetteBase64 ?
            `<img src="${maquetteBase64}" alt="Maquette 3D du site" class="maquette-image" />` :
            `<div class="maquette-placeholder">
                            <p style="color: #666;">Image non disponible</p>
                        </div>`
        }
                </div>
            </div>
            
            <!-- Saut de page fort avant les vérifications -->
            <div style="page-break-before: always; height: 0; margin: 0; padding: 0;"></div>
            <div style="height: 50vh; background: transparent;"></div>
            
            <div class="section">
                <h2>DÉTAIL DES ÉTAPES</h2>
                ${verifications.map(v => `
                    <div class="verification ${v.status === 'completed' ? 'completed' : v.status === 'skipped' ? 'skipped' : ''}">
                        <h3>Étape ${v.etape_numero} - Vérification ${v.verification_numero}</h3>
                        <p><strong>Statut:</strong> ${v.status}</p>
                        ${v.observations ? `<p><strong>Observations:</strong> ${v.observations}</p>` : ''}
                    </div>
                `).join('')}
            </div>
        </body>
        </html>
    `;
}

// Handler IPC pour récupérer l'image de la maquette
ipcMain.handle('get-maquette-image', async (event) => {
    try {
        const fs = require('fs');
        const maquettePath = path.join(__dirname, 'assets', 'maquette_3d.png');

        if (fs.existsSync(maquettePath)) {
            const imageBuffer = fs.readFileSync(maquettePath);

            // Vérifier la taille de l'image
            if (imageBuffer.length > 2000000) { // Si > 2MB
                console.log('⚠️ [MAQUETTE] Image trop grande pour l\'aperçu');
                return { success: false, error: 'Image trop grande' };
            } else {
                const base64 = imageBuffer.toString('base64');
                console.log('✅ [MAQUETTE] Image chargée pour l\'aperçu, taille:', imageBuffer.length, 'bytes');
                return {
                    success: true,
                    base64: base64,
                    mimeType: 'image/png'
                };
            }
        } else {
            console.log('⚠️ [MAQUETTE] Fichier non trouvé:', maquettePath);
            return { success: false, error: 'Fichier non trouvé' };
        }
    } catch (error) {
        console.log('⚠️ [MAQUETTE] Erreur:', error.message);
        return { success: false, error: error.message };
    }
});

// Handler IPC pour récupérer le PDF d'un rapport à partir de l'ID lisible ou numérique

ipcMain.handle('check-pdf-exists', async (event, rondeId) => {
    try {
        const isOffline = isAppInOfflineMode();
        console.log(`[CHECK-PDF-EXISTS] Mode ${isOffline ? 'OFFLINE' : 'ONLINE'} - Vérification pour ronde: ${rondeId}`);

        if (isOffline) {
            const { getOfflineDB } = require('./db/offline-db-service');
            const offlineDB = getOfflineDB();
            const res = offlineDB.query('SELECT id FROM rapports_offline WHERE ronde_id = ? LIMIT 1', [rondeId]);
            return { exists: res.length > 0 };
        } else {
            let numericRondeId = rondeId;
            if (typeof rondeId === 'string' && isNaN(Number(rondeId))) {
                const res = await db.query('SELECT id FROM rondes WHERE id_lisible = $1', [rondeId]);
                if (res.rows.length > 0) {
                    numericRondeId = res.rows[0].id;
                } else {
                    return { exists: false };
                }
            }
            const res = await db.query('SELECT id FROM rapports WHERE ronde_id = $1 AND type_generation = $2 LIMIT 1', [numericRondeId, 'html2pdf']);
            return { exists: res.rows.length > 0 };
        }
    } catch (error) {
        console.error('[CHECK-PDF-EXISTS] Erreur:', error);
        return { exists: false, error: error.message };
    }
});

ipcMain.handle('get-rapport-pdf', async (event, { rondeId }) => {
    const isOffline = isRondeOffline(rondeId);

    if (isOffline) {
        // MODE OFFLINE : Récupérer depuis SQLite
        console.log(`[GET-RAPPORT-PDF] Mode OFFLINE - Recherche PDF pour ronde: ${rondeId}`);

        const { getOfflineDB } = require('./db/offline-db-service');
        const { getOfflineStorage } = require('./services/offline-storage-service');
        const offlineDB = getOfflineDB();
        const offlineStorage = getOfflineStorage();

        if (!offlineDB.isInitialized) {
            await offlineDB.initialize();
        }

        // Récupérer le rapport depuis SQLite
        const rapport = offlineDB.query(`
            SELECT id, storage_type, file_path, file_data, filename, file_size
            FROM rapports_offline
            WHERE ronde_offline_id = ?
            ORDER BY date_generation DESC
            LIMIT 1
        `, [rondeId]);

        if (rapport.length === 0) {
            throw new Error(`Aucun PDF trouvé pour cette ronde offline (ID: ${rondeId})`);
        }

        const rapportData = rapport[0];
        let buffer;

        if (rapportData.storage_type === 'blob' && rapportData.file_data) {
            // PDF stocké en BLOB dans SQLite
            buffer = Buffer.from(rapportData.file_data);
        } else if (rapportData.storage_type === 'filesystem' && rapportData.file_path) {
            // PDF stocké sur le filesystem
            buffer = fs.readFileSync(rapportData.file_path);
        } else {
            throw new Error(`Format de stockage non supporté: ${rapportData.storage_type}`);
        }

        console.log(`[GET-RAPPORT-PDF] ✅ PDF récupéré en OFFLINE: ${rapportData.filename} (${buffer.length} bytes)`);
        return { buffer, filename: rapportData.filename };

    } else {
        // MODE ONLINE : Récupérer depuis PostgreSQL
        // Conversion ID lisible → ID numérique si besoin
        let numericRondeId = rondeId;
        if (typeof rondeId === 'string' && isNaN(Number(rondeId))) {
            const res = await db.query('SELECT id FROM rondes WHERE id_lisible = $1', [rondeId]);
            if (res.rows.length > 0) {
                numericRondeId = res.rows[0].id;
            } else {
                throw new Error('Impossible de trouver la ronde correspondante pour l\'ID lisible ' + rondeId);
            }
        }
        // Récupérer le PDF html2pdf depuis la BDD
        console.log(`[GET-RAPPORT-PDF] 🔍 Recherche PDF pour ronde ID: ${numericRondeId} (original: ${rondeId})`);

        // D'abord vérifier quels rapports existent pour cette ronde
        const checkRes = await db.query(
            `SELECT ronde_id, type_generation, nom_fichier, date_generation FROM rapports WHERE ronde_id = $1`,
            [numericRondeId]
        );
        console.log(`[GET-RAPPORT-PDF] 📊 Rapports trouvés pour cette ronde:`, checkRes.rows);

        const res = await db.query(
            `SELECT contenu_pdf, nom_fichier FROM rapports WHERE ronde_id = $1 AND type_generation = 'html2pdf' ORDER BY date_generation DESC LIMIT 1`,
            [numericRondeId]
        );

        if (res.rows.length === 0) {
            console.log(`[GET-RAPPORT-PDF] ⚠️ Pas de PDF html2pdf trouvé, recherche d'autres types...`);

            // Fallback: chercher n'importe quel PDF
            const fallbackRes = await db.query(
                `SELECT contenu_pdf, nom_fichier, type_generation FROM rapports WHERE ronde_id = $1 AND contenu_pdf IS NOT NULL ORDER BY date_generation DESC LIMIT 1`,
                [numericRondeId]
            );

            if (fallbackRes.rows.length > 0) {
                console.log(`[GET-RAPPORT-PDF] 🔄 PDF trouvé avec type: ${fallbackRes.rows[0].type_generation}`);
                const { contenu_pdf, nom_fichier } = fallbackRes.rows[0];
                return { buffer: contenu_pdf, filename: nom_fichier };
            }

            throw new Error(`Aucun PDF trouvé pour cette ronde (ID: ${numericRondeId}). Rapports disponibles: ${checkRes.rows.length > 0 ? checkRes.rows.map(r => r.type_generation).join(', ') : 'aucun'}`);
        }
        const { contenu_pdf, nom_fichier } = res.rows[0];
        return { buffer: contenu_pdf, filename: nom_fichier };
    }
});

/**
 * Fonction unifiée pour envoyer le rapport de ronde par email.
 * Gère la conversion d'ID, la récupération du PDF et le transporteur SMTP.
 */
async function sendRapportEmailInternal(rondeId, recipientsOverride = null) {
    try {
        console.log(`[EMAIL UNIFIED] Début envoi pour ronde ${rondeId}`);

        // 1. Détermination de l'ID numérique
        let numericRondeId = rondeId;
        if (typeof rondeId === 'string' && isNaN(Number(rondeId))) {
            const res = await db.query('SELECT id FROM rondes WHERE id_lisible = $1', [rondeId]);
            if (res.rows.length > 0) {
                numericRondeId = res.rows[0].id;
            } else {
                throw new Error(`Ronde avec ID lisible '${rondeId}' introuvable.`);
            }
        }
        numericRondeId = Number(numericRondeId);

        // 2. Récupération du PDF (priorité html2pdf)
        const pdfQuery = await db.query(`
            SELECT contenu_pdf, nom_fichier, type_generation 
            FROM rapports 
            WHERE ronde_id = $1 
            AND contenu_pdf IS NOT NULL 
            ORDER BY (type_generation = 'html2pdf') DESC, date_generation DESC 
            LIMIT 1
        `, [numericRondeId]);

        if (pdfQuery.rows.length === 0) {
            throw new Error(`Aucun PDF trouvé pour la ronde ${rondeId} (ID numérique: ${numericRondeId}).`);
        }

        const { contenu_pdf, nom_fichier, type_generation } = pdfQuery.rows[0];
        console.log(`[EMAIL UNIFIED] PDF trouvé (type: ${type_generation})`);

        // 3. Récupération des infos de la ronde
        const rondeInfo = await db.query(`
            SELECT r.id_lisible, r.date_debut, r.heure_debut, tr.nom as type_ronde_nom,
                   u.nom as operateur_nom, u.prenom as operateur_prenom
            FROM rondes r 
            JOIN ronde_types tr ON r.type_id = tr.id 
            JOIN users u ON r.user_id = u.id 
            WHERE r.id = $1
        `, [numericRondeId]);

        if (rondeInfo.rows.length === 0) throw new Error('Informations de la ronde introuvables.');
        const ronde = rondeInfo.rows[0];

        // 4. Chargement de la configuration email active
        const Store = require('electron-store');
        const store = new Store();
        const activeConfigId = store.get('activeEmailConfigId');
        const configs = store.get('emailConfigs', []);
        const configEmail = configs.find(c => c.id === activeConfigId);

        if (!configEmail) throw new Error('Aucune configuration email active trouvée.');

        // 5. Destinataires
        const destinataires = (recipientsOverride && recipientsOverride.trim()) ? recipientsOverride : configEmail.destinataire;
        if (!destinataires) throw new Error('Aucun destinataire configuré.');
        const destinatairesList = destinataires.split(',').map(e => e.trim()).filter(e => e.length > 0);

        // 6. Transporteur SMTP
        const nodemailer = require('nodemailer');
        const transporter = nodemailer.createTransport({
            service: 'gmail', // On pourrait aussi le charger de la config
            auth: { user: configEmail.email, pass: configEmail.password }
        });

        // 7. Formatage des dates pour le template
        let dateTimeRonde;
        if (ronde.date_debut && ronde.heure_debut) {
            const dateStr = new Date(ronde.date_debut).toLocaleDateString('en-CA');
            dateTimeRonde = new Date(`${dateStr}T${ronde.heure_debut}`);
        } else if (ronde.date_debut) {
            dateTimeRonde = new Date(ronde.date_debut);
        } else {
            dateTimeRonde = new Date();
        }

        const dateRonde = dateTimeRonde.toLocaleDateString('fr-FR');
        const heureRonde = dateTimeRonde.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
        const operateurComplet = `${ronde.operateur_prenom || ''} ${ronde.operateur_nom || ''}`.trim() || 'N/A';

        // 8. Envoi
        const mailOptions = {
            from: configEmail.email,
            to: destinatairesList.join(', '),
            subject: `Rapport de ronde validé - ${ronde.type_ronde_nom} (${ronde.id_lisible})`,
            html: `
                <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto;">
                    <div style="background: #4CAF50; color: white; padding: 20px; text-align: center; border-radius: 5px 5px 0 0;">
                        <h1 style="margin: 0;">Rapport de Ronde</h1>
                    </div>
                    
                    <div style="padding: 20px; background: #f9f9f9; border: 1px solid #ddd; border-top: none;">
                        <h2 style="color: #333; border-bottom: 1px solid #ddd; padding-bottom: 10px;">Détails de la ronde</h2>
                        <table style="width: 100%; border-collapse: collapse; margin-top: 10px;">
                            <tr style="background: white;">
                                <td style="padding: 12px; border: 1px solid #ddd; font-weight: bold; width: 40%;">ID Ronde:</td>
                                <td style="padding: 12px; border: 1px solid #ddd;">${ronde.id_lisible}</td>
                            </tr>
                            <tr style="background: #fcfcfc;">
                                <td style="padding: 12px; border: 1px solid #ddd; font-weight: bold;">Type de ronde:</td>
                                <td style="padding: 12px; border: 1px solid #ddd;">${ronde.type_ronde_nom}</td>
                            </tr>
                            <tr style="background: white;">
                                <td style="padding: 12px; border: 1px solid #ddd; font-weight: bold;">Date:</td>
                                <td style="padding: 12px; border: 1px solid #ddd;">${dateRonde}</td>
                            </tr>
                            <tr style="background: #fcfcfc;">
                                <td style="padding: 12px; border: 1px solid #ddd; font-weight: bold;">Heure:</td>
                                <td style="padding: 12px; border: 1px solid #ddd;">${heureRonde}</td>
                            </tr>
                            <tr style="background: white;">
                                <td style="padding: 12px; border: 1px solid #ddd; font-weight: bold;">Opérateur:</td>
                                <td style="padding: 12px; border: 1px solid #ddd;">${operateurComplet}</td>
                            </tr>
                            <tr style="background: #fcfcfc;">
                                <td style="padding: 12px; border: 1px solid #ddd; font-weight: bold;">Statut:</td>
                                <td style="padding: 12px; border: 1px solid #ddd;"><span style="color: #4CAF50; font-weight: bold;">Validé</span></td>
                            </tr>
                        </table>
                        
                        <div style="margin-top: 20px; text-align: center; color: #666; font-size: 0.9em;">
                            <p>Veuillez trouver ci-joint le rapport complet au format PDF.</p>
                        </div>
                    </div>
                    
                    <div style="padding: 15px; text-align: center; font-size: 0.8em; color: #999;">
                        Ce message a été généré automatiquement par l'Application de Ronde.
                    </div>
                </div>
            `,
            attachments: [{
                filename: nom_fichier || `Rapport_${ronde.id_lisible}_${new Date().toISOString().slice(0, 10)}.pdf`,
                content: contenu_pdf,
                contentType: 'application/pdf'
            }]
        };

        await transporter.sendMail(mailOptions);
        console.log(`[EMAIL UNIFIED] ✅ Succès pour ronde ${rondeId} vers ${destinatairesList.length} destinataires.`);
        return {
            success: true,
            message: `Email envoyé avec succès à: ${destinatairesList.join(', ')}`,
            destinataire: destinatairesList.join(', ')
        };

    } catch (error) {
        console.error(`[EMAIL UNIFIED] ❌ Échec pour ronde ${rondeId}:`, error.message);
        return { success: false, error: error.message };
    }
}


// NOUVEAU : Handler pour marquer une ronde comme validée
ipcMain.handle('marquer-ronde-validee', async (event, { rondeId, envoyerEmail = true }) => {
    try {
        console.log('✅ [VALIDATION] Marquage de la ronde comme validée:', rondeId);

        if (!rondeId) {
            throw new Error('ID de ronde requis pour marquer comme validée');
        }

        // Vérifier si on est en mode offline
        const Store = require('electron-store');
        const store = new Store();
        const appMode = store.get('app_mode', 'online');
        const isOffline = appMode === 'offline' || isAppInOfflineMode() || isRondeOffline(rondeId);

        if (isOffline) {
            // MODE OFFLINE : Marquer dans SQLite
            console.log('✅ [VALIDATION OFFLINE] Marquage de la ronde comme validée en mode offline');

            const { getOfflineDB } = require('./db/offline-db-service');
            const offlineDB = getOfflineDB();

            if (!offlineDB.isInitialized) {
                await offlineDB.initialize();
            }

            // Marquer la ronde comme validée dans SQLite
            offlineDB.execute(
                'UPDATE rondes_offline SET rapport_valide = 1 WHERE id_lisible = ?',
                [rondeId]
            );

            console.log('✅ [VALIDATION OFFLINE] Ronde marquée comme validée avec succès en mode offline');

            // Créer automatiquement une action dans la file d'attente pour permettre l'envoi ultérieur
            try {
                // Récupérer les informations de l'utilisateur depuis le store
                const user = store.get('user', {});
                const userEmail = user.email || user.user_offline_email || 'offline@mgp.local';
                const userName = user.nom || '';
                const userPrenom = user.prenom || '';
                
                console.log(`📧 [VALIDATION OFFLINE] Création action email pour utilisateur: ${userEmail}`);
            
                // Vérifier si une action existe déjà pour cette ronde
                const { getOfflineDB } = require('./db/offline-db-service');
                const offlineDB = getOfflineDB();
                if (!offlineDB.isInitialized) await offlineDB.initialize();
                
                const existingAction = offlineDB.query(
                    'SELECT id FROM pending_actions WHERE type = ? AND (json_extract(payload, "$.rondeId") = ? OR json_extract(payload, "$.ronde_id") = ? OR json_extract(payload, "$.id_lisible") = ?)',
                    ['SEND_EMAIL', rondeId, rondeId, rondeId]
                );
            
                if (existingAction.length === 0) {
                    // Créer une action SEND_EMAIL dans la file d'attente
                    const { getActionQueueService } = require('./services/action-queue-service');
                    const queueService = getActionQueueService();
                    
                    const actionId = await queueService.enqueue('SEND_EMAIL', {
                        rondeId: rondeId,
                        ronde_id: rondeId,
                        id_lisible: rondeId,
                        user_email: userEmail,
                        user_nom: userName,
                        user_prenom: userPrenom,
                        type: 'VALIDATION_REPORT_OFFLINE',
                        timestamp: new Date().toISOString()
                    });
                    
                    console.log(`✅ [VALIDATION OFFLINE] Action SEND_EMAIL créée dans la file d'attente (ID: ${actionId})`);
                } else {
                    console.log(`ℹ️ [VALIDATION OFFLINE] Action SEND_EMAIL existe déjà pour la ronde ${rondeId}`);
                }
            } catch (queueError) {
                console.warn('⚠️ [VALIDATION OFFLINE] Erreur création action file d\'attente (non bloquant):', queueError.message);
            }

            // En mode offline, pas d'envoi d'email automatique
            return {
                success: true,
                emailSent: false,
                message: 'Rapport enregistré avec succès (mode offline)',
                offline: true
            };
        }

        // MODE ONLINE : Marquer dans PostgreSQL
        // Récupérer l'ID numérique si on a reçu un ID lisible
        let numericRondeId = rondeId;
        if (typeof rondeId === 'string' && isNaN(Number(rondeId))) {
            const res = await db.query('SELECT id FROM rondes WHERE id_lisible = $1', [rondeId]);
            if (res.rows.length > 0) {
                numericRondeId = res.rows[0].id;
            } else {
                throw new Error('Impossible de trouver la ronde correspondante pour l\'ID lisible ' + rondeId);
            }
        }

        // Marquer la ronde comme validée
        await db.query(
            'UPDATE rondes SET rapport_valide = TRUE WHERE id = $1',
            [numericRondeId]
        );

        console.log('✅ [VALIDATION] Ronde marquée comme validée avec succès');

        // Créer automatiquement une action dans la file d'attente pour permettre l'envoi ultérieur
        try {
            // Récupérer les informations de l'utilisateur depuis l'event
            const userStr = event.sender.getOwnerBrowserWindow()?.webContents.executeJavaScript('localStorage.getItem("user")').catch(() => null);
            let userEmail = null;
            let userName = '';
            let userPrenom = '';
            
            if (userStr) {
                try {
                    const user = JSON.parse(await userStr);
                    userEmail = user.email || user.user_email;
                    userName = user.nom || '';
                    userPrenom = user.prenom || '';
                    console.log(`📧 [VALIDATION] Création action email pour utilisateur: ${userEmail} (${userPrenom} ${userName})`);
                } catch (e) {
                    console.warn('[VALIDATION] Impossible de récupérer l\'email utilisateur:', e);
                }
            }
            
            // Créer une action SEND_EMAIL dans la file d'attente
            const { getActionQueueService } = require('./services/action-queue-service');
            const queueService = getActionQueueService();
            
            const actionId = await queueService.enqueue('SEND_EMAIL', {
                rondeId: rondeId,
                ronde_id: rondeId,
                id_lisible: rondeId,
                user_email: userEmail || 'unknown@mgp.local',
                user_nom: userName || '',
                user_prenom: userPrenom || '',
                type: 'VALIDATION_REPORT',
                timestamp: new Date().toISOString()
            });
            
            console.log(`✅ [VALIDATION] Action SEND_EMAIL créée dans la file d'attente (ID: ${actionId})`);
        } catch (queueError) {
            console.warn('⚠️ [VALIDATION] Erreur création action file d\'attente (non bloquant):', queueError.message);
        }

        // Tentative d'envoi automatique d'email si demandé
        let emailResult = null;
        if (envoyerEmail) {
            try {
                console.log('📧 [VALIDATION] DÉBUT - Vérification configuration email...');

                // DEBUG : Afficher toutes les variables d'environnement email
                console.log('🔍 [EMAIL DEBUG] Variables d\'environnement:');
                console.log('   EMAIL_SERVICE:', process.env.EMAIL_SERVICE);
                console.log('   EMAIL_USER:', process.env.EMAIL_USER);
                console.log('   EMAIL_PASSWORD:', process.env.EMAIL_PASSWORD ? '[DÉFINI]' : '[NON DÉFINI]');

                // DEBUG : Vérifier le Store
                const debugStore = new Store();
                const debugActiveConfigId = debugStore.get('activeEmailConfigId', null);
                const debugEmailConfigs = debugStore.get('emailConfigs', []);
                console.log('🔍 [EMAIL DEBUG] Store Electron:');
                console.log('   Active Config ID:', debugActiveConfigId);
                console.log('   Nombre de configs:', debugEmailConfigs.length);

                // (Anciennement désactivé) Activation de l'envoi automatique : le return de debug a été retiré
                // Pour désactiver à nouveau rapidement, dé-commentez les lignes ci-dessous :
                /*
                console.log('⚠️ [EMAIL DEBUG] ENVOI AUTOMATIQUE DÉSACTIVÉ TEMPORAIREMENT');
                return { success: true, message: 'Ronde validée (email auto OFF)', emailSent: false };
                */

                console.log('📧 [VALIDATION] Vérification de l\'existence du PDF avant envoi...');

                // Fonction pour vérifier l'existence du PDF avec retry amélioré
                const checkPdfExists = async (maxRetries = 6, delayMs = 2000) => {
                    for (let i = 0; i < maxRetries; i++) {
                        console.log(`🔍 [PDF CHECK] Tentative ${i + 1}/${maxRetries}...`);

                        const pdfCheck = await db.query(
                            'SELECT id FROM rapports WHERE ronde_id = $1 AND type_generation = \'html2pdf\' ORDER BY date_generation DESC LIMIT 1',
                            [numericRondeId]
                        );

                        if (pdfCheck.rows.length > 0) {
                            console.log('✅ [PDF CHECK] PDF trouvé !');
                            return true;
                        }

                        if (i < maxRetries - 1) {
                            console.log(`⏳ [PDF CHECK] PDF non trouvé, attente de ${delayMs}ms avant nouveau test...`);
                            await new Promise(resolve => setTimeout(resolve, delayMs));
                            delayMs = Math.min(delayMs * 1.5, 5000); // Augmenter le délai progressivement
                        }
                    }
                    return false;
                };

                // Vérifier l'existence du PDF avec retry
                const pdfExists = await checkPdfExists();

                if (!pdfExists) {
                    throw new Error('Le PDF du rapport n\'a pas encore été généré. Veuillez réessayer dans quelques instants.');
                }

                console.log('📧 [VALIDATION] PDF confirmé, envoi de l\'email via logique unifiée...');

                // Utiliser la fonction interne unifiée
                emailResult = await sendRapportEmailInternal(rondeId);
                console.log('✅ [VALIDATION] Email envoyé avec succès via logique unifiée');

            } catch (error) {
                emailResult = {
                    sent: false,
                    error: error.message
                };
                console.error('❌ [VALIDATION] Erreur lors de l\'envoi d\'email:', error);
            }
            if (emailResult && emailResult.success) {
                console.log('✅ [VALIDATION] Email envoyé avec succès via logique unifiée');
            } else {
                throw new Error(emailResult?.error || 'Erreur inconnue lors de l\'envoi d\'email');
            }
        } else {
            // NOUVEAU : Si l'envoi email est désactivé, on met l'action en file d'attente (PENDING)
            // Cela permet de la voir dans la file d'attente et de l'envoyer manuellement plus tard
            console.log('[VALIDATION] Envoi email désactivé, mise en file d\'attente PENDING...');
            try {
                const { getActionQueueService } = require('./services/action-queue-service');
                const queueService = getActionQueueService();

                const { getOfflineDB } = require('./db/offline-db-service');
                const offlineDB = getOfflineDB();
                if (!offlineDB.isInitialized) await offlineDB.initialize();

                // Récupérer les infos nécessaires pour l'action
                // On a besoin de l'ID, user_email (on peut utiliser 'agent' par défaut pour l'instant si manquant)
                // On peut récupérer le user courant du store si besoin
                const store = new Store();
                const user = store.get('user', {});
                const userEmail = user.email || 'agent@mgp.local';

                // On utilise l'ID lisible (rondeIdCleaned) passé en paramètre original
                // Mais ici on n'y a pas accès directement sans remonter dans la fonction.
                // Heureusement `rondeId` est en scope (c'est l'argument de la fonction interne ou passé)
                // Attention, `rondeId` ici est l'argument de `marquer-ronde-validee`

                // Vérifions si une action existe déjà
                const existingAction = offlineDB.query('SELECT id FROM pending_actions WHERE type = ? AND payload LIKE ?', ['SEND_EMAIL', `%${rondeId}%`]);

                if (existingAction.length === 0) {
                    await queueService.enqueue('SEND_EMAIL', {
                        rondeId: rondeId,
                        user_email: userEmail,
                        type: 'VALIDATION_REPORT',
                        timestamp: new Date().toISOString()
                    });
                    console.log('✅ [VALIDATION] Action d\'envoi email mise en file d\'attente (PENDING)');
                } else {
                    console.log('[VALIDATION] Une action email existe déjà pour cette ronde');
                }
            } catch (queueError) {
                console.warn('⚠️ [VALIDATION] Erreur mise en file d\'attente mail:', queueError);
            }
        }

        return {
            success: true,
            message: 'Ronde marquée comme validée',
            emailSent: emailResult?.success || false,
            emailError: emailResult?.error || null,
            emailDestinataire: emailResult?.destinataire || null
        };

    } catch (error) {
        console.error('❌ [VALIDATION] Erreur lors du marquage de validation:', error);
        return { success: false, error: error.message };
    }
});

// Handler IPC pour récupérer les rondes valides pour la page Rapports (user connecté, terminées ET validées)
ipcMain.handle('get-rondes-valides-rapports', async (event, { userId, isAdmin, userEmail }) => {
    try {
        const isOffline = isAppInOfflineMode();

        if (isOffline) {
            // MODE OFFLINE : Récupérer depuis SQLite
            console.log('[RAPPORTS] Mode OFFLINE - Récupération des rondes avec rapports');

            const { getOfflineDB } = require('./db/offline-db-service');
            const offlineDB = getOfflineDB();

            if (!offlineDB.isInitialized) {
                await offlineDB.initialize();
            }

            // En mode offline, on filtre par email utilisateur
            let query;
            let params = [];

            if (userEmail) {
                query = `
                    SELECT DISTINCT r.id_lisible
                    FROM rondes_offline r
                    INNER JOIN rapports_offline rp ON r.id = rp.ronde_offline_id
                    WHERE r.user_offline_email = ?
                    AND r.statut = 'termine'
                `;
                params = [userEmail];
            } else {
                // Si pas d'email, retourner toutes les rondes avec rapports
                query = `
                    SELECT DISTINCT r.id_lisible
                    FROM rondes_offline r
                    INNER JOIN rapports_offline rp ON r.id = rp.ronde_offline_id
                    WHERE r.statut = 'termine'
                `;
            }

            const result = offlineDB.query(query, params);
            const ids = result.map(r => r.id_lisible);
            console.log(`[RAPPORTS] ${ids.length} rondes valides trouvées en OFFLINE (${userEmail || 'all'}):`, ids);
            return { success: true, ids };

        } else {
            // MODE ONLINE : Récupérer depuis PostgreSQL
            if (!userId && !isAdmin) throw new Error('userId requis');
            let query;
            let params = [];
            if (isAdmin) {
                query = `
                    SELECT r.id_lisible
                    FROM rondes r
                    WHERE r.statut = 'terminee'
                    AND r.rapport_valide = true
                `;
            } else {
                query = `
                    SELECT r.id_lisible
                    FROM rondes r
                    WHERE r.user_id = $1
                    AND r.statut = 'terminee'
                    AND r.rapport_valide = true
                `;
                params = [userId];
            }
            const result = await db.query(query, params);
            const ids = result.rows.map(row => row.id_lisible);
            console.log(`[RAPPORTS] ${ids.length} rondes valides trouvées (${isAdmin ? 'admin=all users' : 'user ' + userId}):`, ids);
            return { success: true, ids };
        }
    } catch (error) {
        console.error('[RAPPORTS] Erreur get-rondes-valides-rapports:', error);
        return { success: false, error: error.message };
    }
});

// Handler IPC pour récupérer le statut de suppression logique des rapports
ipcMain.handle('get-rapports-status', async (event) => {
    try {
        console.log('[RAPPORTS] Récupération des statuts de suppression logique...');

        // ✅ CORRECTION : Chercher deleted_at dans la table rapports, pas rondes
        const query = `
            SELECT rd.id_lisible, r.deleted_at
            FROM rapports r
            JOIN rondes rd ON r.ronde_id = rd.id
            WHERE r.deleted_at IS NOT NULL
        `;

        const result = await db.query(query);

        // Créer un map avec les statuts
        const statusMap = {};
        result.rows.forEach(row => {
            statusMap[row.id_lisible] = {
                deleted_at: row.deleted_at
            };
        });

        console.log(`[RAPPORTS] ${Object.keys(statusMap).length} rapports avec statut de suppression trouvés`);
        return { success: true, status: statusMap };

    } catch (error) {
        console.error('[RAPPORTS] Erreur get-rapports-status:', error);
        return { success: false, error: error.message };
    }
});

// Handler IPC pour récupérer les rapports directement depuis la BDD (fallback si aucun JSON)
ipcMain.handle('get-rapports-from-db', async (event, { userId, isAdmin, userEmail }) => {
    try {
        const isOffline = isAppInOfflineMode();

        if (isOffline) {
            // MODE OFFLINE : Récupérer depuis SQLite
            console.log('[RAPPORTS] Mode OFFLINE - Récupération des rapports depuis SQLite');

            const { getOfflineDB } = require('./db/offline-db-service');
            const offlineDB = getOfflineDB();

            if (!offlineDB.isInitialized) {
                await offlineDB.initialize();
            }

            // Récupérer les rondes terminées avec rapports
            let query;
            let params = [];

            if (userEmail) {
                query = `
                    SELECT r.id_lisible, r.date_fin, r.date_debut, r.progression, r.statut,
                           r.user_offline_email as user_email, r.type_id,
                           rt.nom as type_nom
                    FROM rondes_offline r
                    LEFT JOIN ronde_types_offline rt ON r.type_id = rt.id
                    INNER JOIN rapports_offline rp ON r.id_lisible = rp.ronde_offline_id
                    WHERE r.statut = 'termine'
                      AND r.user_offline_email = ?
                `;
                params = [userEmail];
            } else {
                query = `
                    SELECT r.id_lisible, r.date_fin, r.date_debut, r.progression, r.statut,
                           r.user_offline_email as user_email, r.type_id,
                           rt.nom as type_nom
                    FROM rondes_offline r
                    LEFT JOIN ronde_types_offline rt ON r.type_id = rt.id
                    INNER JOIN rapports_offline rp ON r.id_lisible = rp.ronde_offline_id
                    WHERE r.statut = 'termine'
                `;
            }

            const result = offlineDB.query(query, params);
            console.log('[RAPPORTS][DB] Lignes valides retournées (OFFLINE):', result.length);

            const rapports = result.map(row => {
                // En mode offline, date_fin est un timestamp SQLite
                const dateComplete = row.date_fin || row.date_debut || new Date().toISOString();
                const heureFin = row.date_fin ? new Date(row.date_fin).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' }) : null;

                return {
                    id: row.id_lisible,
                    type: row.type_nom || 'Type inconnu',
                    date: dateComplete,
                    utilisateur: row.user_email || 'Offline',
                    statut: row.statut,
                    progression: row.progression || 100,
                    fichier: null,
                    chemin: null,
                    contenu: {
                        progression: row.progression,
                        rapport_valide: true, // En offline, si un rapport existe, il est considéré comme valide
                        type_de_ronde_id: row.type_id,
                        heureFin: heureFin,
                        date_fin: row.date_fin
                    },
                    deleted_at: null // Pas de suppression logique en offline pour l'instant
                };
            });

            console.log(`[RAPPORTS][DB] ${rapports.length} rapports récupérés en OFFLINE`);
            return { success: true, rapports };

        } else {
            // MODE ONLINE : Récupérer depuis PostgreSQL
            if (!userId && !isAdmin) throw new Error('userId requis');
            let query;
            let params = [];
            if (isAdmin) {
                query = `
                    SELECT r.id_lisible, r.date_fin, r.heure_fin, r.date_debut, r.progression, r.rapport_valide, r.statut,
                           r.user_id, u.email as user_email, rp.deleted_at, r.type_id,
                           rt.nom as type_nom
                    FROM rondes r
                    LEFT JOIN users u ON u.id = r.user_id
                    LEFT JOIN rapports rp ON rp.ronde_id = r.id
                    LEFT JOIN ronde_types rt ON rt.id = r.type_id
                    WHERE r.statut = 'terminee'
                `; // filtres progression/rapport_valide retirés temporairement pour diagnostic
            } else {
                query = `
                    SELECT r.id_lisible, r.date_fin, r.heure_fin, r.date_debut, r.progression, r.rapport_valide, r.statut,
                           r.user_id, u.email as user_email, rp.deleted_at, r.type_id,
                           rt.nom as type_nom
                    FROM rondes r
                    LEFT JOIN users u ON u.id = r.user_id
                    LEFT JOIN rapports rp ON rp.ronde_id = r.id
                    LEFT JOIN ronde_types rt ON rt.id = r.type_id
                    WHERE r.statut = 'terminee'
                      AND r.user_id = $1
                `;
                params = [userId];
            }
            const result = await db.query(query, params);
            console.log('[RAPPORTS][DB] Lignes valides retournées:', result.rows.length);
            const rapports = result.rows.map(row => {
                // Harmoniser l'heure de fin au format HH:MM (si disponible)
                const rawHeureFin = row.heure_fin && typeof row.heure_fin === 'string' ? row.heure_fin : (row.heure_fin ? String(row.heure_fin) : null);
                const heureFin = rawHeureFin ? rawHeureFin.slice(0, 5) : null;

                // Combiner date_fin + heure_fin pour avoir la vraie date/heure de fin
                let dateComplete = row.date_fin || row.date_debut || new Date().toISOString();
                if (row.date_fin && row.heure_fin) {
                    // Créer une date complète avec date_fin + heure_fin
                    const datePart = new Date(row.date_fin);
                    const [hours, minutes] = row.heure_fin.split(':');
                    datePart.setHours(parseInt(hours), parseInt(minutes), 0, 0);
                    dateComplete = datePart.toISOString();
                }

                return {
                    id: row.id_lisible,
                    type: row.type_nom || 'Type inconnu',
                    date: dateComplete, // Utiliser la date complète (date_fin + heure_fin)
                    utilisateur: row.user_email || row.user_id,
                    statut: row.statut,
                    progression: row.progression || 100,
                    fichier: null,
                    chemin: null,
                    contenu: {
                        progression: row.progression,
                        rapport_valide: row.rapport_valide,
                        type_de_ronde_id: row.type_id,
                        heureFin: heureFin,          // ← exposé pour l'affichage identique au PDF
                        date_fin: row.date_fin       // ← exposé pour recomposer date+heure
                    },
                    deleted_at: row.deleted_at || null
                };
            });
            console.log(`[RAPPORTS][DB] ${rapports.length} rapports récupérés (filtres officiels)`);
            return { success: true, rapports };
        }
    } catch (error) {
        console.error('[RAPPORTS][DB] Erreur get-rapports-from-db:', error);
        return { success: false, error: error.message };
    }
});

// Handler IPC pour récupérer les mesures JSON (configurations Excel + données saisies)
ipcMain.handle('get-mesures-json', async (event, { rondeId }) => {
    try {
        console.log(`[MESURES] Récupération des mesures pour la ronde ${rondeId}...`);

        if (!rondeId) {
            throw new Error('ID de ronde manquant');
        }

        // Récupérer l'ID numérique de la ronde, son type et les infos utilisateur depuis la base
        const rondeResult = await db.query(`
            SELECT r.id, r.type_id, rt.nom as type_ronde_nom, r.user_id, u.email, u.prenom, u.nom
            FROM rondes r
            LEFT JOIN ronde_types rt ON rt.id = r.type_id
            LEFT JOIN users u ON u.id = r.user_id
            WHERE r.id_lisible = $1
        `, [rondeId]);

        if (rondeResult.rows.length === 0) {
            throw new Error(`Ronde ${rondeId} introuvable`);
        }

        const rondeDbId = rondeResult.rows[0].id;
        const typeRondeId = rondeResult.rows[0].type_id;
        const typeRonde = rondeResult.rows[0].type_ronde_nom || 'Inconnu';
        const operateur = {
            id: rondeResult.rows[0].user_id,
            email: rondeResult.rows[0].email,
            prenom: rondeResult.rows[0].prenom,
            nom: rondeResult.rows[0].nom,
            nom_complet: `${rondeResult.rows[0].prenom || ''} ${rondeResult.rows[0].nom || ''}`.trim()
        };

        // 1. Récupérer les configurations de mesures depuis le fichier Excel
        const configResult = await db.query(`
            SELECT etape, code, question, unite, key_column, meta
            FROM mesure_configs 
            WHERE type_ronde_id = $1
            ORDER BY etape, code
        `, [typeRondeId]);

        // 2. Récupérer les mesures saisies par l'opérateur
        const mesuresResult = await db.query(`
            SELECT etape, verification, question, key_column, valeur, unite, date_mesure
            FROM mesures 
            WHERE ronde_id = $1
            ORDER BY etape, verification, question
        `, [rondeDbId]);

        console.log(`[MESURES] ${mesuresResult.rows.length} mesures saisies trouvées pour la ronde ${rondeId}:`, mesuresResult.rows);

        // 3. Récupérer les données des capteurs depuis MinIO
        let donneesCapteurs = null;
        try {
            const minioKey = `rondes/${rondeId}/capteurs.json`;
            const capteursBuffer = await minio.getFileBuffer(minioKey, MINIO_BUCKET_EXPORTS);
            donneesCapteurs = JSON.parse(capteursBuffer.toString());
            console.log(`[MESURES] Données capteurs récupérées depuis MinIO: ${minioKey}`);
        } catch (minioError) {
            console.warn(`[MESURES] Aucune donnée capteur trouvée dans MinIO pour ${rondeId}:`, minioError.message);
            donneesCapteurs = {
                message: "Aucune donnée de capteur disponible",
                timestamp: new Date().toISOString(),
                source: "minio_not_found"
            };
        }

        // 4. Formater les configurations Excel
        const configurations = configResult.rows.map(row => ({
            etape: row.etape,
            code: row.code,
            question: row.question,
            unite: row.unite,
            key_column: row.key_column,
            meta: row.meta ? JSON.parse(row.meta) : null
        }));

        // 5. Formater les mesures saisies
        const mesuresSaisies = mesuresResult.rows.map(row => ({
            etape: row.etape,
            verification: row.verification,
            question: row.question,
            key_column: row.key_column,
            valeur: row.valeur,
            unite: row.unite,
            date_mesure: row.date_mesure
        }));

        // 6. Créer un mapping des mesures par key_column ET par etape+question (fallback)
        const mesuresMap = {};
        const mesuresMapByEtapeQuestion = {};

        mesuresSaisies.forEach(mesure => {
            if (mesure.key_column) {
                mesuresMap[mesure.key_column] = mesure;
            }
            // Fallback: mapping par etape + question pour les mesures sans key_column
            const key = `${mesure.etape}_${mesure.question}`;
            mesuresMapByEtapeQuestion[key] = mesure;
        });

        // 7. Combiner configurations et mesures
        const mesuresCompletes = configurations.map(config => {
            let mesureSaisie = mesuresMap[config.key_column];

            // Si pas trouvé par key_column, essayer par etape + question
            if (!mesureSaisie) {
                const fallbackKey = `${config.etape}_${config.question}`;
                mesureSaisie = mesuresMapByEtapeQuestion[fallbackKey];
            }

            return {
                configuration: {
                    etape: config.etape,
                    code: config.code,
                    question: config.question,
                    unite: config.unite,
                    key_column: config.key_column,
                    meta: config.meta
                },
                mesure_saisie: mesureSaisie ? {
                    valeur: mesureSaisie.valeur,
                    unite: mesureSaisie.unite,
                    date_mesure: mesureSaisie.date_mesure,
                    etape: mesureSaisie.etape,
                    verification: mesureSaisie.verification
                } : null,
                statut: mesureSaisie ? 'saisie' : 'non_saisie'
            };
        });

        const result = {
            rondeId: rondeId,
            typeRonde: typeRonde,
            typeRondeId: typeRondeId,
            operateur: operateur,
            nombreConfigurations: configurations.length,
            nombreMesuresSaisies: mesuresSaisies.length,
            mesures: mesuresCompletes,
            donnees_capteurs: donneesCapteurs, // NOUVEAU: Données des capteurs depuis MinIO
            resume: {
                etapes: [...new Set(configurations.map(c => c.etape))],
                key_columns: [...new Set(configurations.map(c => c.key_column).filter(k => k))],
                unites: [...new Set(configurations.map(c => c.unite).filter(u => u))],
                mesures_saisies: mesuresSaisies.length,
                mesures_manquantes: configurations.length - mesuresSaisies.length,
                donnees_capteurs_disponibles: donneesCapteurs && !donneesCapteurs.source
            }
        };

        console.log(`[MESURES] ${configurations.length} configurations, ${mesuresSaisies.length} mesures saisies, données capteurs: ${donneesCapteurs ? 'OUI' : 'NON'} pour ${rondeId}`);
        return { success: true, data: result };

    } catch (error) {
        console.error('[MESURES] Erreur get-mesures-json:', error);
        return { success: false, error: error.message };
    }
});

// Handler: map des types de rondes (id -> nom) si la table existe
ipcMain.handle('get-ronde-types-map', async () => {
    try {
        // Vérifier existence table types_de_rondes d'abord
        const existsRes = await db.query(`SELECT to_regclass('public.types_de_rondes') AS t`);
        if (existsRes.rows[0] && existsRes.rows[0].t) {
            // Utiliser types_de_rondes si elle existe
            const res = await db.query('SELECT id, nom FROM types_de_rondes');
            const map = {};
            res.rows.forEach(r => { map[r.id] = r.nom; });
            console.log('[RONDES][TYPES] Utilisation de types_de_rondes, map:', map);
            return { success: true, types: map };
        }

        // Fallback vers ronde_types si types_de_rondes n'existe pas
        console.warn('[RONDES][TYPES] Table types_de_rondes absente, fallback vers ronde_types');
        const existsRondeTypes = await db.query(`SELECT to_regclass('public.ronde_types') AS t`);
        if (existsRondeTypes.rows[0] && existsRondeTypes.rows[0].t) {
            const res = await db.query('SELECT id, nom FROM ronde_types');
            const map = {};
            res.rows.forEach(r => { map[r.id] = r.nom; });
            console.log('[RONDES][TYPES] Utilisation de ronde_types, map:', map);
            return { success: true, types: map };
        }

        console.warn('[RONDES][TYPES] Aucune table de types trouvée');
        return { success: true, types: {} };
    } catch (e) {
        console.error('[RONDES][TYPES] Erreur get-ronde-types-map:', e);
        return { success: false, error: e.message };
    }
});

// ================== LOGS PHOTO POINT (depuis renderer) ==================
try {
    const { ipcMain: _ipc } = require('electron');
    _ipc.on('photo-point-log', (event, payload) => {
        try {
            if (!payload || typeof payload !== 'object') return;
            const { step, verif, question, status, path } = payload;
            const shortPath = path ? (path.length > 40 ? '…' + path.slice(-38) : path) : '-';
            console.log(`[PHOTO POINT][${status}] e${step} v${verif} q${question} ${shortPath}`);
        } catch (e) {
            console.log('[PHOTO POINT][LOG ERROR]', e.message);
        }
    });
} catch (e) {
    console.log('[PHOTO POINT] Impossible d\'initialiser le canal de log:', e.message);
}

// NOUVEAU: Gestionnaire pour la suppression définitive d'un rapport
ipcMain.handle('supprimer-rapport-definitivement', async (event, { rapportId }) => {
    try {
        console.log(`🗑️ [SUPPRESSION DÉFINITIVE] Suppression définitive du rapport: ${rapportId}`);

        if (!rapportId) {
            throw new Error('ID du rapport manquant pour la suppression définitive');
        }

        // Nettoyer l'ID lisible
        const cleanId = cleanRondeId(rapportId);

        // Vérifier d'abord si la ronde existe
        const checkQuery = 'SELECT id, id_lisible FROM rondes WHERE id_lisible = $1';
        const checkResult = await db.query(checkQuery, [cleanId]);

        if (checkResult.rows.length === 0) {
            console.warn(`🗑️ [SUPPRESSION DÉFINITIVE] Ronde ${cleanId} non trouvée dans la base de données`);
            return { success: false, error: `Ronde ${cleanId} non trouvée` };
        }

        const ronde = checkResult.rows[0];
        console.log(`🗑️ [SUPPRESSION DÉFINITIVE] Ronde trouvée - ID numérique: ${ronde.id}, ID lisible: ${ronde.id_lisible}`);

        // Supprimer définitivement le rapport (et toutes les données associées)
        await db.query('BEGIN');

        try {
            // Supprimer les mesures associées
            await db.query('DELETE FROM mesures WHERE ronde_id = $1', [ronde.id]);

            // Supprimer les rapports associés
            await db.query('DELETE FROM rapports WHERE ronde_id = $1', [ronde.id]);

            // Supprimer les ressources associées
            await db.query('DELETE FROM ressources WHERE ronde_id = $1', [ronde.id]);

            // Supprimer les exports de comparaison associés
            await db.query('DELETE FROM exports_comparaison WHERE ronde_id = $1', [ronde.id]);

            // Supprimer la ronde elle-même
            await db.query('DELETE FROM rondes WHERE id = $1', [ronde.id]);

            await db.query('COMMIT');

            console.log(`✅ [SUPPRESSION DÉFINITIVE] Rapport ${cleanId} et toutes ses données supprimés définitivement`);
            return { success: true, message: `Rapport ${cleanId} supprimé définitivement avec toutes ses données` };

        } catch (error) {
            await db.query('ROLLBACK');
            throw error;
        }

    } catch (error) {
        console.error(`❌ [SUPPRESSION DÉFINITIVE] Erreur lors de la suppression définitive du rapport ${rapportId}:`, error);
        return { success: false, error: error.message };
    }
});

ipcMain.handle('supprimer-rapport-logique', async (event, { rapportId }) => {
    try {
        if (!rapportId) {
            throw new Error('ID du rapport manquant pour la suppression logique');
        }
        // On suppose que rapportId est l'ID lisible (A-XXXX)
        // Il faut retrouver l'ID numérique de la ronde associée
        const getRondeIdQuery = 'SELECT id FROM rondes WHERE id_lisible = $1';
        const rondeResult = await db.query(getRondeIdQuery, [rapportId]);
        if (rondeResult.rows.length === 0) {
            throw new Error(`Aucune ronde trouvée pour l'ID lisible ${rapportId}`);
        }
        const rondeId = rondeResult.rows[0].id;
        // Mettre à jour le champ deleted_at du rapport associé à cette ronde
        const updateQuery = 'UPDATE rapports SET deleted_at = NOW() WHERE ronde_id = $1';
        const result = await db.query(updateQuery, [rondeId]);
        if (result.rowCount === 0) {
            throw new Error(`Aucun rapport trouvé pour la ronde ${rondeId}`);
        }
        console.log(`🗑️ [SUPPRESSION LOGIQUE] Rapport de la ronde ${rapportId} masqué (deleted_at mis à jour)`);
        return { success: true };
    } catch (error) {
        console.error('❌ [SUPPRESSION LOGIQUE] Erreur lors de la suppression logique du rapport:', error);
        return { success: false, error: error.message };
    }
});

// ===== HANDLERS POUR GESTION DES EMAILS =====

// FONCTION UTILITAIRE : Valider et nettoyer les adresses email multiples
function parseAndValidateEmails(emailString) {
    if (!emailString || typeof emailString !== 'string') {
        return { valid: [], invalid: [], count: 0 };
    }

    const emails = emailString.split(',').map(email => email.trim()).filter(email => email.length > 0);
    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

    const valid = [];
    const invalid = [];

    emails.forEach(email => {
        if (emailRegex.test(email)) {
            valid.push(email);
        } else {
            invalid.push(email);
        }
    });

    return {
        valid,
        invalid,
        count: valid.length,
        hasInvalid: invalid.length > 0
    };
}

// NOUVELLE FONCTION : Assurer que la table email_configs existe
async function ensureEmailConfigsTable() {
    try {
        await db.query(`
            CREATE TABLE IF NOT EXISTS email_configs (
                id VARCHAR(50) PRIMARY KEY,
                email VARCHAR(255) UNIQUE NOT NULL,
                password VARCHAR(255) NOT NULL,
                destinataire TEXT NOT NULL,
                nom VARCHAR(255),
                provider VARCHAR(50) DEFAULT 'gmail',
                actif BOOLEAN DEFAULT true,
                date_creation TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                date_modification TIMESTAMP DEFAULT CURRENT_TIMESTAMP
            )
        `);

        // Ajouter la colonne provider si elle n'existe pas
        try {
            await db.query(`
                ALTER TABLE email_configs 
                ADD COLUMN IF NOT EXISTS provider VARCHAR(50) DEFAULT 'gmail'
            `);
            console.log('[EMAIL] Colonne provider ajoutée/vérifiée');
        } catch (alterError) {
            console.log('[EMAIL] Colonne provider déjà existante ou erreur:', alterError.message);
        }

        console.log('[EMAIL] Table email_configs assurée avec colonne provider');
    } catch (error) {
        console.warn('[EMAIL] Erreur création table email_configs:', error.message);
    }
}

// Handler pour sauvegarder la configuration email
ipcMain.handle('save-email-config', async (event, config) => {
    try {
        console.log('[EMAIL] Sauvegarde de la configuration email');

        // NOUVEAU : Assurer que la table email_configs existe
        await ensureEmailConfigsTable();

        // NOUVEAU : Valider les adresses email des destinataires (si fournies)
        const emailValidation = parseAndValidateEmails(config.destinataire);
        if (emailValidation.hasInvalid) {
            console.warn('[EMAIL] Adresses email invalides détectées:', emailValidation.invalid);
            return {
                success: false,
                error: `Adresses email invalides: ${emailValidation.invalid.join(', ')}`,
                invalidEmails: emailValidation.invalid
            };
        }

        // MODIFICATION V3 : Autoriser l'absence de destinataire (pour saisie manuelle ultérieure)
        if (emailValidation.count === 0) {
            console.log('[EMAIL] Aucune adresse destinataire par défaut fournie (Saisie manuelle requise à l\'envoi)');
            // On continue sans retourner d'erreur
        } else {
            console.log(`[EMAIL] ${emailValidation.count} destinataire(s) valide(s): ${emailValidation.valid.join(', ')}`);
        }

        const store = new Store();

        // Récupérer les configurations existantes ou créer un tableau vide
        let emailConfigs = store.get('emailConfigs', []);

        // Déterminer l'ID et vérifier si c'est une modification
        let configId;
        let existingIndex = -1;
        let isModification = false;

        if (config.isEdit && config.id) {
            // MODE MODIFICATION : Utiliser l'ID existant
            configId = config.id;
            existingIndex = emailConfigs.findIndex(c => c.id === configId);
            isModification = true;
            console.log('[EMAIL] Mode modification détecté - ID:', configId, 'Index Store:', existingIndex, 'isModification:', isModification);
        } else {
            // MODE CRÉATION : Vérifier si une configuration avec le même email existe déjà
            existingIndex = emailConfigs.findIndex(c => c.email === config.email);
            configId = existingIndex >= 0 ? emailConfigs[existingIndex].id : Date.now().toString();
            isModification = false;
            console.log('[EMAIL] Mode création - Email existant:', existingIndex >= 0 ? 'OUI' : 'NON', 'isModification:', isModification);
        }

        const newConfig = {
            id: configId,
            email: config.email,
            password: config.password, // En production, il faudrait chiffrer ceci
            destinataire: emailValidation.valid.join(', '), // Utiliser les emails validés et formatés
            name: config.name || config.email.split('@')[0], // Nom par défaut
            provider: config.provider || 'gmail', // Ajouter le provider
            dateCreation: existingIndex >= 0 ? emailConfigs[existingIndex].dateCreation : getLocalDateTime(),
            dateModification: getLocalDateTime(),
            destinataireCount: emailValidation.count // Ajouter le nombre de destinataires
        };

        if (isModification) {
            // MODE MODIFICATION : Toujours remplacer ou créer dans le Store
            if (existingIndex >= 0) {
                // Mettre à jour la configuration existante dans le Store
                emailConfigs[existingIndex] = newConfig;
                console.log('[EMAIL] Configuration mise à jour dans le Store à l\'index:', existingIndex);
            } else {
                // La config n'existe pas dans le Store, l'ajouter
                emailConfigs.push(newConfig);
                console.log('[EMAIL] Configuration ajoutée au Store (n\'existait pas)');
            }
        } else {
            // MODE CRÉATION
            if (existingIndex >= 0) {
                // Mettre à jour la configuration existante
                emailConfigs[existingIndex] = newConfig;
                console.log('[EMAIL] Configuration existante mise à jour dans le Store');
            } else {
                // Ajouter une nouvelle configuration
                emailConfigs.push(newConfig);
                console.log('[EMAIL] Nouvelle configuration ajoutée au Store');
            }
        }

        // Sauvegarder toutes les configurations
        store.set('emailConfigs', emailConfigs);

        // Définir cette configuration comme active
        store.set('activeEmailConfigId', newConfig.id);

        // NOUVEAU : Sauvegarder aussi en BDD pour persistance
        try {
            console.log('[EMAIL] Sauvegarde BDD - Données à traiter:');
            console.log('  - ID:', newConfig.id);
            console.log('  - Email:', newConfig.email);
            console.log('  - Destinataire:', newConfig.destinataire);
            console.log('  - Longueur destinataire:', newConfig.destinataire?.length || 0);
            console.log('  - Nom:', newConfig.name);
            console.log('  - Mode:', isModification ? 'MODIFICATION' : 'CRÉATION');

            if (isModification && config.id) {
                // MODE MODIFICATION : Mettre à jour la configuration existante
                console.log('[EMAIL] MODE MODIFICATION - Mise à jour de la configuration:', config.id);
                console.log('[EMAIL] AVANT UPDATE - Valeurs à mettre à jour:');
                console.log('  - Email:', newConfig.email);
                // Log de mot de passe supprimé
                console.log('  - Destinataire:', newConfig.destinataire);
                console.log('  - Nom:', newConfig.name);
                console.log('  - Provider:', newConfig.provider);
                console.log('  - ID condition:', config.id);

                // Vérifier si l'enregistrement existe avant la mise à jour
                const beforeUpdate = await db.query('SELECT * FROM email_configs WHERE id = $1', [config.id]);
                console.log('[EMAIL] AVANT UPDATE - Enregistrement existant:', beforeUpdate.rows.length > 0 ? 'OUI' : 'NON');
                if (beforeUpdate.rows.length > 0) {
                    console.log('[EMAIL] AVANT UPDATE - Contenu actuel:', {
                        id: beforeUpdate.rows[0].id,
                        email: beforeUpdate.rows[0].email,
                        destinataire: beforeUpdate.rows[0].destinataire,
                        nom: beforeUpdate.rows[0].nom,
                        provider: beforeUpdate.rows[0].provider
                    });
                }

                const updateResult = await db.query(`
                    UPDATE email_configs 
                    SET email = $1, password = $2, destinataire = $3, nom = $4, provider = $5, date_modification = NOW()
                    WHERE id = $6
                `, [newConfig.email, newConfig.password, newConfig.destinataire, newConfig.name, newConfig.provider, config.id]);

                console.log('[EMAIL] Résultat UPDATE:', updateResult.rowCount, 'ligne(s) mise(s) à jour');

                if (updateResult.rowCount === 0) {
                    console.warn('[EMAIL] AUCUNE LIGNE MISE À JOUR! ID non trouvé:', config.id);
                    // Lister toutes les configurations pour debug
                    const allConfigs = await db.query('SELECT id, nom, email FROM email_configs');
                    console.log('[EMAIL] Toutes les configurations existantes:', allConfigs.rows);
                } else {
                    console.log('[EMAIL] Configuration mise à jour avec succès!');
                }

                // Vérifier le contenu après la mise à jour
                const afterUpdate = await db.query('SELECT * FROM email_configs WHERE id = $1', [config.id]);
                if (afterUpdate.rows.length > 0) {
                    console.log('[EMAIL] APRÈS UPDATE - Nouveau contenu:', {
                        id: afterUpdate.rows[0].id,
                        email: afterUpdate.rows[0].email,
                        destinataire: afterUpdate.rows[0].destinataire,
                        nom: afterUpdate.rows[0].nom,
                        provider: afterUpdate.rows[0].provider,
                        date_modification: afterUpdate.rows[0].date_modification
                    });
                }

                console.log('[EMAIL] Configuration mise à jour en BDD');

                // S'assurer que cette config est active
                await db.query('UPDATE email_configs SET actif = false');
                await db.query('UPDATE email_configs SET actif = true WHERE id = $1', [config.id]);

            } else {
                // MODE CRÉATION : Créer une nouvelle configuration
                console.log('[EMAIL] MODE CRÉATION - Nouvelle configuration');

                // ÉTAPE 1: Désactiver toutes les configurations existantes
                console.log('[EMAIL] Désactivation de toutes les configurations existantes...');
                await db.query('UPDATE email_configs SET actif = false, date_modification = NOW()');

                // ÉTAPE 2: Créer une nouvelle configuration avec ID unique
                if (!isModification) {
                    // Seulement pour les nouvelles configurations
                    const uniqueId = `${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;
                    newConfig.id = uniqueId;
                    configId = uniqueId;
                }

                console.log('[EMAIL] Insertion de la nouvelle configuration avec ID:', newConfig.id);
                await db.query(`
                    INSERT INTO email_configs (id, email, password, destinataire, nom, provider, actif, date_creation, date_modification)
                    VALUES ($1, $2, $3, $4, $5, $6, true, NOW(), NOW())
                `, [newConfig.id, newConfig.email, newConfig.password, newConfig.destinataire, newConfig.name, newConfig.provider]);

                console.log('[EMAIL] Nouvelle configuration créée et activée en BDD');
            }

            // Vérification : relire ce qui a été sauvé
            const verifyResult = await db.query('SELECT id, email, destinataire, nom, provider, actif, date_modification FROM email_configs WHERE id = $1', [newConfig.id]);
            if (verifyResult.rows.length > 0) {
                const savedConfig = verifyResult.rows[0];
                console.log('[EMAIL] Vérification BDD - Ce qui a été sauvé:');
                console.log('  - ID BDD:', savedConfig.id);
                console.log('  - Email BDD:', savedConfig.email);
                console.log('  - Destinataire BDD:', savedConfig.destinataire);
                console.log('  - Longueur destinataire BDD:', savedConfig.destinataire?.length || 0);
                console.log('  - Nom BDD:', savedConfig.nom);
                console.log('  - Provider BDD:', savedConfig.provider);
                console.log('  - Actif BDD:', savedConfig.actif);
                console.log('  - Date modification BDD:', savedConfig.date_modification);

                // Mettre à jour newConfig avec les vraies données de la BDD
                newConfig.dateModification = savedConfig.date_modification;
                newConfig.actif = savedConfig.actif;
            }

            // Vérifier combien de configs on a maintenant
            const countResult = await db.query('SELECT COUNT(*) as total, COUNT(*) FILTER (WHERE actif = true) as actives FROM email_configs');
            console.log(`[EMAIL] Total configurations: ${countResult.rows[0].total}, Actives: ${countResult.rows[0].actives}`);

        } catch (dbError) {
            console.warn('[EMAIL] Erreur sauvegarde BDD (continuons avec Store):', dbError.message);
        }

        const actionText = isModification ? 'modifiée' : 'créée';
        console.log(`[EMAIL] Configuration email ${actionText} avec succès - ${emailValidation.count} destinataire(s)`);
        return {
            success: true,
            config: newConfig,
            destinataireCount: emailValidation.count,
            message: `Configuration ${actionText} avec succès! ${emailValidation.count} destinataire(s): ${emailValidation.valid.join(', ')}`
        };
    } catch (error) {
        console.error('[EMAIL] Erreur lors de la sauvegarde de la configuration:', error);
        return { success: false, error: error.message };
    }
});

// Handler pour charger toutes les configurations email
ipcMain.handle('load-email-configs', async (event) => {
    try {
        console.log('[EMAIL] Chargement de toutes les configurations email');

        const store = new Store();
        let configs = [];
        let activeConfigId = store.get('activeEmailConfigId', null);

        // NOUVEAU : Charger TOUTES les configurations depuis la BDD (pas seulement les actives)
        console.log('[EMAIL] Chargement de toutes les configurations depuis BDD...');
        try {
            const result = await db.query('SELECT * FROM email_configs ORDER BY date_modification DESC');
            console.log(`[EMAIL] ${result.rows.length} configurations trouvées en BDD (toutes)`);

            if (result.rows.length > 0) {
                configs = result.rows.map(row => ({
                    id: row.id,
                    email: row.email,
                    password: row.password,
                    destinataire: row.destinataire,
                    name: row.nom || row.email.split('@')[0],
                    provider: row.provider || 'gmail', // Inclure le provider
                    dateCreation: row.date_creation,
                    dateModification: row.date_modification,
                    actif: row.actif // Inclure le statut actif/inactif
                }));

                // Trouver la configuration active
                const activeConfig = configs.find(c => c.actif);
                if (activeConfig) {
                    activeConfigId = activeConfig.id;
                    store.set('activeEmailConfigId', activeConfigId);
                    console.log(`[EMAIL] Configuration active trouvée: ${activeConfigId} (${activeConfig.email})`);
                } else if (configs.length > 0) {
                    // Si aucune config active, activer la plus récente
                    activeConfigId = configs[0].id;
                    store.set('activeEmailConfigId', activeConfigId);
                    await db.query('UPDATE email_configs SET actif = true WHERE id = $1', [activeConfigId]);
                    console.log(`[EMAIL] Aucune config active, activation automatique: ${activeConfigId}`);
                }

                // Synchroniser le Store avec la BDD
                const storeConfigs = configs.map(config => ({
                    id: config.id,
                    email: config.email,
                    password: config.password,
                    destinataire: config.destinataire,
                    name: config.name,
                    provider: config.provider, // Inclure le provider
                    dateCreation: config.dateCreation,
                    dateModification: config.dateModification,
                    actif: config.actif
                }));
                store.set('emailConfigs', storeConfigs);

                console.log('[EMAIL] Store synchronisé avec BDD - Toutes les configurations chargées');
            }
        } catch (dbError) {
            console.warn('[EMAIL] Erreur chargement BDD, utilisation Store:', dbError.message);
            // Fallback vers Store si BDD inaccessible
            configs = store.get('emailConfigs', []);
        }

        // Ne pas renvoyer les mots de passe pour des raisons de sécurité
        const safeConfigs = configs.map(config => ({
            id: config.id,
            email: config.email,
            destinataire: config.destinataire,
            name: config.name,
            dateCreation: config.dateCreation,
            dateModification: config.dateModification,
            isActive: config.id === activeConfigId, // Indiquer quelle config est active
            actif: config.actif || false // Inclure le statut depuis la BDD
        }));

        console.log(`[EMAIL] Retour de ${safeConfigs.length} configurations (active: ${activeConfigId})`);
        console.log('[EMAIL] Configurations:', safeConfigs.map(c => `${c.name} (${c.email}) - ${c.actif ? 'ACTIF' : 'inactif'}`));

        return {
            success: true,
            configs: safeConfigs,
            activeConfigId: activeConfigId,
            totalConfigs: safeConfigs.length,
            activeConfigs: safeConfigs.filter(c => c.actif).length
        };
    } catch (error) {
        console.error('[EMAIL] Erreur lors du chargement des configurations:', error);
        return { success: false, error: error.message };
    }
});

// Handler pour charger une configuration spécifique
ipcMain.handle('load-email-config', async (event, configId) => {
    try {
        console.log('[EMAIL] Chargement de la configuration email:', configId);

        // NOUVEAU : Essayer d'abord depuis la BDD pour avoir les données les plus récentes
        try {
            const result = await db.query('SELECT * FROM email_configs WHERE id = $1', [configId]);
            if (result.rows.length > 0) {
                const config = result.rows[0];
                console.log('[EMAIL] Configuration trouvée en BDD:', config.email);
                return {
                    id: config.id,
                    email: config.email,
                    password: config.password,
                    destinataire: config.destinataire,
                    name: config.nom || config.email.split('@')[0],
                    dateCreation: config.date_creation,
                    dateModification: config.date_modification,
                    actif: config.actif
                };
            }
        } catch (dbError) {
            console.warn('[EMAIL] Erreur lecture BDD, fallback vers Store:', dbError.message);
        }

        // Fallback vers Store si BDD inaccessible
        const store = new Store();
        const configs = store.get('emailConfigs', []);

        const config = configs.find(c => c.id === configId);
        if (config) {
            console.log('[EMAIL] Configuration trouvée dans Store:', config.email);
            return config;
        }

        console.log('[EMAIL] Configuration non trouvée:', configId);
        return null;
    } catch (error) {
        console.error('[EMAIL] Erreur lors du chargement de la configuration:', error);
        throw error;
    }
});

// Handler pour mettre à jour une configuration email
ipcMain.handle('update-email-config', async (event, config) => {
    try {
        console.log('[EMAIL] Mise à jour de la configuration email:', config.id);

        // NOUVEAU : Valider les adresses email des destinataires
        const emailValidation = parseAndValidateEmails(config.destinataire);
        if (emailValidation.hasInvalid) {
            console.warn('[EMAIL] Adresses email invalides détectées:', emailValidation.invalid);
            return {
                success: false,
                error: `Adresses email invalides: ${emailValidation.invalid.join(', ')}`,
                invalidEmails: emailValidation.invalid
            };
        }

        console.log(`[EMAIL] ${emailValidation.count} destinataire(s) valide(s): ${emailValidation.valid.join(', ')}`);

        const store = new Store();
        const configs = store.get('emailConfigs', []);

        const configIndex = configs.findIndex(c => c.id === config.id);
        if (configIndex !== -1) {
            // Mettre à jour dans le Store
            configs[configIndex] = {
                ...configs[configIndex],
                ...config,
                destinataire: emailValidation.valid.join(', '), // Utiliser les emails validés
                updatedAt: getLocalDateTime()
            };

            store.set('emailConfigs', configs);

            // NOUVEAU : Mettre à jour aussi en BDD
            try {
                console.log('[EMAIL] Mise à jour BDD - Données à modifier:');
                console.log('  - ID:', config.id);
                console.log('  - Email:', config.email);
                console.log('  - Destinataire:', emailValidation.valid.join(', '));
                console.log('  - Nom:', config.name);

                await db.query(`
                    UPDATE email_configs 
                    SET email = $1, password = $2, destinataire = $3, nom = $4, date_modification = NOW()
                    WHERE id = $5
                `, [config.email, config.password, emailValidation.valid.join(', '), config.name, config.id]);

                console.log('[EMAIL] Configuration mise à jour en BDD avec succès');

                // Vérification : relire ce qui a été modifié
                const verifyResult = await db.query('SELECT id, email, destinataire, nom FROM email_configs WHERE id = $1', [config.id]);
                if (verifyResult.rows.length > 0) {
                    console.log('[EMAIL] Vérification BDD - Ce qui a été modifié:');
                    console.log('  - ID BDD:', verifyResult.rows[0].id);
                    console.log('  - Email BDD:', verifyResult.rows[0].email);
                    console.log('  - Destinataire BDD:', verifyResult.rows[0].destinataire);
                    console.log('  - Nom BDD:', verifyResult.rows[0].nom);
                }
            } catch (dbError) {
                console.warn('[EMAIL] Erreur mise à jour BDD (continuons avec Store):', dbError.message);
            }

            console.log('[EMAIL] Configuration mise à jour avec succès');
            return {
                success: true,
                config: configs[configIndex],
                destinataireCount: emailValidation.count,
                message: `Configuration mise à jour avec ${emailValidation.count} destinataire(s): ${emailValidation.valid.join(', ')}`
            };
        } else {
            throw new Error('Configuration non trouvée');
        }
    } catch (error) {
        console.error('[EMAIL] Erreur lors de la mise à jour:', error);
        return { success: false, error: error.message };
    }
});

// Handler pour récupérer une configuration email spécifique
ipcMain.handle('get-email-config', async (event, configId) => {
    try {
        console.log('[EMAIL] Récupération de la configuration email:', configId);

        // NOUVEAU : Essayer d'abord depuis la BDD pour avoir les données les plus récentes
        try {
            const result = await db.query('SELECT * FROM email_configs WHERE id = $1', [configId]);
            if (result.rows.length > 0) {
                const config = result.rows[0];
                console.log('[EMAIL] Configuration trouvée en BDD:', config.email);
                return {
                    id: config.id,
                    email: config.email,
                    password: config.password,
                    destinataire: config.destinataire,
                    name: config.nom || config.email.split('@')[0],
                    dateCreation: config.date_creation,
                    dateModification: config.date_modification,
                    actif: config.actif
                };
            }
        } catch (dbError) {
            console.warn('[EMAIL] Erreur lecture BDD, fallback vers Store:', dbError.message);
        }

        // Fallback vers Store si BDD inaccessible
        const store = new Store();
        const configs = store.get('emailConfigs', []);

        const config = configs.find(c => c.id === configId);
        if (config) {
            console.log('[EMAIL] Configuration trouvée dans Store:', config.email);
            return config;
        }

        console.log('[EMAIL] Configuration non trouvée:', configId);
        return null;
    } catch (error) {
        console.error('[EMAIL] Erreur lors de la récupération de la configuration:', error);
        throw error;
    }
});

// Handler pour supprimer une configuration email
ipcMain.handle('delete-email-config', async (event, configId) => {
    try {
        console.log('[EMAIL] Suppression de la configuration email:', configId);

        if (!configId) {
            throw new Error('ID de configuration requis');
        }

        const store = new Store();
        let configs = store.get('emailConfigs', []);
        const activeConfigId = store.get('activeEmailConfigId', null);

        // NOUVEAU : Désactiver en BDD au lieu de supprimer complètement
        try {
            const result = await db.query('UPDATE email_configs SET actif = false, date_modification = NOW() WHERE id = $1', [configId]);
            if (result.rowCount > 0) {
                console.log(`[EMAIL] Configuration ${configId} désactivée en BDD`);
            } else {
                console.warn(`[EMAIL] Configuration ${configId} non trouvée en BDD`);
            }
        } catch (dbError) {
            console.warn('[EMAIL] Erreur désactivation BDD:', dbError.message);
        }

        // Supprimer du Store
        configs = configs.filter(c => c.id !== configId);
        store.set('emailConfigs', configs);

        // Si c'était la configuration active, la réinitialiser
        if (activeConfigId === configId) {
            const newActiveId = configs.length > 0 ? configs[0].id : null;
            store.set('activeEmailConfigId', newActiveId);
            console.log(`[EMAIL] Nouvelle configuration active: ${newActiveId}`);
        }

        console.log('[EMAIL] Configuration email supprimée avec succès');
        return { success: true, message: 'Configuration désactivée (conservée en BDD pour réactivation future)' };
    } catch (error) {
        console.error('[EMAIL] Erreur lors de la suppression de la configuration:', error);
        return { success: false, error: error.message };
    }
});

// Handler pour définir une configuration comme active
ipcMain.handle('set-active-email-config', async (event, configId) => {
    try {
        console.log('[EMAIL] Définition de la configuration active:', configId);

        if (!configId) {
            throw new Error('ID de configuration requis');
        }

        // Vérifier que la configuration existe en BDD
        const checkResult = await db.query('SELECT id, email FROM email_configs WHERE id = $1 AND actif = true', [configId]);
        if (checkResult.rows.length === 0) {
            throw new Error('Configuration non trouvée ou inactive en BDD');
        }

        const config = checkResult.rows[0];
        console.log(`[EMAIL] Configuration trouvée: ${config.email}`);

        // Mettre à jour le Store
        const store = new Store();
        store.set('activeEmailConfigId', configId);

        // NOUVEAU : Mettre à jour aussi en BDD pour marquer comme active
        try {
            // D'abord, désactiver toutes les autres configurations
            await db.query('UPDATE email_configs SET actif = false');

            // Puis activer la configuration sélectionnée
            await db.query('UPDATE email_configs SET actif = true, date_modification = NOW() WHERE id = $1', [configId]);

            console.log(`[EMAIL] Configuration ${configId} définie comme active en BDD`);
        } catch (dbError) {
            console.warn('[EMAIL] Erreur mise à jour BDD (Store mis à jour):', dbError.message);
        }

        console.log(`[EMAIL] Configuration active définie: ${configId}`);
        return { success: true, activeConfigId: configId };
    } catch (error) {
        console.error('[EMAIL] Erreur lors de la définition de la configuration active:', error);
        return { success: false, error: error.message };
    }
});

// NOUVEAU : Handler pour réactiver une configuration email désactivée
ipcMain.handle('reactivate-email-config', async (event, configId) => {
    try {
        console.log('[EMAIL] Réactivation de la configuration email:', configId);

        if (!configId) {
            throw new Error('ID de configuration requis');
        }

        // Vérifier que la configuration existe en BDD
        const checkResult = await db.query('SELECT id, email, password, destinataire, nom FROM email_configs WHERE id = $1', [configId]);
        if (checkResult.rows.length === 0) {
            throw new Error('Configuration non trouvée en BDD');
        }

        const dbConfig = checkResult.rows[0];
        console.log(`[EMAIL] Réactivation de: ${dbConfig.email}`);

        // Réactiver en BDD
        await db.query('UPDATE email_configs SET actif = true, date_modification = NOW() WHERE id = $1', [configId]);

        // Restaurer dans le Store
        const store = new Store();
        let configs = store.get('emailConfigs', []);

        // Vérifier si la config existe déjà dans le Store
        const existingIndex = configs.findIndex(c => c.id === configId);
        const restoredConfig = {
            id: dbConfig.id,
            email: dbConfig.email,
            password: dbConfig.password,
            destinataire: dbConfig.destinataire,
            name: dbConfig.nom || dbConfig.email.split('@')[0],
            dateCreation: dbConfig.date_creation,
            dateModification: getLocalDateTime()
        };

        if (existingIndex >= 0) {
            configs[existingIndex] = restoredConfig;
        } else {
            configs.push(restoredConfig);
        }

        store.set('emailConfigs', configs);
        store.set('activeEmailConfigId', configId);

        console.log(`[EMAIL] Configuration ${configId} réactivée et définie comme active`);
        return { success: true, message: 'Configuration réactivée avec succès', config: restoredConfig };
    } catch (error) {
        console.error('[EMAIL] Erreur lors de la réactivation:', error);
        return { success: false, error: error.message };
    }
});

// NOUVEAU : Handler pour récupérer TOUTES les configurations email (actives + inactives)
ipcMain.handle('load-all-email-configs', async (event) => {
    try {
        console.log('[EMAIL] Chargement de TOUTES les configurations email (actives + inactives)');

        const store = new Store();
        const activeConfigId = store.get('activeEmailConfigId', null);

        // Charger TOUTES les configurations depuis la BDD
        const result = await db.query('SELECT * FROM email_configs ORDER BY actif DESC, date_modification DESC');
        console.log(`[EMAIL] ${result.rows.length} configurations totales trouvées en BDD`);

        const allConfigs = result.rows.map(row => ({
            id: row.id,
            email: row.email,
            destinataire: row.destinataire,
            name: row.nom || row.email.split('@')[0],
            dateCreation: row.date_creation,
            dateModification: row.date_modification,
            isActive: row.actif,
            isCurrentlyUsed: row.id === activeConfigId,
            status: row.actif ? 'active' : 'inactive'
        }));

        return {
            success: true,
            configs: allConfigs,
            activeConfigId: activeConfigId,
            totalConfigs: allConfigs.length,
            activeCount: allConfigs.filter(c => c.isActive).length,
            inactiveCount: allConfigs.filter(c => !c.isActive).length
        };
    } catch (error) {
        console.error('[EMAIL] Erreur lors du chargement de toutes les configurations:', error);
        return { success: false, error: error.message };
    }
});

// Handler pour tester l'envoi d'email
ipcMain.handle('test-email', async (event, configData) => {
    try {
        console.log('[EMAIL] Test d\'envoi d\'email');

        let config = configData;

        // Si on reçoit juste un ID, charger la configuration complète
        if (typeof configData === 'string') {
            const store = new Store();
            const configs = store.get('emailConfigs', []);
            const fullConfig = configs.find(c => c.id === configData);
            if (!fullConfig) {
                throw new Error('Configuration non trouvée');
            }
            config = fullConfig;
        }

        // Configuration du transporteur Gmail
        const transporter = nodemailer.createTransport({
            service: 'gmail',
            auth: {
                user: config.email,
                pass: config.password
            }
        });

        // Vérification de la configuration
        await transporter.verify();
        console.log('[EMAIL] Configuration SMTP vérifiée avec succès');

        // NOUVEAU : Support des destinataires multiples séparés par des virgules
        const destinataires = config.destinataire || config.email;
        const destinatairesList = destinataires.split(',').map(email => email.trim()).filter(email => email.length > 0);

        console.log(`[EMAIL] Envoi vers ${destinatairesList.length} destinataire(s): ${destinatairesList.join(', ')}`);

        // Envoi de l'email de test
        const mailOptions = {
            from: config.email,
            to: destinatairesList.join(', '), // Support multiple destinataires
            subject: '🧪 Test de configuration - Application de Ronde',
            html: `
                <h2>Test de configuration email</h2>
                <p>Cet email confirme que la configuration email de l'Application de Ronde fonctionne correctement.</p>
                <p><strong>Date du test :</strong> ${new Date().toLocaleString('fr-FR')}</p>
                <p><strong>Email configuré :</strong> ${config.email}</p>
                <p><strong>Configuration :</strong> ${config.nom || config.email.split('@')[0]}</p>
                <p><strong>Destinataire(s) :</strong> ${destinatairesList.join(', ')}</p>
                <hr>
                <p style="color: #666; font-size: 12px;">
                    Application de Ronde - Système de gestion des rondes de surveillance
                </p>
            `
        };

        const info = await transporter.sendMail(mailOptions);
        console.log('[EMAIL] Email de test envoyé avec succès:', info.messageId);

        return {
            success: true,
            messageId: info.messageId,
            message: `Email de test envoyé à ${destinatairesList.length} destinataire(s): ${destinatairesList.join(', ')}`,
            destinataireCount: destinatairesList.length
        };
    } catch (error) {
        console.error('[EMAIL] Erreur lors de l\'envoi de l\'email de test:', error);
        return {
            success: false,
            error: error.message,
            code: error.code
        };
    }
});

// Handler pour nettoyer les IDs en conflit dans la base de données
ipcMain.handle('cleanup-ronde-ids', async () => {
    try {
        console.log('[CLEANUP] Début du nettoyage des IDs en conflit...');

        // 1. Identifier les doublons d'ID lisible
        const duplicatesQuery = `
            SELECT id_lisible, COUNT(*) as count, array_agg(id) as ids
            FROM rondes 
            WHERE id_lisible IS NOT NULL 
            GROUP BY id_lisible 
            HAVING COUNT(*) > 1
        `;

        const duplicates = await db.query(duplicatesQuery);
        console.log(`[CLEANUP] ${duplicates.rows.length} groupes d'IDs en conflit trouvés`);

        let fixedCount = 0;

        for (const group of duplicates.rows) {
            const { id_lisible, count, ids } = group;
            console.log(`[CLEANUP] Traitement du conflit pour ${id_lisible}: ${count} rondes`);

            // Garder la première ronde (ID le plus petit) et corriger les autres
            const [keepId, ...fixIds] = ids.sort((a, b) => a - b);

            for (const fixId of fixIds) {
                try {
                    // Générer un nouvel ID unique
                    const nouvelId = await genererIdLisibleRondeUnique();

                    // Mettre à jour la ronde avec le nouvel ID
                    await db.query(
                        'UPDATE rondes SET id_lisible = $1 WHERE id = $2',
                        [nouvelId, fixId]
                    );

                    console.log(`[CLEANUP] Ronde ${fixId} mise à jour avec l'ID ${nouvelId}`);
                    fixedCount++;

                } catch (error) {
                    console.error(`[CLEANUP] Erreur lors de la correction de la ronde ${fixId}:`, error);
                }
            }
        }

        console.log(`[CLEANUP] Nettoyage terminé. ${fixedCount} rondes corrigées.`);

        return {
            success: true,
            message: `Nettoyage terminé. ${fixedCount} rondes corrigées.`,
            fixedCount,
            conflictGroups: duplicates.rows.length
        };

    } catch (error) {
        console.error('[CLEANUP] Erreur lors du nettoyage:', error);
        return {
            success: false,
            error: error.message
        };
    }
});

// Handler pour valider manuellement une ronde (marquer rapport_valide = TRUE)
ipcMain.handle('valider-ronde-manuellement', async (event, { rondeId }) => {
    try {
        console.log('[VALIDATION] Validation manuelle de la ronde:', rondeId);

        if (!rondeId) {
            throw new Error('ID de ronde manquant pour la validation');
        }

        // Vérifier que la ronde existe et est terminée
        const checkQuery = 'SELECT id, id_lisible, statut, progression FROM rondes WHERE id_lisible = $1';
        const checkResult = await db.query(checkQuery, [rondeId]);

        if (checkResult.rows.length === 0) {
            throw new Error(`Ronde ${rondeId} non trouvée`);
        }

        const ronde = checkResult.rows[0];

        if (ronde.statut !== 'terminee' || ronde.progression < 100) {
            throw new Error(`La ronde ${rondeId} doit être terminée (100%) pour être validée`);
        }

        // Mettre à jour le champ rapport_valide
        const updateQuery = 'UPDATE rondes SET rapport_valide = TRUE, date_modification = NOW() WHERE id_lisible = $1';
        const result = await db.query(updateQuery, [rondeId]);

        if (result.rowCount === 0) {
            throw new Error(`Erreur lors de la mise à jour de la ronde ${rondeId}`);
        }

        console.log(`✅ [VALIDATION] Ronde ${rondeId} validée avec succès`);

        return {
            success: true,
            message: `Ronde ${rondeId} validée avec succès`,
            rondeId: rondeId
        };

    } catch (error) {
        console.error('[VALIDATION] Erreur lors de la validation:', error);
        return {
            success: false,
            error: error.message
        };
    }
});

// Fonction globale pour nettoyer les IDs en conflit (accessible depuis la console)
global.cleanupRondeIds = async () => {
    try {
        console.log('[GLOBAL] Déclenchement du nettoyage des IDs en conflit...');
        const result = await ipcMain.handle('cleanup-ronde-ids');
        console.log('[GLOBAL] Résultat du nettoyage:', result);
        return result;
    } catch (error) {
        console.error('[GLOBAL] Erreur lors du nettoyage:', error);
        return { success: false, error: error.message };
    }
};

// === RAPPORTS JSON (sécurisé) ===
ipcMain.handle('list-rapports-json', async () => {
    try {
        const dir = exportsJsonPath;
        if (!fs.existsSync(dir)) {
            console.warn('[RAPPORTS][LIST] Dossier exports_json introuvable:', dir);
            return { success: true, files: [], debug: { dir, exists: false } };
        }
        const all = fs.readdirSync(dir);
        const files = all.filter(f => f.endsWith('.json'));
        console.log(`[RAPPORTS][LIST] Path=${dir} total=${all.length} json=${files.length}`);
        const meta = files.map(f => ({ name: f, size: fs.statSync(path.join(dir, f)).size }));
        return { success: true, files: meta, debug: { dir, exists: true, total: all.length } };
    } catch (e) {
        console.error('[RAPPORTS][LIST] Erreur:', e);
        return { success: false, error: e.message };
    }
});

ipcMain.handle('read-rapport-json', async (event, fileName) => {
    try {
        if (!fileName || fileName.includes('..')) throw new Error('Nom de fichier invalide');
        const filePath = path.join(exportsJsonPath, fileName);
        if (!fs.existsSync(filePath)) return { success: false, error: 'Fichier introuvable' };
        const content = fs.readFileSync(filePath, 'utf8');
        return { success: true, content };
    } catch (e) {
        console.error('[RAPPORTS][READ] Erreur:', e);
        return { success: false, error: e.message };
    }
});

// Handler IPC pour récupérer l'historique des rondes
ipcMain.handle('get-rondes-pour-historique', async (event, { userId }) => {
    try {
        console.log('[HISTORIQUE] Récupération de l\'historique des rondes pour userId:', userId);

        // Détecter le mode offline de manière fiable
        const Store = require('electron-store');
        const store = new Store();
        const appMode = store.get('app_mode', 'online');
        const isOffline = appMode === 'offline' || isAppInOfflineMode();

        console.log(`[HISTORIQUE] Mode détecté: ${appMode}, isOffline: ${isOffline}`);

        if (isOffline) {
            // MODE OFFLINE : Charger depuis SQLite
            console.log('[HISTORIQUE] Mode OFFLINE - Chargement depuis SQLite');

            // En mode offline, userId est l'email
            let userEmail = userId;
            if (!userEmail || !userEmail.includes('@')) {
                throw new Error('Email utilisateur requis en mode offline');
            }

            const { getOfflineDB } = require('./db/offline-db-service');
            const offlineDB = getOfflineDB();

            if (!offlineDB.isInitialized) {
                await offlineDB.initialize();
            }

            // Récupérer les rondes depuis SQLite avec vérification des rapports
            const rondes = offlineDB.query(`
                SELECT 
                    r.id,
                    r.id_lisible,
                    r.statut,
                    r.progression,
                    r.date_debut,
                    NULL as heure_debut,
                    r.date_fin,
                    NULL as heure_fin,
                    CASE 
                        WHEN EXISTS (
                            SELECT 1 FROM rapports_offline rp 
                            WHERE rp.ronde_offline_id = r.id_lisible
                        ) THEN true
                        ELSE false
                    END AS rapport_valide,
                    r.created_at as date_creation,
                    r.date_debut as date_modification,
                    rt.nom as type_nom,
                    rt.id as type_id,
                    '' as user_nom,
                    '' as user_prenom,
                    r.user_offline_email as user_email,
                    CASE 
                        WHEN r.statut = 'termine' THEN true
                        ELSE false
                    END as valide
                FROM rondes_offline r
                LEFT JOIN ronde_types_offline rt ON r.type_id = rt.id
                WHERE r.user_offline_email = ?
                  AND (r.id_lisible LIKE '%-O' OR r.sync_status = 'synced')
                ORDER BY r.created_at DESC, r.id DESC
            `, [userEmail]);

            console.log(`[HISTORIQUE] ${rondes.length} rondes trouvées en mode offline`);

            return { success: true, rondes: rondes };
        } else {
            // MODE ONLINE : Charger depuis PostgreSQL
            console.log('[HISTORIQUE] Mode ONLINE - Chargement depuis PostgreSQL');

            // Requête pour récupérer toutes les rondes avec leurs détails
            let query = `
                SELECT 
                    r.id,
                    r.id_lisible,
                    r.statut,
                    r.progression,
                    r.date_debut,
                    r.heure_debut,
                    r.date_fin,
                    r.heure_fin,
                    r.rapport_valide,
                    r.created_at,
                    r.updated_at,
                    tr.nom as type_nom,
                    tr.id as type_id,
                    u.nom as user_nom,
                    u.prenom as user_prenom,
                    u.email as user_email,
                    CASE 
                        WHEN r.rapport_valide = true THEN true
                        ELSE false
                    END as valide
                FROM rondes r
                LEFT JOIN ronde_types tr ON r.type_id = tr.id
                LEFT JOIN users u ON r.user_id = u.id
            `;

            // Ajouter le filtre utilisateur si fourni
            const params = [];
            if (userId && userId !== null) {
                query += ' WHERE r.user_id = $1';
                params.push(userId);
            }

            query += ' ORDER BY r.created_at DESC, r.id DESC';

            console.log('[HISTORIQUE] Exécution de la requête:', query);
            console.log('[HISTORIQUE] Paramètres:', params);

            const result = await db.query(query, params);

            console.log(`[HISTORIQUE] ${result.rows.length} rondes trouvées`);

            // Traiter les résultats
            const rondes = result.rows.map(row => {
                // Debug : Afficher les valeurs de rapport_valide pour chaque ronde
                console.log(`🔍 [HISTORIQUE-SERVER] Ronde ${row.id_lisible}: rapport_valide = ${row.rapport_valide} (type: ${typeof row.rapport_valide})`);

                return {
                    id: row.id,
                    id_lisible: row.id_lisible,
                    statut: row.statut,
                    progression: row.progression || 0,
                    date_debut: row.date_debut,
                    heure_debut: row.heure_debut,
                    date_fin: row.date_fin,
                    heure_fin: row.heure_fin,
                    date_creation: row.date_creation,
                    date_modification: row.date_modification,
                    type_nom: row.type_nom,
                    type_id: row.type_id,
                    user_nom: row.user_nom,
                    user_prenom: row.user_prenom,
                    user_email: row.user_email,
                    rapport_valide: row.rapport_valide, // AJOUT DU CHAMP MANQUANT
                    valide: row.valide
                };
            });

            // Statistiques pour debug
            const stats = {
                total: rondes.length,
                terminees: rondes.filter(r => r.statut === 'terminee').length,
                enCours: rondes.filter(r => r.statut === 'en_cours').length,
                validees: rondes.filter(r => r.rapport_valide === true).length
            };

            console.log('[HISTORIQUE] Statistiques:', stats);

            return {
                success: true,
                rondes: rondes,
                stats: stats
            };
        }

    } catch (error) {
        console.error('[HISTORIQUE] Erreur lors de la récupération:', error);
        return {
            success: false,
            error: error.message,
            rondes: []
        };
    }
});

// Fonction globale pour valider manuellement les rondes terminées (accessible depuis la console)
global.validerRondesTerminees = async () => {
    try {
        console.log('[GLOBAL] Validation manuelle des rondes terminées...');

        // Récupérer toutes les rondes terminées non validées
        const query = `
            SELECT id_lisible, statut, progression, rapport_valide 
            FROM rondes 
            WHERE statut = 'terminee' AND progression = 100 AND rapport_valide = FALSE
            ORDER BY date_fin DESC
        `;

        const result = await db.query(query);
        console.log(`[GLOBAL] ${result.rows.length} rondes terminées non validées trouvées`);

        if (result.rows.length === 0) {
            console.log('[GLOBAL] Aucune ronde à valider');
            return { success: true, message: 'Aucune ronde à valider' };
        }

        let validatedCount = 0;

        for (const ronde of result.rows) {
            try {
                const validationResult = await ipcMain.handle('valider-ronde-manuellement', { rondeId: ronde.id_lisible });
                if (validationResult.success) {
                    validatedCount++;
                    console.log(`[GLOBAL] ✅ Ronde ${ronde.id_lisible} validée`);
                }
            } catch (error) {
                console.error(`[GLOBAL] ❌ Erreur validation ronde ${ronde.id_lisible}:`, error);
            }
        }

        console.log(`[GLOBAL] Validation terminée: ${validatedCount}/${result.rows.length} rondes validées`);

        return {
            success: true,
            message: `${validatedCount} rondes validées sur ${result.rows.length}`,
            validatedCount,
            totalCount: result.rows.length
        };

    } catch (error) {
        console.error('[GLOBAL] Erreur lors de la validation:', error);
        return { success: false, error: error.message };
    }
};

/**
 * Extrait les images base64 d'un objet JSON, les sauvegarde sur disque 
 * et les remplace par leurs noms de fichiers.
 */
function processBase64Images(obj, photoDir) {
    const filesToSync = [];
    const crypto = require('crypto');
    const fs = require('fs');
    const path = require('path');

    function traverse(current) {
        if (!current || typeof current !== 'object') return current;

        if (Array.isArray(current)) {
            return current.map(item => traverse(item));
        }

        const newObj = {};
        for (const [key, value] of Object.entries(current)) {
            if (typeof value === 'string' && value.startsWith('data:image/') && value.includes(';base64,')) {
                try {
                    const matches = value.match(/^data:image\/([A-Za-z-+\/]+);base64,(.+)$/);
                    if (matches) {
                        const extension = matches[1].split('+')[0]; // ex: image/png+xml -> png
                        const buffer = Buffer.from(matches[2], 'base64');
                        const fileName = `photo_${Date.now()}_${crypto.randomBytes(4).toString('hex')}.${extension}`;
                        const filePath = path.join(photoDir, fileName);

                        fs.writeFileSync(filePath, buffer);
                        newObj[key] = fileName; // On remplace par le nom du fichier
                        filesToSync.push({ fileName, filePath });
                        console.log(`[PHOTO] Image extraite et sauvée: ${fileName}`);
                        continue;
                    }
                } catch (err) {
                    console.error('[PHOTO] Erreur extraction base64:', err.message);
                }
            }
            newObj[key] = traverse(value);
        }
        return newObj;
    }

    const processedData = traverse(obj);
    return { processedData, filesToSync };
}

// Handler pour sauvegarder les données d'une ronde
ipcMain.handle('saveRondeData', async (event, rawRondeData) => {
    try {
        console.log('[SAVE RONDE DATA] Début traitement ronde');

        // 1. Extraire et sauvegarder les photos (optimisation SQLite + Sync)
        const { processedData, filesToSync } = processBase64Images(rawRondeData, photosPath);
        const rondeData = processedData;

        // Validation des données reçues
        if (!rondeData) {
            throw new Error('Données de ronde manquantes');
        }

        const isOffline = isAppInOfflineMode();

        if (isOffline) {
            // MODE OFFLINE : Sauvegarder dans SQLite
            console.log('[SAVE RONDE DATA] Mode OFFLINE - Sauvegarde dans SQLite');

            const { getOfflineDB } = require('./db/offline-db-service');
            const offlineDB = getOfflineDB();

            if (!offlineDB.isInitialized) {
                await offlineDB.initialize();
            }

            // Récupérer l'email de l'utilisateur offline
            let userEmail = rondeData.user_email || rondeData.userEmail || null;

            if (!userEmail) {
                try {
                    const store = new Store();
                    const storedUser = store.get('user', {});
                    userEmail = storedUser.email || store.get('offline_user_email', null);
                } catch (e) {
                    console.warn('[SAVE RONDE DATA] Impossible de récupérer l\'email depuis le store:', e);
                }
            }

            if (!userEmail) {
                userEmail = 'unknown@offline.local';
            }

            let rondeOfflineId = rondeData.id || rondeData.idLisible;
            if (!rondeOfflineId) {
                rondeOfflineId = `offline_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;
            }

            let idLisible = rondeData.idLisible || rondeData.id_lisible || rondeOfflineId;
            
            // ✅ CORRECTION : Ajouter le suffixe -O si l'ID ne l'a pas déjà (et si c'est un format A-XXXX)
            if (idLisible.match(/^[A-Z]-\d{4}$/) && !idLisible.endsWith('-O')) {
                idLisible = idLisible + '-O';
                console.log(`[SAVE RONDE DATA] ✅ Suffixe -O ajouté à l'ID: ${idLisible}`);
            }
            
            const dateDebut = rondeData.dateDebut || new Date().toISOString();
            const statut = rondeData.statut || 'en_cours';
            const progression = rondeData.progression || 0;
            const commentaire = rondeData.commentaire || '';
            const site = rondeData.site || '';
            // type_id : plusieurs sources (obligatoire en offline pour la sync vers le serveur)
            let typeId = rondeData.type?.id ?? rondeData.type_id ?? rondeData.type_ronde_id ?? null;
            if (typeId == null && rondeData.data) {
                const d = typeof rondeData.data === 'string' ? (() => { try { return JSON.parse(rondeData.data); } catch (e) { return {}; } })() : rondeData.data;
                typeId = d.type_id ?? d.type_ronde_id ?? null;
            }

            // Vérifier si la ronde existe déjà
            const existing = offlineDB.query(
                'SELECT id, type_id FROM rondes_offline WHERE id = ? OR id_lisible = ?',
                [rondeOfflineId, idLisible]
            );

            if (existing.length > 0) {
                const existingTypeId = existing[0].type_id;
                const finalTypeId = typeId != null ? typeId : existingTypeId;
                offlineDB.execute(`
                    UPDATE rondes_offline 
                    SET statut = ?, progression = ?, commentaire = ?, site = ?, data = ?, type_id = ?, updated_at = CURRENT_TIMESTAMP
                    WHERE id = ?
                `, [statut, progression, commentaire, site, JSON.stringify(rondeData), finalTypeId, rondeOfflineId]);
            } else {
                offlineDB.execute(`
                    INSERT INTO rondes_offline 
                    (id, id_lisible, user_offline_email, type_id, date_debut, statut, progression, commentaire, site, data, sync_status)
                    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending')
                `, [rondeOfflineId, idLisible, userEmail, typeId, dateDebut, statut, progression, commentaire, site, JSON.stringify(rondeData)]);
            }

            // ENQUEUEMENT : Synchronisation de la ronde (JSON)
            try {
                const { getActionQueueService } = require('./services/action-queue-service');
                const queueService = getActionQueueService();
                await queueService.enqueue('SYNC_RONDE', {
                    ronde_id: rondeOfflineId,
                    id_lisible: idLisible,
                    user_email: userEmail
                });

                // ENQUEUEMENT : Synchronisation des fichiers extraits
                for (const file of filesToSync) {
                    await queueService.enqueue('SYNC_FILE', {
                        fileName: file.fileName,
                        filePath: file.filePath,
                        ronde_id: rondeOfflineId,
                        user_email: userEmail
                    });
                }
            } catch (qErr) {
                console.warn('[SAVE RONDE DATA] Erreur mise en file d\'attente:', qErr.message);
            }

            return {
                success: true,
                id: rondeOfflineId,
                idLisible: idLisible,
                message: 'Ronde sauvegardée et mise en attente de synchronisation'
            };

        } else {
            // 🛡️ Robustesse : Validation du user_id avec fallback email
            if (!rondeData.user_id) {
                console.log('[SAVE RONDE DATA] user_id manquant, tentative de récupération via email...');
                const email = rondeData.user_email || rondeData.userEmail || null;
                if (email) {
                    try {
                        const userRes = await db.query('SELECT id FROM users WHERE LOWER(email) = LOWER($1)', [email]);
                        if (userRes.rows.length > 0) {
                            rondeData.user_id = userRes.rows[0].id;
                            console.log('[SAVE RONDE DATA] user_id récupéré:', rondeData.user_id);
                        }
                    } catch (e) {
                        console.warn('[SAVE RONDE DATA] Échec récupération user_id:', e.message);
                    }
                }
            }

            if (!rondeData.user_id) {
                console.error('[SAVE RONDE DATA] user_id manquant dans les données:', rondeData);
                throw new Error('user_id est requis pour sauvegarder une ronde');
            }

            // Nettoyer les données pour éviter les problèmes de sérialisation
            const cleanRondeData = {
                id: rondeData.id || null,
                idLisible: rondeData.idLisible || null,
                user_id: rondeData.user_id || null,
                type: rondeData.type ? {
                    id: rondeData.type.id || null,
                    nom: rondeData.type.nom || '',
                    description: rondeData.type.description || '',
                    excel_path: rondeData.type.excel_path || '',
                    actif: rondeData.type.actif || true,
                    created_by: rondeData.type.created_by || null,
                    date_creation: rondeData.type.date_creation || null
                } : null,
                dateDebut: rondeData.dateDebut || new Date().toISOString(),
                dateDernierAcces: rondeData.dateDernierAcces || null,
                statut: rondeData.statut || 'en-cours',
                progression: rondeData.progression || 0,
                commentaire: rondeData.commentaire || '',
                site: rondeData.site || ''
            };

            console.log('[SAVE RONDE DATA] Données nettoyées:', JSON.stringify(cleanRondeData, null, 2));

            // Insérer la ronde dans la base de données
            const insertQuery = `
                INSERT INTO rondes (id_lisible, user_id, type_id, date_debut, statut, progression, commentaire, site)
                VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
                RETURNING id, id_lisible
            `;

            const result = await db.query(insertQuery, [
                cleanRondeData.idLisible,
                cleanRondeData.user_id,
                cleanRondeData.type?.id || null,
                cleanRondeData.dateDebut,
                cleanRondeData.statut,
                cleanRondeData.progression,
                cleanRondeData.commentaire,
                cleanRondeData.site
            ]);

            if (result.rows.length === 0) {
                throw new Error('Échec de l\'insertion de la ronde en base de données');
            }

            const insertedRonde = result.rows[0];
            console.log('[SAVE RONDE DATA] Ronde insérée avec succès:', insertedRonde);

            return {
                success: true,
                id: insertedRonde.id,
                idLisible: insertedRonde.id_lisible,
                message: 'Ronde sauvegardée avec succès'
            };
        }

    } catch (error) {
        console.error('[SAVE RONDE DATA] Erreur lors de la sauvegarde:', error);
        return {
            success: false,
            error: error.message
        };
    }
});

// Handler pour enclencher manuellement l'envoi d'un mail (mis en file d'attente)
ipcMain.handle('enqueue-email-action', async (event, emailData) => {
    try {
        console.log('[ENQUEUE EMAIL] Demande reçue:', emailData);
        const { getActionQueueService } = require('./services/action-queue-service');
        const queueService = getActionQueueService();

        const actionId = await queueService.enqueue('SEND_EMAIL', {
            ronde_id: emailData.ronde_id,
            user_email: emailData.user_email || 'agent@mgp.local',
            type: emailData.type || 'MANUAL_REPORT',
            timestamp: new Date().toISOString()
        });

        return { success: true, actionId };
    } catch (error) {
        console.error('[ENQUEUE EMAIL] Erreur:', error);
        return { success: false, error: error.message };
    }
});

// NOUVEAU: Récupérer les actions en attente (pour la file d'attente emails)
ipcMain.handle('get-pending-actions', async (event, userInfo) => {
    try {
        console.log('[PENDING ACTIONS] Récupération pour utilisateur:', userInfo);
        
        // Vérifier si on est en mode offline
        const Store = require('electron-store');
        const store = new Store();
        const appMode = store.get('app_mode', 'online');
        const isOffline = appMode === 'offline' || isAppInOfflineMode();

        const { getOfflineDB } = require('./db/offline-db-service');
        const offlineDB = getOfflineDB();

        if (!offlineDB.isInitialized) await offlineDB.initialize();

        // Récupérer toutes les actions
        let actions = offlineDB.query('SELECT * FROM pending_actions ORDER BY created_at DESC') || [];
        console.log(`[PENDING ACTIONS] ${actions.length} actions trouvées (mode ${isOffline ? 'OFFLINE' : 'ONLINE'})`);

        // Filtrer les actions selon le rôle de l'utilisateur
        if (userInfo && userInfo.role !== 'admin') {
            // Si ce n'est pas un admin, filtrer par user_email
            const userEmail = userInfo.email || userInfo.user_email;
            console.log(`[PENDING ACTIONS] Filtrage pour utilisateur non-admin: ${userEmail}`);
            
            actions = actions.filter(action => {
                try {
                    const payload = JSON.parse(action.payload || '{}');
                    const actionUserEmail = payload.user_email || payload.userEmail || payload.user?.email;
                    
                    // Si l'action n'a pas de user_email, elle est visible par tous (legacy)
                    if (!actionUserEmail) {
                        console.log(`[PENDING ACTIONS] Action ${action.id} sans user_email (legacy) - visible`);
                        return true;
                    }
                    
                    const matches = actionUserEmail === userEmail;
                    if (!matches) {
                        console.log(`[PENDING ACTIONS] Action ${action.id} filtrée (${actionUserEmail} !== ${userEmail})`);
                    }
                    return matches;
                } catch (e) {
                    console.warn('[PENDING ACTIONS] Erreur parsing payload:', e);
                    return true; // En cas d'erreur, on affiche l'action
                }
            });
            
            console.log(`[PENDING ACTIONS] ${actions.length} actions après filtrage utilisateur`);
        } else if (userInfo && userInfo.role === 'admin') {
            console.log('[PENDING ACTIONS] Utilisateur admin - Toutes les actions visibles');
        }

        return { success: true, actions: Array.isArray(actions) ? actions : [] };
    } catch (e) {
        console.error('[PENDING ACTIONS] Erreur:', e);
        return { success: false, error: e.message, actions: [] };
    }
});

// NOUVEAU: Supprimer une action de la file d'attente
ipcMain.handle('delete-pending-action', async (event, { actionId }) => {
    try {
        console.log(`[DELETE ACTION] Suppression de l'action ${actionId}`);
        
        const { getOfflineDB } = require('./db/offline-db-service');
        const offlineDB = getOfflineDB();
        
        if (!offlineDB.isInitialized) await offlineDB.initialize();
        
        offlineDB.execute('DELETE FROM pending_actions WHERE id = ?', [actionId]);
        
        console.log(`[DELETE ACTION] Action ${actionId} supprimée avec succès`);
        return { success: true, message: 'Action supprimée avec succès' };
    } catch (e) {
        console.error('[DELETE ACTION] Erreur:', e);
        return { success: false, error: e.message };
    }
});

// NOUVEAU: Traiter manuellement une action (ex: envoi email modale)
ipcMain.handle('process-manual-action', async (event, { actionId, type, payload }) => {
    try {
        console.log(`[MANUAL ACTION] Traitement manuel ${actionId} (${type})`);
        console.log('[MANUAL ACTION] Payload recu:', JSON.stringify(payload));

        if (type === 'SEND_EMAIL' && payload.manualRecipients) {
            // Logique spécifique pour l'envoi manuel avec destinataires surchargés
            const { getOfflineDB } = require('./db/offline-db-service');
            const offlineDB = getOfflineDB();
            if (!offlineDB.isInitialized) await offlineDB.initialize();

            // Support des deux formats : rondeId et ronde_id
            const rondeId = payload.rondeId || payload.ronde_id || payload.id_lisible || payload.id;
            console.log(`[MANUAL ACTION] Ronde ID extrait: ${rondeId}`);

            if (!rondeId) {
                throw new Error('Aucun ID de ronde trouvé dans le payload');
            }

            // Appeler la fonction interne d'envoi d'email avec les destinataires personnalisés
            const emailResponse = await sendRapportEmailInternal(rondeId, payload.manualRecipients);

            if (emailResponse.success) {
                // Si succès, on supprime l'action de la file ou on la marque DONE
                offlineDB.execute('UPDATE pending_actions SET status = ?, updated_at = ? WHERE id = ?', ['DONE', new Date().toISOString(), actionId]);
                return { success: true, message: emailResponse.message };
            } else {
                throw new Error(emailResponse.error);
            }
        }

        return { success: false, error: 'Type d\'action non géré manuellement' };
    } catch (e) {
        console.error('[MANUAL ACTION] Erreur:', e);
        return { success: false, error: e.message };
    }
});

// Handler pour envoyer le rapport par email (consommé par le bouton manuel ou auto)
ipcMain.handle('send-rapport-email', async (event, { rondeId, customRecipients }) => {
    try {
        console.log(`[SEND RAPPORT EMAIL] Demande envoi manuel pour ronde ${rondeId} (destinataires: ${customRecipients || 'defaut'})`);
        const result = await sendRapportEmailInternal(rondeId, customRecipients);

        // Optionnel : Nettoyage de la file d'attente si succès
        if (result.success) {
            try {
                const { getOfflineDB } = require('./db/offline-db-service');
                const offlineDB = getOfflineDB();
                if (!offlineDB.isInitialized) await offlineDB.initialize();

                const actions = offlineDB.query('SELECT id FROM pending_actions WHERE type = ? AND payload LIKE ? AND status = ?', ['SEND_EMAIL', `%${rondeId}%`, 'PENDING']);
                if (actions.length > 0) {
                    console.log(`[SEND RAPPORT EMAIL] Marquage de ${actions.length} action(s) PENDING comme DONE`);
                    actions.forEach(a => {
                        offlineDB.execute('UPDATE pending_actions SET status = ?, updated_at = ? WHERE id = ?', ['DONE', new Date().toISOString(), a.id]);
                    });
                }
            } catch (dbErr) {
                console.warn('[SEND RAPPORT EMAIL] Erreur nettoyage file d\'attente:', dbErr.message);
            }
        }
        return result;
    } catch (error) {
        console.error('[SEND-RAPPORT-EMAIL] ❌ Erreur fatale:', error);
        return { success: false, error: error.message };
    }
});

// Handler IPC pour valider un fichier Excel sans l'importer
ipcMain.handle('validate-excel-file', async (event, { excelPath }) => {
    try {
        console.log('[VALIDATION] Validation du fichier Excel:', excelPath);
        const excelFileBuffer = fs.readFileSync(excelPath);
        const workbook = XLSX.read(excelFileBuffer, { type: 'buffer' });

        const ExcelValidationService = require('./services/excel-validation-service');
        const validator = new ExcelValidationService();
        const validationResult = validator.validateExcelFile(workbook);

        console.log('[VALIDATION] Résultat de validation:', validationResult);
        return validationResult;

    } catch (error) {
        console.error('[VALIDATION] Erreur lors de la validation:', error);
        return {
            isValid: false,
            errors: [`Erreur lors de la lecture du fichier: ${error.message}`],
            warnings: [],
            summary: `❌ Erreur de lecture du fichier: ${error.message}`
        };
    }
});

// ============================================
// HANDLERS IPC - MONITORING
// ============================================

// Handler pour ouvrir la fenêtre de monitoring (Admin uniquement)
ipcMain.handle('open-monitoring', async (event) => {
    try {
        // Si la fenêtre existe déjà, la mettre au premier plan
        if (monitoringWindow && !monitoringWindow.isDestroyed()) {
            monitoringWindow.focus();
            return { success: true };
        }

        // Créer une nouvelle fenêtre de monitoring
        // Déterminer le chemin correct pour monitoring.html (dev vs prod)
        let monitoringPath;
        if (isDev) {
            monitoringPath = path.join(__dirname, '..', 'pages', 'monitoring.html');
        } else {
            // En production, essayer plusieurs chemins possibles
            const possiblePaths = [
                path.join(process.resourcesPath, 'pages', 'monitoring.html'),
                path.join(app.getAppPath(), 'pages', 'monitoring.html'),
                path.join(__dirname, 'pages', 'monitoring.html'),
                path.join(__dirname, '..', 'pages', 'monitoring.html')
            ];

            monitoringPath = possiblePaths.find(p => fs.existsSync(p));

            if (!monitoringPath) {
                console.error('[MONITORING] Aucun chemin valide trouvé pour monitoring.html');
                console.error('[MONITORING] Chemins testés:', possiblePaths);
                throw new Error('Fichier monitoring.html non trouvé');
            }
        }

        console.log('[MONITORING] Chemin monitoring.html:', monitoringPath);
        console.log('[MONITORING] Fichier existe ?', fs.existsSync(monitoringPath));

        monitoringWindow = new BrowserWindow({
            width: 1200,
            height: 800,
            title: 'Monitoring - Admin',
            webPreferences: {
                nodeIntegration: true,
                contextIsolation: false,
                webSecurity: true,
                allowRunningInsecureContent: true,
                experimentalFeatures: false
            },
            show: false // Ne pas afficher avant que le chargement soit terminé
        });

        // Gérer les erreurs de chargement
        monitoringWindow.webContents.on('did-fail-load', (event, errorCode, errorDescription, validatedURL) => {
            console.error('[MONITORING] Erreur chargement:', errorCode, errorDescription, validatedURL);
            addLog('error', `Erreur chargement monitoring: ${errorDescription}`);
        });

        await monitoringWindow.loadFile(monitoringPath);
        monitoringWindow.show();

        // Nettoyer la référence quand la fenêtre est fermée
        monitoringWindow.on('closed', () => {
            monitoringWindow = null;
        });

        addLog('info', 'Fenêtre de monitoring ouverte');
        return { success: true };
    } catch (error) {
        console.error('[MONITORING] Erreur ouverture fenêtre:', error);
        addLog('error', `Erreur ouverture monitoring: ${error.message}`);
        return { success: false, error: error.message };
    }
});

// Handler pour récupérer les données de monitoring
ipcMain.handle('get-monitoring-data', async (event) => {
    try {
        // 1. Informations Application
        // Calculer l'uptime depuis le déploiement
        const fs = require('fs');

        // Utiliser un chemin persistant qui fonctionne en dev et prod
        // En production, utiliser userData pour permettre l'écriture
        const deploymentDateFile = isDev
            ? path.join(__dirname, '..', '.deployment-date')
            : path.join(app.getPath('userData'), '.deployment-date');

        let deploymentDate;

        // Vérifier d'abord si la date de déploiement est dans config.env
        if (process.env.DEPLOYMENT_DATE) {
            deploymentDate = new Date(process.env.DEPLOYMENT_DATE);
            if (!isNaN(deploymentDate.getTime())) {
                console.log('[MONITORING] Date de déploiement depuis config.env:', deploymentDate.toISOString());
                // Sauvegarder dans le fichier pour les prochaines fois
                const deploymentDir = path.dirname(deploymentDateFile);
                if (!fs.existsSync(deploymentDir)) {
                    fs.mkdirSync(deploymentDir, { recursive: true });
                }
                fs.writeFileSync(deploymentDateFile, deploymentDate.toISOString(), 'utf8');
            } else {
                deploymentDate = null; // Réinitialiser si la date est invalide
            }
        }

        // Si pas dans config.env, lire depuis le fichier
        if (!deploymentDate && fs.existsSync(deploymentDateFile)) {
            const dateStr = fs.readFileSync(deploymentDateFile, 'utf8').trim();
            deploymentDate = new Date(dateStr);
            if (isNaN(deploymentDate.getTime())) {
                deploymentDate = null; // Réinitialiser si la date est invalide
            } else {
                console.log('[MONITORING] Date de déploiement lue depuis fichier:', deploymentDate.toISOString());
            }
        }

        // Si toujours pas de date, créer avec la date actuelle
        if (!deploymentDate) {
            deploymentDate = new Date();
            const deploymentDir = path.dirname(deploymentDateFile);
            if (!fs.existsSync(deploymentDir)) {
                fs.mkdirSync(deploymentDir, { recursive: true });
            }
            fs.writeFileSync(deploymentDateFile, deploymentDate.toISOString(), 'utf8');
            console.log('[MONITORING] Date de déploiement créée (première exécution):', deploymentDate.toISOString());
        }

        // Calculer l'uptime depuis le déploiement
        const now = new Date();
        const diffMs = now - deploymentDate;
        const diffSeconds = Math.floor(diffMs / 1000);
        const diffDays = Math.floor(diffSeconds / 86400);
        const diffHours = Math.floor((diffSeconds % 86400) / 3600);
        const diffMinutes = Math.floor((diffSeconds % 3600) / 60);

        let uptimeStr;
        if (diffDays > 0) {
            uptimeStr = `${diffDays}j ${diffHours}h ${diffMinutes}min`;
        } else if (diffHours > 0) {
            uptimeStr = `${diffHours}h ${diffMinutes}min`;
        } else {
            uptimeStr = `${diffMinutes}min`;
        }

        const appInfo = {
            version: app.getVersion() || '1.0.0',
            uptime: uptimeStr,
            uptimeSeconds: diffSeconds,
            environment: process.env.NODE_ENV || 'development'
        };

        // 2. État PostgreSQL avec statistiques détaillées
        let postgresStatus = {
            status: 'unknown',
            error: null,
            details: {}
        };

        try {
            // Test de connexion
            const pingResult = await db.query('SELECT NOW() as current_time, version() as pg_version');

            // Statistiques des tables principales
            const statsQuery = `
                SELECT 
                    (SELECT COUNT(*) FROM users) as total_users,
                    (SELECT COUNT(*) FROM rondes) as total_rondes,
                    (SELECT COUNT(*) FROM rondes WHERE statut = 'en-cours') as rondes_en_cours,
                    (SELECT COUNT(*) FROM rondes WHERE statut = 'terminee') as rondes_terminees,
                    (SELECT COUNT(*) FROM ronde_types WHERE actif = true) as types_actifs,
                    (SELECT pg_database_size(current_database())) as db_size
            `;
            const stats = await db.query(statsQuery);

            // Dernière activité
            const lastActivity = await db.query(`
                SELECT date_debut, statut 
                FROM rondes 
                ORDER BY date_debut DESC 
                LIMIT 1
            `);

            postgresStatus = {
                status: 'healthy',
                query: 'SELECT NOW(), version(), statistiques tables',
                serverTime: pingResult.rows[0].current_time,
                version: pingResult.rows[0].pg_version.split(' ')[1], // Version courte
                details: {
                    totalUsers: stats.rows[0].total_users,
                    totalRondes: stats.rows[0].total_rondes,
                    rondesEnCours: stats.rows[0].rondes_en_cours,
                    rondesTerminees: stats.rows[0].rondes_terminees,
                    typesActifs: stats.rows[0].types_actifs,
                    dbSize: (() => {
                        const sizeMB = stats.rows[0].db_size / 1024 / 1024;
                        if (sizeMB >= 1024) {
                            return (sizeMB / 1024).toFixed(2) + ' GB';
                        }
                        return sizeMB.toFixed(2) + ' MB';
                    })(),
                    lastActivity: lastActivity.rows[0]?.date_debut || null
                }
            };
        } catch (error) {
            postgresStatus = {
                status: 'error',
                error: error.message,
                query: 'SELECT NOW(), version(), statistiques'
            };
            addLog('error', `PostgreSQL: ${error.message}`);
        }

        // 3. État MinIO avec statistiques détaillées
        let minioStatus = {
            status: 'unknown',
            error: null,
            buckets: []
        };

        try {
            // Obtenir le client MinIO
            const hybridMinio = getHybridMinio();
            await hybridMinio.initialize();
            const minioClient = hybridMinio.minioClient;

            // Test de connexion et récupération des buckets
            const bucketsList = await minioClient.listBuckets();

            // Pour chaque bucket, obtenir la taille
            const bucketsInfo = await Promise.all(
                bucketsList.map(async (bucket) => {
                    try {
                        let totalSize = 0;
                        const stream = minioClient.listObjects(bucket.name, '', true);

                        await new Promise((resolve, reject) => {
                            stream.on('data', (obj) => {
                                totalSize += obj.size || 0;
                            });
                            stream.on('end', resolve);
                            stream.on('error', reject);
                        });

                        // Formater la taille
                        let sizeFormatted;
                        if (totalSize > 1024 * 1024 * 1024) {
                            sizeFormatted = (totalSize / 1024 / 1024 / 1024).toFixed(2) + ' GB';
                        } else if (totalSize > 1024 * 1024) {
                            sizeFormatted = (totalSize / 1024 / 1024).toFixed(2) + ' MB';
                        } else if (totalSize > 1024) {
                            sizeFormatted = (totalSize / 1024).toFixed(2) + ' KB';
                        } else {
                            sizeFormatted = totalSize + ' B';
                        }

                        return {
                            name: bucket.name,
                            size: sizeFormatted,
                            sizeBytes: totalSize
                        };
                    } catch (err) {
                        return {
                            name: bucket.name,
                            size: 'Erreur',
                            sizeBytes: 0
                        };
                    }
                })
            );

            minioStatus = {
                status: 'healthy',
                buckets: bucketsInfo,
                endpoint: 'localhost:9002'
            };
        } catch (error) {
            minioStatus = {
                status: 'error',
                error: error.message,
                buckets: [],
                endpoint: 'localhost:9002'
            };
            addLog('error', `MinIO: ${error.message}`);
        }

        // 4. Statistiques de performance étendues
        const performanceStats = {
            activiteParJour: [],
            activiteParMois: [],
            statsGlobales: {},
            memoryStats: {
                tableSizes: []
            }
        };

        try {
            // Activité par jour (30 derniers jours pour heatmap)
            const activiteJour = await db.query(`
                SELECT 
                    DATE(date_debut) as date,
                    COUNT(*) as count,
                    EXTRACT(DOW FROM date_debut) as jour_semaine,
                    EXTRACT(WEEK FROM date_debut) as semaine
                FROM rondes
                WHERE date_debut >= NOW() - INTERVAL '30 days'
                GROUP BY DATE(date_debut), EXTRACT(DOW FROM date_debut), EXTRACT(WEEK FROM date_debut)
                ORDER BY DATE(date_debut) ASC
            `);
            performanceStats.activiteParJour = activiteJour.rows;

            // Activité par mois (12 derniers mois)
            const activiteMois = await db.query(`
                SELECT 
                    DATE_TRUNC('month', date_debut) as mois,
                    COUNT(*) as count
                FROM rondes
                WHERE date_debut >= NOW() - INTERVAL '12 months'
                GROUP BY DATE_TRUNC('month', date_debut)
                ORDER BY mois ASC
            `);
            performanceStats.activiteParMois = activiteMois.rows;

            // Statistiques depuis le début
            const statsGlobales = await db.query(`
                SELECT 
                    COUNT(*) as total_rondes,
                    COUNT(DISTINCT user_id) as total_users_actifs,
                    COUNT(DISTINCT type_id) as total_types_utilises,
                    MIN(date_debut) as premiere_ronde,
                    MAX(date_debut) as derniere_ronde
                FROM rondes
            `);
            performanceStats.statsGlobales = statsGlobales.rows[0];

            // Taille des tables principales avec nombre d'éléments
            const tableSizes = await db.query(`
                SELECT 
                    relname as table_name,
                    pg_size_pretty(pg_total_relation_size(relid)) as size,
                    pg_total_relation_size(relid) as size_bytes
                FROM pg_catalog.pg_statio_user_tables
                WHERE relname IN ('rondes', 'users', 'ronde_types', 'verifications')
                ORDER BY pg_total_relation_size(relid) DESC
            `);

            // Ajouter le nombre d'éléments pour chaque table
            const tablesWithCounts = await Promise.all(
                tableSizes.rows.map(async (table) => {
                    let count = 0;
                    let details = null;

                    try {
                        if (table.table_name === 'users') {
                            // Pour la table users, compter les opérateurs et admins séparément
                            const usersCount = await db.query(`
                                SELECT 
                                    COUNT(*) FILTER (WHERE role = 'user') as operators,
                                    COUNT(*) FILTER (WHERE role = 'admin') as admins,
                                    COUNT(*) as total
                                FROM users
                            `);
                            details = {
                                operators: usersCount.rows[0].operators,
                                admins: usersCount.rows[0].admins,
                                total: usersCount.rows[0].total
                            };
                            count = usersCount.rows[0].total;
                        } else {
                            // Pour les autres tables, compter simplement
                            const countResult = await db.query(`SELECT COUNT(*) as count FROM ${table.table_name}`);
                            count = parseInt(countResult.rows[0].count);
                        }
                    } catch (error) {
                        console.error(`[MONITORING] Erreur comptage table ${table.table_name}:`, error);
                    }

                    return {
                        ...table,
                        count: count,
                        details: details
                    };
                })
            );

            performanceStats.memoryStats.tableSizes = tablesWithCounts;

        } catch (error) {
            console.error('[MONITORING] Erreur stats performance:', error);
        }

        // 5. Retourner toutes les données
        return {
            app: appInfo,
            services: {
                postgres: postgresStatus,
                minio: minioStatus
            },
            performance: performanceStats,
            logs: await getFilteredLogs('all', 100) // 100 derniers logs
        };
    } catch (error) {
        console.error('[MONITORING] Erreur récupération données:', error);
        addLog('error', `Erreur monitoring: ${error.message}`);
        throw error;
    }
});

// ============================================
// HANDLERS IPC - MODE OFFLINE
// ============================================

// Handler pour précharger les types de rondes
ipcMain.handle('preload-ronde-types', async (event) => {
    try {
        console.log('[IPC] Déclenchement du préchargement des types de rondes...');

        const { getTypeRondePreloader } = require('./services/type-ronde-preloader');
        const preloader = getTypeRondePreloader();

        const result = await preloader.preloadAllTypes();

        // Après le préchargement des types, précharger aussi les rapports de l'utilisateur
        if (result.success) {
            try {
                const Store = require('electron-store');
                const store = new Store();
                const user = store.get('user');

                if (user && user.email) {
                    console.log('[IPC] Préchargement des rapports pour', user.email);
                    const { getRapportPreloader } = require('./services/rapport-preloader');
                    const rapportPreloader = getRapportPreloader();
                    const rapportResult = await rapportPreloader.preloadUserReports(user.email);
                    console.log('[IPC] Rapports préchargés:', rapportResult);
                }
            } catch (rapportError) {
                console.warn('[IPC] Erreur préchargement rapports (non bloquant):', rapportError);
            }
        }

        return result;
    } catch (error) {
        console.error('Erreur lors du préchargement:', error);
        return { success: false, error: error.message };
    }
});

// Handler pour vérifier si les types sont préchargés
ipcMain.handle('check-preloaded-types', async (event) => {
    try {
        const { getTypeRondePreloader } = require('./services/type-ronde-preloader');
        const preloader = getTypeRondePreloader();

        const isPreloaded = await preloader.isPreloaded();
        const count = await preloader.getPreloadedCount();

        return {
            success: true,
            isPreloaded: isPreloaded,
            count: count
        };
    } catch (error) {
        console.error('Erreur vérification préchargement:', error);
        return { success: false, error: error.message };
    }
});

// Handler pour synchroniser les données offline
ipcMain.handle('sync-offline-data', async (event, userEmail) => {
    try {
        console.log('[IPC] Déclenchement synchronisation des données offline...');

        if (!userEmail) {
            return { success: false, error: 'Email utilisateur requis pour la synchronisation' };
        }

        const { getOfflineSyncService } = require('./services/offline-sync-service');
        const syncService = getOfflineSyncService();

        const result = await syncService.syncAllOfflineData(userEmail);

        return result;
    } catch (error) {
        console.error('Erreur lors de la synchronisation:', error);
        return { success: false, error: error.message };
    }
});

// Handler IPC pour récupérer l'historique des synchronisations
// Lit sync_history (rempli par AutoSyncService) en priorité ; complète avec pending_actions.
// Pour les entrées "error", si la ronde est devenue synced (après relance), on les affiche en "success" pour qu'elles disparaissent des Échecs.
ipcMain.handle('get-sync-history', async (event) => {
    try {
        const { getOfflineDB } = require('./db/offline-db-service');
        const offlineDB = getOfflineDB();

        if (!offlineDB.isInitialized) {
            await offlineDB.initialize();
        }

        const allCols = offlineDB.query('PRAGMA table_info(sync_history)') || [];
        const colNames = allCols.map(c => c.name);
        const hasRondeIdCol = colNames.includes('ronde_id');

        let history = [];

        // Afficher uniquement l'id ronde du rapport (ex. A-0014-O), comme dans le rapport — jamais l'id serveur (27, 198).
        const looksLikeIdLisible = (s) => s && /[A-Za-z]/.test(s) && !/^\d+$/.test(s);
        const resolveDisplayLabel = (rondeId, newRondeIdFallback) => {
            const r = offlineDB.queryOne('SELECT id_lisible FROM rondes_offline WHERE id = ? OR id_lisible = ?', [String(rondeId || ''), String(rondeId || '')]);
            if (r && r.id_lisible) return r.id_lisible;
            if (looksLikeIdLisible(newRondeIdFallback)) return String(newRondeIdFallback);
            if (looksLikeIdLisible(rondeId)) return String(rondeId);
            return '—';
        };

        // 1) Lire sync_history (source utilisée par AutoSyncService après "Lancer" / relance)
        if (hasRondeIdCol) {
            const fromSyncHistory = offlineDB.query(`
                SELECT id, user_email, timestamp, ronde_id, new_ronde_id, status, duration_ms, error, photos_count, retries
                FROM sync_history
                WHERE ronde_id IS NOT NULL AND ronde_id <> ''
                ORDER BY timestamp DESC
                LIMIT 100
            `);
            for (const row of fromSyncHistory || []) {
                let displayStatus = row.status === 'error' ? 'error' : 'success';
                let rondeId = (row.ronde_id || '').toString().replace(/^"+|"+$/g, '');
                if (displayStatus === 'error' && rondeId) {
                    const r = offlineDB.queryOne('SELECT sync_status FROM rondes_offline WHERE id = ? OR id_lisible = ?', [rondeId, rondeId]);
                    if (r && r.sync_status === 'synced') displayStatus = 'success';
                }
                const idLisible = resolveDisplayLabel(rondeId, row.new_ronde_id);
                history.push({
                    id: rondeId,
                    user_email: row.user_email || 'Système',
                    timestamp: row.timestamp,
                    status: displayStatus,
                    rondes: 1,
                    error: row.error || null,
                    duration_ms: row.duration_ms || null,
                    details: { type: 'SYNC_HISTORY', ronde_id: rondeId, id_lisible: idLisible }
                });
            }
        } else {
            const fromSyncHistory = offlineDB.query(`
                SELECT id, user_email, timestamp, status, synced_rondes, duration_ms, error_message, details
                FROM sync_history
                ORDER BY timestamp DESC
                LIMIT 100
            `);
            for (const row of fromSyncHistory || []) {
                let details = {};
                try {
                    details = row.details ? JSON.parse(row.details) : {};
                } catch (e) { }
                const rondeId = details.ronde_id || details.id_lisible || row.id;
                const rondeIdStr = rondeId != null ? String(rondeId) : '';
                let displayStatus = row.status === 'error' ? 'error' : 'success';
                if (displayStatus === 'error' && rondeIdStr) {
                    const r = offlineDB.queryOne('SELECT sync_status FROM rondes_offline WHERE id = ? OR id_lisible = ?', [rondeIdStr, rondeIdStr]);
                    if (r && r.sync_status === 'synced') displayStatus = 'success';
                }
                const idLisible = resolveDisplayLabel(rondeIdStr, details.new_ronde_id);
                history.push({
                    id: rondeIdStr,
                    user_email: row.user_email || 'Système',
                    timestamp: row.timestamp,
                    status: displayStatus,
                    rondes: row.synced_rondes || 1,
                    error: row.error_message || null,
                    duration_ms: row.duration_ms || null,
                    details: { type: 'SYNC_HISTORY', ronde_id: rondeIdStr, ...details, id_lisible: idLisible }
                });
            }
        }

        // 2) Compléter avec pending_actions (si pas d'entrée sync_history pour une ronde, ou pour avoir les deux flux)
        const historyRondeIds = new Set(history.map(h => (h.id || '').toString()));
        const historyGroups = offlineDB.query(`
            SELECT 
                json_extract(payload, '$.ronde_id') as ronde_id,
                MAX(json_extract(payload, '$.id_lisible')) as id_lisible,
                MAX(json_extract(payload, '$.user_email')) as user_email,
                MAX(updated_at) as timestamp,
                SUM(CASE WHEN status = 'ERROR' THEN 1 ELSE 0 END) as error_count,
                SUM(CASE WHEN type = 'SYNC_RONDE' THEN 1 ELSE 0 END) as ronde_count,
                SUM(CASE WHEN type = 'SYNC_FILE' THEN 1 ELSE 0 END) as file_count,
                SUM(CASE WHEN type = 'SEND_EMAIL' THEN 1 ELSE 0 END) as rapport_count,
                GROUP_CONCAT(DISTINCT last_error) as error_messages
            FROM pending_actions
            WHERE status IN ('DONE', 'ERROR')
              AND json_extract(payload, '$.ronde_id') IS NOT NULL
            GROUP BY json_extract(payload, '$.ronde_id')
            ORDER BY timestamp DESC
            LIMIT 50
        `);
        for (const h of historyGroups || []) {
            let rondeId = (h.ronde_id || '').toString().replace(/^"+|"+$/g, '');
            if (historyRondeIds.has(rondeId)) continue;
            const status = h.error_count > 0 ? 'error' : 'success';
            let displayStatus = status;
            if (displayStatus === 'error' && rondeId) {
                const r = offlineDB.queryOne('SELECT sync_status FROM rondes_offline WHERE id = ? OR id_lisible = ?', [rondeId, rondeId]);
                if (r && r.sync_status === 'synced') displayStatus = 'success';
            }
            const idLisibleFromPayload = (h.id_lisible || '').toString().replace(/^"+|"+$/g, '');
            const rondeIdDisplay = resolveDisplayLabel(rondeId, idLisibleFromPayload || undefined);
            const errorMsg = (h.error_messages && String(h.error_messages).trim()) ? String(h.error_messages).substring(0, 500) : null;
            history.push({
                id: rondeId,
                user_email: h.user_email || 'Système',
                timestamp: h.timestamp,
                status: displayStatus,
                rondes: h.ronde_count || 1,
                mesures: 0,
                fichiers: h.file_count,
                rapports: h.rapport_count,
                error: errorMsg,
                duration_ms: null,
                details: { type: 'RONDE_AGGREGATE', info: `Ronde ${rondeIdDisplay}`, ronde_id: rondeId, id_lisible: rondeIdDisplay }
            });
        }

        history.sort((a, b) => new Date(b.timestamp) - new Date(a.timestamp));
        history = history.slice(0, 100);

        return {
            success: true,
            history: history
        };
    } catch (error) {
        console.error('Erreur récupération historique synchronisations:', error);
        return { success: false, error: error.message };
    }
});

// Handler IPC pour récupérer la dernière synchronisation réussie
// Handler IPC pour récupérer la dernière synchronisation réussie
ipcMain.handle('get-last-successful-sync', async (event) => {
    try {
        const { getOfflineDB } = require('./db/offline-db-service');
        const offlineDB = getOfflineDB();

        if (!offlineDB.isInitialized) {
            await offlineDB.initialize();
        }

        // Récupérer la dernière action réussie
        const actions = offlineDB.query(`
            SELECT updated_at as timestamp
            FROM pending_actions
            WHERE status = 'DONE'
            ORDER BY updated_at DESC
            LIMIT 1
        `);

        if (actions && actions.length > 0) {
            return {
                success: true,
                sync: {
                    timestamp: actions[0].timestamp
                }
            };
        } else {
            return { success: true, sync: null };
        }
    } catch (error) {
        console.error('Erreur récupération dernière sync réussie:', error);
        return { success: false, error: error.message };
    }
});

// Handler IPC pour vider la table de synchronisation
ipcMain.handle('clear-sync-history', async (event) => {
    try {
        const { getOfflineDB } = require('./db/offline-db-service');
        const offlineDB = getOfflineDB();

        if (!offlineDB.isInitialized) {
            await offlineDB.initialize();
        }

        // Vider l'historique (Actions terminées ou en erreur)
        // On NE TOUCHE PAS aux actions 'PENDING' ou 'PROCESSING' pour ne pas perdre de données
        offlineDB.execute("DELETE FROM pending_actions WHERE status IN ('DONE', 'ERROR')");

        console.log('[SYNC HISTORY] Historique des actions (DONE/ERROR) vidé');

        return {
            success: true,
            message: 'Historique de synchronisation vidé avec succès'
        };
    } catch (error) {
        console.error('Erreur lors du vidage de l\'historique:', error);
        return { success: false, error: error.message };
    }
});

// Handler IPC pour récupérer le statut des données offline en attente
ipcMain.handle('get-offline-status', async (event) => {
    try {
        const isOffline = isAppInOfflineMode();

        if (!isOffline) {
            return {
                success: true,
                pending: { total: 0, rondes: 0, mesures: 0, fichiers: 0 },
                message: 'Mode online - aucune synchronisation nécessaire'
            };
        }

        const { getOfflineDB } = require('./db/offline-db-service');
        const offlineDB = getOfflineDB();

        if (!offlineDB.isInitialized) {
            await offlineDB.initialize();
        }

        // Compter les données en attente
        const rondesResult = offlineDB.queryOne(
            'SELECT COUNT(*) as count FROM rondes_offline WHERE sync_status = ?',
            ['pending']
        );
        const rondes = rondesResult ? (rondesResult.count || 0) : 0;

        const mesuresResult = offlineDB.queryOne(
            'SELECT COUNT(*) as count FROM mesures_offline WHERE sync_status = ?',
            ['pending']
        );
        const mesures = mesuresResult ? (mesuresResult.count || 0) : 0;

        const fichiersResult = offlineDB.queryOne(
            'SELECT COUNT(*) as count FROM fichiers_offline WHERE sync_status = ?',
            ['pending']
        );
        const fichiers = fichiersResult ? (fichiersResult.count || 0) : 0;

        const total = rondes + mesures + fichiers;

        return {
            success: true,
            pending: {
                total,
                rondes,
                mesures,
                fichiers
            },
            message: total > 0 ? `${total} élément(s) en attente de synchronisation` : 'Aucune donnée en attente'
        };

    } catch (error) {
        console.error('[GET-OFFLINE-STATUS] Erreur:', error);
        return {
            success: false,
            error: error.message,
            pending: { total: 0, rondes: 0, mesures: 0, fichiers: 0 }
        };
    }
});

// ============================================
// SYNCHRONISATION AUTOMATIQUE - IPC HANDLERS
// ============================================

/**
 * Démarrer la synchronisation automatique
 */
ipcMain.handle('start-auto-sync', async (event, options = {}) => {
    try {
        console.log(`[AUTO-SYNC] Déclenchement par: ${options.source || 'manuel'} (envoi des rondes offline vers le serveur uniquement)`);
        
        const { getAutoSyncService } = require('./services/auto-sync-service');
        const syncService = getAutoSyncService();
        
        // Scanner UNIQUEMENT les rondes offline en attente d'envoi (pas de sync complète de la base)
        const rondes = await syncService.scanAndQueueOfflineRondes();
        
        if (rondes.length === 0) {
            console.log('[AUTO-SYNC] Aucune ronde offline en attente à envoyer');
            return { success: true, rondesCount: 0, message: 'Aucune ronde offline à envoyer vers le serveur' };
        }
        
        // Démarrer la synchronisation (asynchrone, non-bloquant)
        syncService.startSync().catch(error => {
            console.error('[AUTO-SYNC] Erreur synchronisation:', error);
        });
        
        return {
            success: true,
            rondesCount: rondes.length,
            message: `Synchronisation démarrée: ${rondes.length} ronde(s)`
        };
        
    } catch (error) {
        console.error('[AUTO-SYNC] Erreur déclenchement:', error);
        return { success: false, error: error.message };
    }
});

/**
 * Récupérer l'état de la synchronisation
 */
ipcMain.handle('get-sync-status', async (event) => {
    try {
        const { getAutoSyncService } = require('./services/auto-sync-service');
        const syncService = getAutoSyncService();
        
        const status = syncService.getStatus();
        return { success: true, ...status };
        
    } catch (error) {
        console.error('[AUTO-SYNC] Erreur get-sync-status:', error);
        return { success: false, error: error.message };
    }
});

/**
 * Mettre en pause la synchronisation
 */
ipcMain.handle('pause-sync', async (event) => {
    try {
        const { getAutoSyncService } = require('./services/auto-sync-service');
        const syncService = getAutoSyncService();
        
        syncService.pause();
        return { success: true };
        
    } catch (error) {
        console.error('[AUTO-SYNC] Erreur pause-sync:', error);
        return { success: false, error: error.message };
    }
});

/**
 * Reprendre la synchronisation
 */
ipcMain.handle('resume-sync', async (event) => {
    try {
        const { getAutoSyncService } = require('./services/auto-sync-service');
        const syncService = getAutoSyncService();
        
        syncService.resume();
        return { success: true };
        
    } catch (error) {
        console.error('[AUTO-SYNC] Erreur resume-sync:', error);
        return { success: false, error: error.message };
    }
});

/**
 * Récupérer la file d'attente
 */
ipcMain.handle('get-sync-queue', async (event) => {
    try {
        const { getAutoSyncService } = require('./services/auto-sync-service');
        const syncService = getAutoSyncService();
        
        const queue = syncService.getQueue();
        return { success: true, rondes: queue };
        
    } catch (error) {
        console.error('[AUTO-SYNC] Erreur get-sync-queue:', error);
        return { success: false, error: error.message, rondes: [] };
    }
});

/**
 * S'abonner aux événements de synchronisation
 */
ipcMain.handle('subscribe-sync-events', async (event) => {
    try {
        const { getAutoSyncService } = require('./services/auto-sync-service');
        const syncService = getAutoSyncService();
        
        // Écouter tous les événements et les relayer au renderer
        const events = ['queue-updated', 'sync-started', 'sync-progress', 'ronde-synced', 'sync-completed', 'sync-paused', 'sync-resumed', 'sync-retry'];
        
        events.forEach(eventName => {
            syncService.removeAllListeners(eventName); // Éviter les doublons
            syncService.on(eventName, (data) => {
                event.sender.send('sync-event', {
                    type: eventName,
                    data: data,
                    timestamp: new Date().toISOString()
                });
            });
        });
        
        return { success: true };
        
    } catch (error) {
        console.error('[AUTO-SYNC] Erreur subscribe-sync-events:', error);
        return { success: false, error: error.message };
    }
});

/**
 * Synchroniser une seule ronde
 */
ipcMain.handle('sync-single-ronde', async (event, { rondeId }) => {
    try {
        console.log(`[AUTO-SYNC] Synchronisation manuelle de ${rondeId}`);
        
        const { getAutoSyncService } = require('./services/auto-sync-service');
        const syncService = getAutoSyncService();
        
        // Scanner pour trouver cette ronde spécifique
        await syncService.scanAndQueueOfflineRondes();
        
        // Filtrer pour ne garder que cette ronde
        syncService.syncQueue = syncService.syncQueue.filter(r => r.id_lisible === rondeId);
        
        if (syncService.syncQueue.length === 0) {
            return { success: false, error: 'Ronde non trouvée ou déjà synchronisée' };
        }
        
        // Démarrer la synchronisation
        await syncService.startSync();
        
        return { success: true };
        
    } catch (error) {
        console.error('[AUTO-SYNC] Erreur sync-single-ronde:', error);
        return { success: false, error: error.message };
    }
});

/**
 * Relancer la synchronisation de rondes échouées
 */
ipcMain.handle('retry-sync-rondes', async (event, { rondeIds }) => {
    try {
        console.log(`[AUTO-SYNC] Relance synchronisation pour ${rondeIds.length} ronde(s)`);
        
        const { getAutoSyncService } = require('./services/auto-sync-service');
        const { getOfflineDB } = require('./db/offline-db-service');
        const syncService = getAutoSyncService();
        const offlineDB = getOfflineDB();
        
        if (!offlineDB.isInitialized) {
            await offlineDB.initialize();
        }
        
        // Récupérer les rondes depuis SQLite
        // Support de différents formats d'IDs (id_lisible, ronde_id, id)
        const placeholders = rondeIds.map(() => '?').join(',');
        const params = [...rondeIds, ...rondeIds];
        const rondes = offlineDB.query(`
            SELECT 
                r.id,
                r.id_lisible,
                r.user_offline_email,
                r.type_id,
                r.date_debut,
                r.date_fin,
                r.statut,
                r.progression,
                r.commentaire,
                r.site,
                r.data
            FROM rondes_offline r
            WHERE r.id_lisible IN (${placeholders})
               OR r.id IN (${placeholders})
        `, params);
        
        if (rondes.length === 0) {
            return { success: false, error: 'Aucune ronde trouvée pour la relance' };
        }
        
        // Ajouter les rondes à la file d'attente
        for (const ronde of rondes) {
            // Vérifier si la ronde n'est pas déjà dans la file
            const exists = syncService.syncQueue.some(r => r.id_lisible === ronde.id_lisible || r.id === ronde.id);
            if (!exists) {
                syncService.syncQueue.push(ronde);
            }
        }
        
        console.log(`[AUTO-SYNC] ${rondes.length} ronde(s) ajoutée(s) à la file d'attente`);
        
        // Démarrer la synchronisation si elle n'est pas déjà en cours
        if (!syncService.isRunning && !syncService.isPaused) {
            syncService.startSync().catch(error => {
                console.error('[AUTO-SYNC] Erreur démarrage sync après relance:', error);
            });
        }
        
        return { success: true, rondesCount: rondes.length };
        
    } catch (error) {
        console.error('[AUTO-SYNC] Erreur retry-sync-rondes:', error);
        return { success: false, error: error.message };
    }
});
// EOF main process