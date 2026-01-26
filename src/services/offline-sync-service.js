const { getOfflineDB } = require('../db/offline-db-service');
const { getHybridDB } = require('../db/hybrid-db-service');
const { getActionQueueService } = require('../services/action-queue-service');

/**
 * Service de synchronisation des données (Refactorisé pour utiliser l'Action Queue)
 */
class OfflineSyncService {
    constructor() {
        this.batchSize = 10;
    }

    /**
     * Synchronise toutes les données en attente (déclenchement manuel)
     */
    async syncAllOfflineData(userEmail) {
        console.log(`[SYNC] Déclenchement manuel pour ${userEmail}`);

        try {
            const queueService = getActionQueueService();

            // 1. S'assurer que toutes les rondes 'pending' sont bien dans la queue
            // (Utile pour la transition ou si certaines ont raté l'enqueuement)
            await this.enqueueMissingActions(userEmail);

            // 2. Lancer le traitement de la queue
            await queueService.processQueue();

            // 3. Retourner le statut actuel
            const pending = await this.countPendingData(getOfflineDB());
            return {
                success: true,
                message: 'Synchronisation lancée',
                pending: pending
            };
        } catch (error) {
            console.error('[SYNC] Erreur syncAllOfflineData:', error);
            return { success: false, error: error.message };
        }
    }

    /**
     * Vérifie s'il y a des données 'pending' dans SQLite qui ne sont pas dans la queue
     */
    async enqueueMissingActions(userEmail) {
        const offlineDB = getOfflineDB();
        const queueService = getActionQueueService();

        const pendingRondes = offlineDB.query(`
            SELECT id, id_lisible 
            FROM rondes_offline 
            WHERE sync_status = 'pending' 
            AND id NOT IN (SELECT JSON_EXTRACT(payload, '$.ronde_id') FROM pending_actions WHERE status = 'PENDING')
        `);

        for (const ronde of pendingRondes) {
            await queueService.enqueue('SYNC_RONDE', {
                ronde_id: ronde.id,
                id_lisible: ronde.id_lisible,
                user_email: userEmail
            });
        }
    }

    /**
     * Compte les données en attente
     */
    async countPendingData(offlineDB) {
        if (!offlineDB.isInitialized) await offlineDB.initialize();

        const rondes = offlineDB.queryOne("SELECT COUNT(*) as count FROM rondes_offline WHERE sync_status = 'pending'");
        const actions = offlineDB.queryOne("SELECT COUNT(*) as count FROM pending_actions WHERE status IN ('PENDING', 'ERROR')");

        return {
            total: (rondes?.count || 0) + (actions?.count || 0),
            rondes: rondes?.count || 0,
            queue: actions?.count || 0
        };
    }
}

// Singleton
let instance = null;
function getOfflineSyncService() {
    if (!instance) instance = new OfflineSyncService();
    return instance;
}

module.exports = { getOfflineSyncService };
