const { getOfflineDB } = require('../db/offline-db-service');
const crypto = require('crypto');

/**
 * Service de gestion de la file d'attente d'actions (Action Queue)
 * Permet de différer des actions (Synchro, Email) en mode offline
 */
class ActionQueueService {
    constructor() {
        this.isProcessing = false;
        this.processInterval = null;
        this.intervalMs = 30000; // 30 secondes
    }

    /**
     * Ajoute une action à la file d'attente
     * @param {string} type - 'SYNC_RONDE', 'SEND_EMAIL', etc.
     * @param {Object} payload - Données nécessaires à l'action
     * @returns {string} - ID de l'action créée
     */
    async enqueue(type, payload) {
        const offlineDB = getOfflineDB();
        if (!offlineDB.isInitialized) await offlineDB.initialize();

        const id = crypto.randomUUID();
        const payloadStr = JSON.stringify(payload);

        offlineDB.execute(`
            INSERT INTO pending_actions (id, type, payload, status, created_at, updated_at)
            VALUES (?, ?, ?, 'PENDING', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
        `, [id, type, payloadStr]);

        console.log(`[QUEUE] Action ${type} ajoutée (ID: ${id})`);

        // Tenter de traiter immédiatement (non bloquant)
        this.processQueue().catch(err => console.error('[QUEUE] Erreur auto-process:', err.message));

        return id;
    }

    /**
     * Démarre le worker de traitement automatique
     */
    startWorker() {
        if (this.processInterval) return;
        console.log('[QUEUE] Démarrage du worker de file d\'attente...');
        this.processInterval = setInterval(() => this.processQueue(), this.intervalMs);
        // Premier passage rapide
        setTimeout(() => this.processQueue(), 5000);
    }

    /**
     * Arrête le worker
     */
    stopWorker() {
        if (this.processInterval) {
            clearInterval(this.processInterval);
            this.processInterval = null;
        }
    }

    /**
     * Traite les actions en attente
     */
    async processQueue() {
        if (this.isProcessing) return;

        // Vérifier la connexion internet avant de commencer
        const isOnline = await this.checkConnection();
        if (!isOnline) {
            // console.log('[QUEUE] Hors ligne, traitement reporté.');
            return;
        }

        this.isProcessing = true;
        this.isProcessing = true;
        const offlineDB = getOfflineDB();

        try {
            // S'assurer que la base de données est initialisée
            if (!offlineDB.isInitialized) {
                await offlineDB.initialize();
            }

            const pendingActions = offlineDB.query(
                "SELECT * FROM pending_actions WHERE status IN ('PENDING', 'ERROR') AND attempts < 5 ORDER BY created_at ASC LIMIT 10"
            );

            if (pendingActions.length === 0) {
                this.isProcessing = false;
                return;
            }

            // Filtrer les actions SEND_EMAIL - elles doivent être envoyées manuellement depuis la file d'attente
            const actionsToProcess = pendingActions.filter(action => action.type !== 'SEND_EMAIL');
            const emailActions = pendingActions.filter(action => action.type === 'SEND_EMAIL');
            
            if (emailActions.length > 0) {
                console.log(`[QUEUE] ${emailActions.length} action(s) SEND_EMAIL ignorée(s) - envoi manuel requis`);
            }

            if (actionsToProcess.length === 0) {
                this.isProcessing = false;
                return;
            }

            console.log(`[QUEUE] Traitement de ${actionsToProcess.length} actions (hors SEND_EMAIL)...`);

            for (const action of actionsToProcess) {
                await this.processAction(action);
            }
        } catch (err) {
            console.error('[QUEUE] Erreur lors du traitement de la file:', err.message);
        } finally {
            this.isProcessing = false;
        }
    }

    /**
     * Traite une action spécifique
     * @param {Object} action - Ligne de la table pending_actions
     */
    async processAction(action) {
        const offlineDB = getOfflineDB();
        const payload = JSON.parse(action.payload);

        // Marquer en cours
        offlineDB.execute("UPDATE pending_actions SET status = 'PROCESSING', updated_at = CURRENT_TIMESTAMP WHERE id = ?", [action.id]);

        try {
            let success = false;

            switch (action.type) {
                case 'SYNC_RONDE':
                    success = await this.handleSyncRonde(payload);
                    break;
                case 'SEND_EMAIL':
                    success = await this.handleSendEmail(payload);
                    break;
                case 'SYNC_FILE':
                    success = await this.handleSyncFile(payload);
                    break;
                default:
                    console.warn(`[QUEUE] Type d'action inconnu: ${action.type}`);
                    success = false;
                    break;
            }

            if (success) {
                // Marquer comme fait
                offlineDB.execute("UPDATE pending_actions SET status = 'DONE', updated_at = CURRENT_TIMESTAMP WHERE id = ?", [action.id]);
                console.log(`[QUEUE] Action ${action.id} terminée avec succès`);
            } else {
                throw new Error('Action failed to execute');
            }
        } catch (err) {
            console.error(`[QUEUE] Échec action ${action.id}:`, err.message);
            offlineDB.execute(
                "UPDATE pending_actions SET status = 'ERROR', attempts = attempts + 1, last_error = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?",
                [err.message, action.id]
            );
        }
    }

    /**
     * Vérifie la connectivité vers le serveur
     */
    async checkConnection() {
        try {
            const { getHybridDB } = require('../db/hybrid-db-service');
            const onlineDB = getHybridDB();
            return await onlineDB.testConnection(); // Supposons que cette méthode existe ou on l'ajoutera
        } catch (err) {
            return false;
        }
    }

    // --- Handlers (Sera détaillé à l'étape 3) ---

    async handleSyncRonde(payload) {
        console.log('[QUEUE] Exécution SYNC_RONDE pour ronde_id:', payload.ronde_id);

        const { getOfflineDB } = require('../db/offline-db-service');
        const { getHybridDB } = require('../db/hybrid-db-service');

        const offlineDB = getOfflineDB();
        const onlineDB = getHybridDB();

        // 1. Récupérer les données complètes depuis SQLite
        const ronde = offlineDB.queryOne('SELECT data FROM rondes_offline WHERE id = ?', [payload.ronde_id]);
        if (!ronde) {
            console.warn('[QUEUE] Ronde non trouvée dans SQLite:', payload.ronde_id);
            return true; // On considère comme fait pour ne pas bloquer
        }

        const rondeData = JSON.parse(ronde.data);

        // 2. Envoyer au serveur (PostgreSQL) en un seul bloc JSON
        try {
            const result = await onlineDB.syncFullRonde(rondeData, payload.user_email);
            if (result.success) {
                // Mettre à jour le statut dans SQLite
                offlineDB.execute("UPDATE rondes_offline SET sync_status = 'synced', updated_at = CURRENT_TIMESTAMP WHERE id = ?", [payload.ronde_id]);
                return true;
            }
        } catch (err) {
            console.error('[QUEUE] Échec synchronisation ronde:', err.message);
            throw err; // Repassera en ERROR pour tentative ultérieure
        }

        return false;
    }

    async handleSendEmail(payload) {
        // Support both rondeId and ronde_id for compatibility
        const rondeId = payload.rondeId || payload.ronde_id || payload.id_lisible;
        console.log('[QUEUE] Exécution SEND_EMAIL pour ronde:', rondeId);

        try {
            const nodemailer = require('nodemailer');
            const Store = require('electron-store');
            const store = new Store();

            const configs = store.get('emailConfigs', []);
            const activeId = store.get('activeEmailConfigId');
            const config = configs.find(c => c.id === activeId);

            if (!config) {
                console.warn('[QUEUE] Aucune configuration email active trouvée. Abandon.');
                return true; // On ne veut pas retenter indéfiniment si pas de config
            }

            const transporter = nodemailer.createTransport({
                service: 'gmail', // On suppose Gmail comme dans le reste de l'app
                auth: {
                    user: config.email,
                    pass: config.password
                }
            });

            const destinataires = config.destinataire || config.email;

            const mailOptions = {
                from: config.email,
                to: destinataires,
                subject: `[Rapport] Ronde ${rondeId}`,
                html: `
                    <div style="font-family: Arial, sans-serif; padding: 20px; color: #333;">
                        <h2 style="color: #2563eb;">Rapport de Ronde</h2>
                        <p>Le rapport pour la ronde <strong>${rondeId}</strong> a été généré manuellement par l'agent.</p>
                        <p><strong>Date d'envoi :</strong> ${new Date().toLocaleString('fr-FR')}</p>
                        <hr style="border: none; border-top: 1px solid #eee; margin: 20px 0;">
                        <p style="font-size: 12px; color: #666;">Ceci est un message automatique envoyé depuis l'Application de Ronde.</p>
                    </div>
                `
            };

            await transporter.sendMail(mailOptions);
            console.log('[QUEUE] Email envoyé avec succès pour:', rondeId);
            return true;
        } catch (err) {
            console.error('[QUEUE] Échec envoi email:', err.message);
            throw err;
        }
    }

    async handleSyncFile(payload) {
        console.log('[QUEUE] Exécution SYNC_FILE pour:', payload.fileName);

        const { getHybridDB } = require('../db/hybrid-db-service');
        const onlineDB = getHybridDB();

        try {
            const fs = require('fs');
            if (!fs.existsSync(payload.filePath)) {
                console.warn('[QUEUE] Fichier non trouvé sur disque:', payload.filePath);
                return true; // Autant ignorer si le fichier n'existe plus
            }

            const result = await onlineDB.uploadRondeFile(payload);
            if (result.success) {
                return true;
            }
        } catch (err) {
            console.error('[QUEUE] Échec upload fichier:', err.message);
            throw err;
        }

        return false;
    }
}

// Singleton
let instance = null;
function getActionQueueService() {
    if (!instance) instance = new ActionQueueService();
    return instance;
}

module.exports = { getActionQueueService };
