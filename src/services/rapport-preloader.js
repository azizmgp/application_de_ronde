const { getOfflineDB } = require('../db/offline-db-service');
const { getHybridDB } = require('../db/hybrid-db-service');
const { getHybridMinio } = require('../services/hybrid-minio-service');
const { getOfflineStorage } = require('../services/offline-storage-service');
const fs = require('fs');

/**
 * Service de préchargement des rapports
 * Copie les rapports depuis PostgreSQL/MinIO vers SQLite pour le mode offline
 */
class RapportPreloader {
    constructor() {
        this.offlineDB = null;
        this.onlineDB = null;
        this.minioService = null;
        this.offlineStorage = null;
    }

    /**
     * Initialise les services nécessaires
     */
    async initialize() {
        this.offlineDB = getOfflineDB();
        if (!this.offlineDB.isInitialized) {
            await this.offlineDB.initialize();
        }
        
        this.onlineDB = getHybridDB();
        this.minioService = getHybridMinio();
        this.offlineStorage = getOfflineStorage();
    }

    /**
     * Précharge les rapports d'un utilisateur depuis PostgreSQL vers SQLite
     * @param {string} userEmail - Email de l'utilisateur
     */
    async preloadUserReports(userEmail) {
        try {
            console.log(`📥 [PRELOAD REPORTS] Début du préchargement des rapports pour ${userEmail}...`);
            
            await this.initialize();
            
            // 1. Trouver l'utilisateur par email
            const userQuery = await this.onlineDB.query(
                'SELECT id FROM users WHERE email = $1',
                [userEmail]
            );
            
            if (!userQuery.rows || userQuery.rows.length === 0) {
                console.warn(`[PRELOAD REPORTS] Utilisateur non trouvé: ${userEmail}`);
                return { success: true, count: 0, message: 'Utilisateur non trouvé' };
            }
            
            const userId = userQuery.rows[0].id;
            
            // 2. Récupérer les rondes terminées avec rapports pour cet utilisateur
            const rondesQuery = `
                SELECT r.id, r.id_lisible, r.date_fin, r.date_debut, r.type_id
                FROM rondes r
                INNER JOIN rapports rp ON r.id = rp.ronde_id
                WHERE r.user_id = $1
                  AND r.statut = 'termine'
                  AND r.rapport_valide = true
                ORDER BY r.date_fin DESC
            `;
            
            const rondesResult = await this.onlineDB.query(rondesQuery, [userId]);
            const rondes = rondesResult.rows;
            
            if (rondes.length === 0) {
                console.log(`[PRELOAD REPORTS] Aucun rapport trouvé pour ${userEmail}`);
                return { success: true, count: 0, message: 'Aucun rapport à précharger' };
            }
            
            console.log(`[PRELOAD REPORTS] ${rondes.length} rapports trouvés`);
            
            let preloadedCount = 0;
            let errorCount = 0;
            
            // 3. Pour chaque ronde, récupérer le rapport et le précharger
            for (const ronde of rondes) {
                try {
                    // Vérifier si le rapport est déjà préchargé
                    const existing = this.offlineDB.query(`
                        SELECT id FROM rapports_offline 
                        WHERE ronde_offline_id = ? 
                        AND filename LIKE ?
                    `, [ronde.id_lisible, `%${ronde.id_lisible}%`]);
                    
                    if (existing.length > 0) {
                        console.log(`[PRELOAD REPORTS] Rapport déjà préchargé pour ${ronde.id_lisible}`);
                        continue;
                    }
                    
                    // Récupérer le rapport depuis PostgreSQL
                    const rapportQuery = await this.onlineDB.query(
                        'SELECT id, minio_key, date_generation, filename FROM rapports WHERE ronde_id = $1 ORDER BY date_generation DESC LIMIT 1',
                        [ronde.id]
                    );
                    
                    if (!rapportQuery.rows || rapportQuery.rows.length === 0) {
                        console.warn(`[PRELOAD REPORTS] Aucun rapport trouvé pour la ronde ${ronde.id_lisible}`);
                        continue;
                    }
                    
                    const rapport = rapportQuery.rows[0];
                    
                    // Télécharger le PDF depuis MinIO
                    let pdfBuffer;
                    try {
                        pdfBuffer = await this.minioService.getFile(rapport.minio_key);
                    } catch (error) {
                        console.error(`[PRELOAD REPORTS] Erreur téléchargement MinIO pour ${rapport.minio_key}:`, error);
                        errorCount++;
                        continue;
                    }
                    
                    // Sauvegarder dans SQLite (utiliser le storage offline)
                    const storageInfo = await this.offlineStorage.saveFile(
                        pdfBuffer,
                        rapport.filename || `rapport_${ronde.id_lisible}.pdf`,
                        'rapport',
                        ronde.id_lisible
                    );
                    
                    // Insérer dans rapports_offline
                    const rapportOfflineId = `rapport_preload_${ronde.id}_${Date.now()}`;
                    this.offlineDB.execute(`
                        INSERT INTO rapports_offline 
                        (id, ronde_offline_id, storage_type, file_path, file_data, filename, file_size, date_generation, sync_status, online_rapport_id)
                        VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'synced', ?)
                    `, [
                        rapportOfflineId,
                        ronde.id_lisible, // Utiliser id_lisible comme référence
                        storageInfo.storage_type,
                        storageInfo.file_path || null,
                        storageInfo.storage_type === 'blob' ? pdfBuffer : null,
                        rapport.filename || `rapport_${ronde.id_lisible}.pdf`,
                        pdfBuffer.length,
                        rapport.date_generation || new Date(),
                        rapport.id
                    ]);
                    
                    // Créer une entrée dans rondes_offline pour référence (si elle n'existe pas)
                    const existingRonde = this.offlineDB.query(`
                        SELECT id FROM rondes_offline WHERE id_lisible = ?
                    `, [ronde.id_lisible]);
                    
                    if (existingRonde.length === 0) {
                        // Créer une entrée de référence (ronde créée en online, préchargée pour offline)
                        this.offlineDB.execute(`
                            INSERT INTO rondes_offline 
                            (id, id_lisible, user_offline_email, type_id, date_debut, date_fin, statut, progression, sync_status, online_ronde_id)
                            VALUES (?, ?, ?, ?, ?, ?, 'termine', 100, 'synced', ?)
                        `, [
                            `ref_${ronde.id}`,
                            ronde.id_lisible,
                            userEmail,
                            ronde.type_id,
                            ronde.date_debut,
                            ronde.date_fin,
                            ronde.id
                        ]);
                    }
                    
                    preloadedCount++;
                    console.log(`[PRELOAD REPORTS] ✅ Rapport ${ronde.id_lisible} préchargé (${preloadedCount}/${rondes.length})`);
                    
                } catch (error) {
                    errorCount++;
                    console.error(`[PRELOAD REPORTS] ❌ Erreur préchargement rapport ${ronde.id_lisible}:`, error.message);
                }
            }
            
            console.log(`[PRELOAD REPORTS] ✅ Préchargement terminé: ${preloadedCount} rapports, ${errorCount} erreurs`);
            return {
                success: true,
                count: preloadedCount,
                errors: errorCount,
                message: `${preloadedCount} rapports préchargés avec succès`
            };
            
        } catch (error) {
            console.error('[PRELOAD REPORTS] Erreur lors du préchargement:', error);
            return { success: false, error: error.message };
        }
    }
}

let preloaderInstance = null;

function getRapportPreloader() {
    if (!preloaderInstance) {
        preloaderInstance = new RapportPreloader();
    }
    return preloaderInstance;
}

module.exports = { getRapportPreloader };




