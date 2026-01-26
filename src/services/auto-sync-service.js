/**
 * Service de Synchronisation Automatique
 * Gère la synchronisation intelligente des rondes offline vers le serveur
 */

const EventEmitter = require('events');

class AutoSyncService extends EventEmitter {
    constructor() {
        super();
        this.syncQueue = [];
        this.isRunning = false;
        this.isPaused = false;
        this.currentSync = null;
        this.stats = {
            total: 0,
            completed: 0,
            failed: 0,
            inProgress: 0,
            pending: 0
        };
        this.config = {
            maxRetries: 3,
            retryDelay: 5000,
            throttleDelay: 500,
            maxConcurrentUploads: 3
        };
    }

    /**
     * Scanner et ajouter les rondes offline non synchronisées à la file
     */
    async scanAndQueueOfflineRondes() {
        console.log('[AUTO-SYNC] 🔍 Scan des rondes offline...');
        
        try {
            const { getOfflineDB } = require('../db/offline-db-service');
            const offlineDB = getOfflineDB();
            
            if (!offlineDB.isInitialized) {
                await offlineDB.initialize();
            }

            // Récupérer toutes les rondes non synchronisées ou échouées
            // Note: On synchronise toutes les rondes offline terminées, avec ou sans suffixe -O
            // On inclut aussi les rondes échouées (sync_status = 'error') pour permettre la relance
            const rondes = offlineDB.query(`
                SELECT 
                    r.*,
                    rt.nom as type_nom
                FROM rondes_offline r
                LEFT JOIN ronde_types_offline rt ON r.type_id = rt.id
                WHERE (r.sync_status = 'pending' OR r.sync_status = 'error')
                    AND r.statut = 'terminee'
                ORDER BY r.date_debut DESC
            `);

            console.log(`[AUTO-SYNC] 📊 ${rondes.length} ronde(s) trouvée(s)`);

            if (rondes.length === 0) {
                this.stats.total = 0;
                this.stats.pending = 0;
                return rondes;
            }

            // Compter les photos pour chaque ronde
            rondes.forEach(ronde => {
                const photos = offlineDB.query(`
                    SELECT COUNT(*) as count FROM fichiers_offline 
                    WHERE ronde_offline_id = ? AND type = 'photo'
                `, [ronde.id || ronde.id_lisible]);
                ronde.photos_count = photos[0]?.count || 0;
            });

            // Ajouter à la file d'attente
            this.syncQueue = rondes.map(r => ({
                ...r,
                retryCount: 0,
                status: 'pending',
                progress: 0
            }));

            this.stats.total = rondes.length;
            this.stats.pending = rondes.length;

            this.emit('queue-updated', { queue: this.syncQueue, stats: this.stats });

            return rondes;

        } catch (error) {
            console.error('[AUTO-SYNC] ❌ Erreur scan rondes:', error);
            throw error;
        }
    }

    /**
     * Démarrer la synchronisation automatique
     */
    async startSync() {
        if (this.isRunning) {
            console.log('[AUTO-SYNC] ⚠️ Synchronisation déjà en cours');
            return;
        }

        if (this.syncQueue.length === 0) {
            console.log('[AUTO-SYNC] ℹ️ Aucune ronde à synchroniser');
            return;
        }

        console.log('[AUTO-SYNC] 🚀 Démarrage synchronisation...');
        this.isRunning = true;
        this.emit('sync-started', { stats: this.stats });

        while (this.syncQueue.length > 0 && !this.isPaused) {
            const ronde = this.syncQueue.shift();
            this.currentSync = ronde;
            this.stats.inProgress = 1;
            this.stats.pending = this.syncQueue.length;

            console.log(`[AUTO-SYNC] 🔄 Synchronisation ${ronde.id_lisible}...`);
            this.emit('sync-progress', {
                ronde: ronde,
                percent: 0,
                message: 'Démarrage...',
                stats: this.stats
            });

            try {
                const result = await this.syncRonde(ronde);
                
                this.stats.completed++;
                this.stats.inProgress = 0;
                
                console.log(`[AUTO-SYNC] ✅ ${ronde.id_lisible} synchronisée → ${result.newRondeId}`);
                
                this.emit('ronde-synced', {
                    ronde: ronde,
                    newRondeId: result.newRondeId,
                    success: true,
                    stats: this.stats
                });

                // Sauvegarder dans l'historique
                await this.saveSyncHistory({
                    rondeId: ronde.id_lisible,
                    newRondeId: result.newRondeId,
                    status: 'success',
                    duration_ms: result.duration,
                    photos_count: ronde.photos_count,
                    user_email: ronde.user_offline_email
                });

            } catch (error) {
                console.error(`[AUTO-SYNC] ❌ Erreur ${ronde.id_lisible}:`, error);
                
                ronde.retryCount = (ronde.retryCount || 0) + 1;
                ronde.lastError = error.message;

                // Retry automatique
                if (ronde.retryCount < this.config.maxRetries) {
                    console.log(`[AUTO-SYNC] 🔄 Retry ${ronde.retryCount}/${this.config.maxRetries} dans ${this.config.retryDelay}ms...`);
                    
                    this.emit('sync-retry', {
                        ronde: ronde,
                        retryCount: ronde.retryCount,
                        maxRetries: this.config.maxRetries
                    });

                    await this.sleep(this.config.retryDelay);
                    this.syncQueue.push(ronde); // Remettre en file
                } else {
                    // Échec définitif
                    this.stats.failed++;
                    this.stats.inProgress = 0;

                    console.error(`[AUTO-SYNC] ❌ Échec définitif ${ronde.id_lisible}`);
                    
                    this.emit('ronde-synced', {
                        ronde: ronde,
                        success: false,
                        error: error.message,
                        stats: this.stats
                    });

                    // Sauvegarder l'échec dans l'historique
                    await this.saveSyncHistory({
                        rondeId: ronde.id_lisible,
                        status: 'error',
                        error: error.message,
                        retries: ronde.retryCount,
                        user_email: ronde.user_offline_email
                    });
                }
            }

            this.currentSync = null;
            
            // Throttling (pause entre chaque ronde)
            if (this.syncQueue.length > 0) {
                await this.sleep(this.config.throttleDelay);
            }
        }

        this.isRunning = false;
        
        console.log(`[AUTO-SYNC] 🎉 Synchronisation terminée - Succès: ${this.stats.completed}, Échecs: ${this.stats.failed}`);
        
        this.emit('sync-completed', { stats: this.stats });
    }

    /**
     * Synchroniser une ronde individuelle
     */
    async syncRonde(ronde) {
        const startTime = Date.now();
        let newRondeId = null;

        try {
            // Étape 1: Créer la ronde dans PostgreSQL (10%)
            this.emitProgress(ronde, 10, 'Création ronde dans PostgreSQL...');
            newRondeId = await this.createRondeInPostgres(ronde);
            
            // Étape 2: Upload photos (60%)
            this.emitProgress(ronde, 20, 'Upload des photos...');
            await this.uploadPhotos(ronde, newRondeId);
            
            // Étape 3: Migrer le rapport (20%)
            this.emitProgress(ronde, 80, 'Migration du rapport...');
            await this.migrateRapport(ronde, newRondeId);
            
            // Étape 4: Mise à jour SQLite local (10%)
            this.emitProgress(ronde, 90, 'Mise à jour locale...');
            await this.updateLocalStatus(ronde, newRondeId);
            
            this.emitProgress(ronde, 100, 'Terminé ✅');

            const duration = Date.now() - startTime;
            return { newRondeId, duration };

        } catch (error) {
            console.error('[AUTO-SYNC] Erreur syncRonde:', error);
            throw error;
        }
    }

    /**
     * Créer la ronde dans PostgreSQL
     */
    async createRondeInPostgres(ronde) {
        const { getHybridDB } = require('../db/hybrid-db-service');
        const db = getHybridDB();

        if (!db.isConnected) {
            throw new Error('PostgreSQL non disponible');
        }

        // Parser les données JSON si elles existent
        let parsedData = {};
        try {
            if (ronde.data) {
                parsedData = typeof ronde.data === 'string' ? JSON.parse(ronde.data) : ronde.data;
            }
        } catch (e) {
            console.warn('[AUTO-SYNC] Erreur parsing data JSON:', e);
        }

        // Retrouver l'user_id à partir de l'email
        let userId = null;
        if (ronde.user_offline_email) {
            const userResult = await db.query('SELECT id FROM users WHERE email = $1', [ronde.user_offline_email]);
            if (userResult.rows.length > 0) {
                userId = userResult.rows[0].id;
            }
        }

        // Vérifier si une ronde avec cet ID existe déjà (cas: ronde commencée en ligne puis perdue)
        const existingRonde = await db.query(
            'SELECT id, id_lisible FROM rondes WHERE id_lisible = $1',
            [ronde.id_lisible]
        );

        // Préparer les données (utiliser les champs réels de rondes_offline)
        const rondeData = {
            user_id: userId,
            type_id: ronde.type_id,
            date_debut: ronde.date_debut,
            date_fin: ronde.date_fin,
            statut: 'terminee', // Forcer à terminee car on sync que les rondes terminées
            commentaire: ronde.commentaire || '',
            progression: ronde.progression || 100,
            site: ronde.site || '',
            heure_debut: parsedData.heure_debut || null,
            heure_fin: parsedData.heure_fin || null,
            verifications_data: JSON.stringify(parsedData.verifications || {}),
            rapport_valide: parsedData.rapport_valide || false
        };

        let result;

        if (existingRonde.rows.length > 0) {
            // ✅ UPDATE : La ronde existe déjà (commencée en ligne, terminée en offline)
            console.log(`[AUTO-SYNC] 🔄 Mise à jour ronde existante: ${ronde.id_lisible}`);
            
            const updateQuery = `
                UPDATE rondes 
                SET user_id = $1, type_id = $2, date_debut = $3, date_fin = $4, 
                    statut = $5, commentaire = $6, progression = $7, site = $8, 
                    heure_debut = $9, heure_fin = $10, verifications_data = $11, rapport_valide = $12
                WHERE id_lisible = $13
                RETURNING id, id_lisible
            `;
            
            const values = [...Object.values(rondeData), ronde.id_lisible];
            result = await db.query(updateQuery, values);
        } else {
            // ✅ INSERT : Nouvelle ronde (commencée en offline)
            console.log(`[AUTO-SYNC] ➕ Création nouvelle ronde: ${ronde.id_lisible}`);
            
            const insertQuery = `
                INSERT INTO rondes 
                (user_id, type_id, date_debut, date_fin, statut, commentaire, progression, site, heure_debut, heure_fin, verifications_data, rapport_valide)
                VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
                RETURNING id, id_lisible
            `;
            
            const values = Object.values(rondeData);
            result = await db.query(insertQuery, values);
        }

        if (result.rows.length === 0) {
            throw new Error('Échec création/mise à jour ronde dans PostgreSQL');
        }

        return result.rows[0].id_lisible || result.rows[0].id;
    }

    /**
     * Upload toutes les photos vers MinIO
     */
    async uploadPhotos(ronde, newRondeId) {
        const { getOfflineDB } = require('../db/offline-db-service');
        const offlineDB = getOfflineDB();
        const { getHybridMinio } = require('./hybrid-minio-service');
        const minio = getHybridMinio();
        const path = require('path');
        const fs = require('fs');

        // Récupérer les photos offline (dans fichiers_offline)
        const photos = offlineDB.query(`
            SELECT * FROM fichiers_offline 
            WHERE ronde_offline_id = ? AND type = 'photo'
            ORDER BY created_at
        `, [ronde.id || ronde.id_lisible]);

        if (photos.length === 0) {
            console.log(`[AUTO-SYNC] Aucune photo pour ${ronde.id_lisible}`);
            return;
        }

        console.log(`[AUTO-SYNC] Upload de ${photos.length} photo(s)...`);

        // Upload par batch (3 en parallèle max)
        for (let i = 0; i < photos.length; i += this.config.maxConcurrentUploads) {
            const batch = photos.slice(i, i + this.config.maxConcurrentUploads);
            
            const progress = 20 + (60 * (i / photos.length));
            this.emitProgress(ronde, progress, `Upload photo ${i + 1}/${photos.length}...`);

            await Promise.all(batch.map(async (photo) => {
                try {
                    let photoPath = photo.file_path;
                    
                    // Si le chemin n'est pas absolu, le construire
                    if (!path.isAbsolute(photoPath)) {
                        photoPath = path.join(__dirname, '..', '..', photoPath);
                    }
                    
                    if (!fs.existsSync(photoPath)) {
                        console.warn(`[AUTO-SYNC] Photo introuvable: ${photoPath}`);
                        return;
                    }

                    // Upload vers MinIO avec un nom unique
                    const objectName = `ronde_${newRondeId}_${photo.filename || Date.now() + '.jpg'}`;
                    await minio.uploadFile('ronde-photos', objectName, photoPath);

                    console.log(`[AUTO-SYNC] ✅ Photo uploadée: ${objectName}`);
                } catch (err) {
                    console.error(`[AUTO-SYNC] ❌ Erreur upload photo:`, err.message);
                }
            }));

            // Petite pause entre chaque batch
            await this.sleep(100);
        }

        console.log(`[AUTO-SYNC] ✅ ${photos.length} photo(s) uploadée(s)`);
    }

    /**
     * Migrer le rapport
     */
    async migrateRapport(ronde, newRondeId) {
        const { getOfflineDB } = require('../db/offline-db-service');
        const offlineDB = getOfflineDB();
        const { getHybridDB } = require('../db/hybrid-db-service');
        const db = getHybridDB();
        const fs = require('fs');

        // Récupérer le rapport offline
        const rapport = offlineDB.query(`
            SELECT * FROM rapports_offline 
            WHERE ronde_offline_id = ?
        `, [ronde.id || ronde.id_lisible]);

        if (rapport.length === 0) {
            console.log(`[AUTO-SYNC] Aucun rapport pour ${ronde.id_lisible}`);
            return;
        }

        const rapportData = rapport[0];

        // Vérifier si le fichier rapport existe
        if (rapportData.file_path && fs.existsSync(rapportData.file_path)) {
            // Lire le contenu HTML du rapport
            const rapportHTML = fs.readFileSync(rapportData.file_path, 'utf8');
            
            // Insérer dans PostgreSQL
            await db.query(`
                INSERT INTO rapports (ronde_id, rapport_html, created_at)
                VALUES ($1, $2, $3)
            `, [newRondeId, rapportHTML, new Date()]);

            console.log(`[AUTO-SYNC] ✅ Rapport migré`);
        } else if (rapportData.file_data) {
            // Si le rapport est stocké en BLOB
            const rapportHTML = rapportData.file_data.toString('utf8');
            
            await db.query(`
                INSERT INTO rapports (ronde_id, rapport_html, created_at)
                VALUES ($1, $2, $3)
            `, [newRondeId, rapportHTML, new Date()]);

            console.log(`[AUTO-SYNC] ✅ Rapport migré (depuis BLOB)`);
        } else {
            console.warn(`[AUTO-SYNC] ⚠️ Aucun contenu de rapport trouvé`);
        }
    }

    /**
     * Mettre à jour le statut local dans SQLite
     */
    async updateLocalStatus(ronde, newRondeId) {
        const { getOfflineDB } = require('../db/offline-db-service');
        const offlineDB = getOfflineDB();

        offlineDB.execute(`
            UPDATE rondes_offline 
            SET sync_status = 'synced',
                id_lisible = ?
            WHERE id_lisible = ?
        `, [newRondeId, ronde.id_lisible]);

        // Mettre à jour les actions d'email en attente
        offlineDB.execute(`
            UPDATE pending_actions
            SET payload = json_set(
                payload,
                '$.rondeId', ?,
                '$.ronde_id', ?,
                '$.id_lisible', ?
            )
            WHERE json_extract(payload, '$.rondeId') = ?
               OR json_extract(payload, '$.ronde_id') = ?
               OR json_extract(payload, '$.id_lisible') = ?
        `, [newRondeId, newRondeId, newRondeId, ronde.id_lisible, ronde.id_lisible, ronde.id_lisible]);

        console.log(`[AUTO-SYNC] ✅ Statut local mis à jour`);
    }

    /**
     * Sauvegarder dans l'historique de synchronisation
     */
    async saveSyncHistory(data) {
        try {
            const { getOfflineDB } = require('../db/offline-db-service');
            const offlineDB = getOfflineDB();

            offlineDB.execute(`
                INSERT INTO sync_history 
                (timestamp, ronde_id, new_ronde_id, status, duration_ms, photos_count, error, retries, user_email)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
            `, [
                new Date().toISOString(),
                data.rondeId,
                data.newRondeId || null,
                data.status,
                data.duration_ms || null,
                data.photos_count || 0,
                data.error || null,
                data.retries || 0,
                data.user_email || null
            ]);

        } catch (error) {
            console.error('[AUTO-SYNC] Erreur sauvegarde historique:', error);
        }
    }

    /**
     * Pause/Reprise
     */
    pause() {
        this.isPaused = true;
        this.emit('sync-paused');
        console.log('[AUTO-SYNC] ⏸️ Synchronisation en pause');
    }

    resume() {
        if (!this.isPaused) return;
        
        this.isPaused = false;
        this.emit('sync-resumed');
        console.log('[AUTO-SYNC] ▶️ Synchronisation reprise');
        
        // Relancer si nécessaire
        if (!this.isRunning && this.syncQueue.length > 0) {
            this.startSync();
        }
    }

    /**
     * Récupérer l'état actuel
     */
    getStatus() {
        return {
            isRunning: this.isRunning,
            isPaused: this.isPaused,
            currentSync: this.currentSync,
            queueLength: this.syncQueue.length,
            stats: this.stats
        };
    }

    /**
     * Récupérer la file d'attente
     */
    getQueue() {
        return this.syncQueue;
    }

    /**
     * Émettre la progression
     */
    emitProgress(ronde, percent, message) {
        ronde.progress = percent;
        this.emit('sync-progress', {
            ronde: ronde,
            percent: percent,
            message: message,
            stats: this.stats
        });
    }

    /**
     * Utilitaire sleep
     */
    sleep(ms) {
        return new Promise(resolve => setTimeout(resolve, ms));
    }
}

// Singleton
let instance = null;

module.exports = {
    getAutoSyncService: () => {
        if (!instance) {
            instance = new AutoSyncService();
        }
        return instance;
    }
};
