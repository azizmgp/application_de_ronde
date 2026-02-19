const { Client, Pool } = require('pg');
const { getHybridConfig } = require('../config/hybrid-config');

/**
 * Service de base de données hybride
 * Gère les connexions PostgreSQL selon le mode (local/central)
 */
class HybridDBService {
    constructor() {
        this.config = getHybridConfig();
        this.pgClient = null;
        this.pgPool = null;
        this.currentMode = null;
        this.isConnected = false;
        this.connectionRetries = 0;
        this.maxRetries = 3;
    }

    /**
     * Initialise la connexion selon le mode actuel
     */
    async initialize() {
        try {
            // Vérifier d'abord si on est en mode offline (depuis electron-store)
            const Store = require('electron-store');
            const store = new Store();
            const appMode = store.get('app_mode', 'online');
            
            // Si mode offline, skip complètement la tentative de connexion PostgreSQL
            if (appMode === 'offline') {
                console.log('[DB] Mode OFFLINE détecté - Skip connexion PostgreSQL');
                this.isConnected = false;
                this.currentMode = 'offline';
                return { success: false, mode: 'offline', reason: 'offline_mode' };
            }

            const activeConfig = this.config.getActiveConfig();
            this.currentMode = activeConfig.mode;

            console.log(`[DB] Initialisation en mode: ${this.currentMode}`);

            // Ferme les connexions existantes
            await this.disconnect();

            // Crée une nouvelle connexion avec pool - TIMEOUT RÉDUIT
            const dbConfig = {
                ...activeConfig.postgres,
                max: 20, // Nombre maximum de connexions dans le pool
                idleTimeoutMillis: 30000,
                connectionTimeoutMillis: 300, // Réduit de 2000ms à 300ms
            };

            this.pgPool = new Pool(dbConfig);

            // Teste la connexion avec timeout manuel encore plus court
            const testClient = await Promise.race([
                this.pgPool.connect(),
                new Promise((_, reject) => setTimeout(() => reject(new Error('Connection timeout')), 500))
            ]);
            
            await testClient.query('SELECT NOW()');
            testClient.release();

            this.isConnected = true;
            this.connectionRetries = 0;

            console.log(`[DB] Connexion réussie au serveur ${this.currentMode}`);
            return { success: true, mode: this.currentMode };

        } catch (error) {
            console.error(`[DB] Erreur de connexion (mode ${this.currentMode}):`, error.message);
            this.isConnected = false;

            // Si le mode actuel échoue, essaie de basculer automatiquement
            return await this.fallbackConnection();
        }
    }

    /**
     * Bascule automatiquement vers l'autre mode si la connexion échoue
     */
    async fallbackConnection() {
        const currentMode = this.currentMode;
        const fallbackMode = currentMode === 'local' ? 'central' : 'local';

        console.log(`[DB] Tentative de basculement vers le mode: ${fallbackMode}`);

        try {
            this.config.setMode(fallbackMode);
            const activeConfig = this.config.getActiveConfig();

            const dbConfig = {
                ...activeConfig.postgres,
                max: 20,
                idleTimeoutMillis: 30000,
                connectionTimeoutMillis: 2000,
            };

            this.pgPool = new Pool(dbConfig);

            // Teste la connexion
            const testClient = await this.pgPool.connect();
            await testClient.query('SELECT NOW()');
            testClient.release();

            this.currentMode = fallbackMode;
            this.isConnected = true;
            this.connectionRetries = 0;

            console.log(`[DB] Basculement réussi vers le mode: ${fallbackMode}`);
            return { success: true, mode: fallbackMode, fallback: true };

        } catch (error) {
            console.error(`[DB] Échec du basculement vers ${fallbackMode}:`, error.message);
            this.isConnected = false;
            return {
                success: false,
                error: `Impossible de se connecter en mode ${currentMode} ou ${fallbackMode}`,
                modes: [currentMode, fallbackMode]
            };
        }
    }

    /**
     * Teste si le serveur est actuellement joignable
     * @returns {Promise<boolean>}
     */
    async testConnection() {
        if (!this.pgPool) {
            try {
                const res = await this.initialize();
                return res.success;
            } catch (e) {
                return false;
            }
        }

        let testClient;
        try {
            testClient = await this.pgPool.connect();
            await testClient.query('SELECT 1');
            testClient.release();
            this.isConnected = true;
            return true;
        } catch (error) {
            console.warn('[DB] Test connection échoué:', error.message);
            if (testClient) try { testClient.release(); } catch (e) { }
            this.isConnected = false;
            // Tenter une réinitialisation légère
            try {
                const res = await this.initialize();
                return res.success;
            } catch (e) {
                return false;
            }
        }
    }

    /**
     * Change manuellement le mode de connexion
     */
    async switchMode(mode) {
        if (mode === this.currentMode) {
            return { success: true, mode, message: 'Déjà en mode ' + mode };
        }

        try {
            this.config.setMode(mode);
            return await this.initialize();
        } catch (error) {
            console.error(`[DB] Erreur lors du changement de mode vers ${mode}:`, error);
            return { success: false, error: error.message };
        }
    }

    /**
     * Exécute une requête SQL avec gestion d'erreurs et reconnexion
     */
    async query(text, params = []) {
        if (!this.isConnected || !this.pgPool) {
            const initResult = await this.initialize();
            if (!initResult.success) {
                const msg = initResult.error || (initResult.reason === 'offline_mode' ? 'Mode offline actif. Utilisez la base locale.' : 'Connexion impossible.');
                throw new Error(`Impossible de se connecter à la base de données: ${msg}`);
            }
        }

        let client;
        try {
            client = await this.pgPool.connect();
            const result = await client.query(text, params);
            return result;
        } catch (error) {
            console.error(`[DB] Erreur de requête (mode ${this.currentMode}):`, error.message);

            // Pool fermé (end) alors qu'on l'utilise encore : réinitialiser et réessayer une fois
            const isPoolEnded = error.message && error.message.includes('pool') && error.message.includes('end');
            if (isPoolEnded) {
                console.warn('[DB] Pool déjà fermé, réinitialisation...');
                this.pgPool = null;
                this.isConnected = false;
                const initResult = await this.initialize();
                if (initResult.success) {
                    return await this.query(text, params);
                }
            }

            // Si c'est une erreur de connexion, essaie de se reconnecter
            if (this.isConnectionError(error) && this.connectionRetries < this.maxRetries) {
                console.log(`[DB] Tentative de reconnexion (${this.connectionRetries + 1}/${this.maxRetries})...`);
                this.connectionRetries++;

                const reconnectResult = await this.initialize();
                if (reconnectResult.success) {
                    // Réessaie la requête
                    return await this.query(text, params);
                }
            }

            throw error;
        } finally {
            if (client) {
                try {
                    client.release();
                } catch (releaseErr) {
                    // Ignorer si le pool est déjà fermé
                }
            }
        }
    }

    /**
     * Vérifie si l'erreur est liée à la connexion
     */
    isConnectionError(error) {
        const connectionErrors = [
            'ECONNRESET', 'ENOTFOUND', 'ECONNREFUSED',
            'ETIMEDOUT', 'ENETUNREACH', 'connection terminated'
        ];

        return connectionErrors.some(errType =>
            error.code === errType || error.message.includes(errType)
        );
    }

    /**
     * Démarre une transaction
     */
    async beginTransaction() {
        if (!this.isConnected) {
            await this.initialize();
        }

        const client = await this.pgPool.connect();
        await client.query('BEGIN');
        return client;
    }

    /**
     * Valide une transaction
     */
    async commitTransaction(client) {
        if (client) {
            await client.query('COMMIT');
            client.release();
        }
    }

    /**
     * Annule une transaction
     */
    async rollbackTransaction(client) {
        if (client) {
            await client.query('ROLLBACK');
            client.release();
        }
    }

    /**
     * Exécute une transaction complète
     */
    async executeTransaction(callback) {
        let client;
        try {
            client = await this.beginTransaction();
            const result = await callback(client);
            await this.commitTransaction(client);
            return result;
        } catch (error) {
            if (client) {
                await this.rollbackTransaction(client);
            }
            throw error;
        }
    }

    /**
     * Ferme la connexion
     */
    async disconnect() {
        if (this.pgPool) {
            await this.pgPool.end();
            this.pgPool = null;
            this.isConnected = false;
            console.log(`[DB] Connexion fermée (mode ${this.currentMode})`);
        }
    }

    /**
     * Obtient le statut de la connexion
     */
    getStatus() {
        return {
            isConnected: this.isConnected,
            currentMode: this.currentMode,
            connectionRetries: this.connectionRetries,
            configStatus: this.config.getStatus()
        };
    }

    /**
     * Teste la connexion
     */
    async testConnection() {
        try {
            const result = await this.query('SELECT NOW() as current_time, current_database() as database, version() as version');
            return {
                success: true,
                mode: this.currentMode,
                timestamp: result.rows[0].current_time,
                database: result.rows[0].database,
                version: result.rows[0].version.split(' ')[0]
            };
        } catch (error) {
            return {
                success: false,
                mode: this.currentMode,
                error: error.message
            };
        }
    }

    /**
     * Obtient les statistiques du pool de connexions
     */
    getPoolStats() {
        if (!this.pgPool) {
            return null;
        }

        return {
            totalCount: this.pgPool.totalCount,
            idleCount: this.pgPool.idleCount,
            waitingCount: this.pgPool.waitingCount
        };
    }

    /**
     * Synchronise les données entre les modes (si nécessaire)
     */
    async syncData() {
        // Cette méthode sera implémentée plus tard pour la synchronisation
        // entre le mode local et central
        console.log('[DB] Synchronisation des données - à implémenter');
        return { success: true, message: 'Synchronisation non implémentée' };
    }

    /**
     * Crée les tables si elles n'existent pas
     */
    async initializeTables() {
        const createTablesSQL = `
            -- Table des utilisateurs
            CREATE TABLE IF NOT EXISTS users (
                id SERIAL PRIMARY KEY,
                username VARCHAR(50) UNIQUE NOT NULL,
                password_hash VARCHAR(255) NOT NULL,
                email VARCHAR(100),
                role VARCHAR(20) DEFAULT 'user',
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
            );

            -- Table des types de rondes
            CREATE TABLE IF NOT EXISTS round_types (
                id SERIAL PRIMARY KEY,
                name VARCHAR(100) NOT NULL,
                description TEXT,
                excel_template_path VARCHAR(255),
                logo_path VARCHAR(255),
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
            );

            -- Table des rondes (NOTE: Cette table n'est probablement pas utilisée, la vraie table est "rondes")
            -- On garde cette création pour compatibilité mais elle ne devrait pas être utilisée
            -- La table réelle "rondes" est créée dans init-database.sql
            CREATE TABLE IF NOT EXISTS rounds (
                id SERIAL PRIMARY KEY,
                type_id INTEGER REFERENCES round_types(id),
                user_id INTEGER REFERENCES users(id),
                start_time TIMESTAMP,
                end_time TIMESTAMP,
                status VARCHAR(20) DEFAULT 'in_progress',
                data JSONB,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
            );

            -- Table des fichiers (NOTE: Cette table n'est probablement pas utilisée)
            CREATE TABLE IF NOT EXISTS files (
                id SERIAL PRIMARY KEY,
                filename VARCHAR(255) NOT NULL,
                original_name VARCHAR(255) NOT NULL,
                file_path VARCHAR(500) NOT NULL,
                file_size BIGINT,
                mime_type VARCHAR(100),
                bucket_name VARCHAR(100),
                round_id INTEGER REFERENCES rounds(id),
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
            );
        `;

        try {
            await this.query(createTablesSQL);
            console.log('[DB] Tables initialisées avec succès');
            return { success: true };
        } catch (error) {
            console.error('[DB] Erreur lors de l\'initialisation des tables:', error);
            return { success: false, error: error.message };
        }
    }

    /**
     * Synchronise une ronde complète (JSON) dans PostgreSQL
     * @param {Object} rondeData - Données complètes de la ronde (format JSON)
     * @param {string} userEmail - Email de l'utilisateur (pour matching ID)
     */
    async syncFullRonde(rondeData, userEmail) {
        return await this.executeTransaction(async (client) => {
            // 1. Trouver l'ID utilisateur
            const userRes = await client.query('SELECT id FROM users WHERE LOWER(email) = LOWER($1)', [userEmail]);
            if (userRes.rows.length === 0) {
                throw new Error(`Utilisateur ${userEmail} non trouvé sur le serveur`);
            }
            const userId = userRes.rows[0].id;

            // 2. Préparer les données de base
            const typeId = rondeData.type?.id || rondeData.type_id || null;
            const startTime = rondeData.dateDebut || rondeData.start_time || new Date().toISOString();
            const status = rondeData.statut || rondeData.status || 'termine';
            const idLisible = rondeData.idLisible || rondeData.id_lisible || null;

            // On stocke le JSON complet dans le champ data de PostgreSQL
            const fullDataJson = JSON.stringify(rondeData);

            // 3. Vérifier si la ronde existe déjà (par id_lisible)
            // Note: on utilise id_lisible comme clé métier unique
            let existingId = null;
            if (idLisible) {
                const checkRes = await client.query('SELECT id FROM rondes WHERE id_lisible = $1', [idLisible]);
                if (checkRes.rows.length > 0) {
                    existingId = checkRes.rows[0].id;
                }
            }

            // Préparer les données pour la table rondes
            const endTime = rondeData.dateFin || rondeData.date_fin || rondeData.end_time || null;
            const progression = rondeData.progression || 100;
            const commentaire = rondeData.commentaire || rondeData.comment || null;
            const site = rondeData.site || null;
            const rapportValide = rondeData.rapport_valide || rondeData.rapportValide || false;

            if (existingId) {
                // UPDATE - Mettre à jour la ronde existante
                await client.query(`
                    UPDATE rondes 
                    SET type_id = $1, user_id = $2, statut = $3, verifications_data = $4, 
                        date_fin = $5, progression = $6, commentaire = $7, site = $8, 
                        rapport_valide = $9, date_modification = CURRENT_TIMESTAMP
                    WHERE id = $10
                `, [typeId, userId, status, fullDataJson, endTime, progression, commentaire, site, rapportValide, existingId]);
                console.log(`[DB] Ronde mise à jour (ID Online: ${existingId}, Lisible: ${idLisible})`);
            } else {
                // INSERT - Créer une nouvelle ronde
                const insertRes = await client.query(`
                    INSERT INTO rondes (id_lisible, user_id, type_id, date_debut, date_fin, statut, 
                                       verifications_data, progression, commentaire, site, rapport_valide)
                    VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
                    RETURNING id
                `, [idLisible, userId, typeId, startTime, endTime, status, fullDataJson, 
                    progression, commentaire, site, rapportValide]);
                existingId = insertRes.rows[0].id;
                console.log(`[DB] Nouvelle ronde insérée (ID Online: ${existingId}, Lisible: ${idLisible})`);
            }

            return { success: true, onlineId: existingId };
        });
    }

    /**
     * Upload un fichier (photo) vers le serveur (MinIO)
     * @param {Object} fileData - { fileName, filePath, ronde_id, user_email }
     */
    async uploadRondeFile(fileData) {
        try {
            const { getHybridMinio } = require('../services/hybrid-minio-service');
            const minio = getHybridMinio();

            // On utilise le mode actuel du service MinIO
            const result = await minio.uploadFile(fileData.filePath, fileData.fileName);

            if (result.success) {
                console.log(`[STORAGE] Fichier uploadé avec succès: ${fileData.fileName}`);
                return { success: true, url: result.url };
            }
            return { success: false, error: 'Upload MinIO a échoué' };
        } catch (error) {
            console.error('[STORAGE] Erreur uploadRondeFile:', error.message);
            throw error;
        }
    }
}

// Instance singleton
let hybridDBInstance = null;

function getHybridDB() {
    if (!hybridDBInstance) {
        hybridDBInstance = new HybridDBService();
    }
    return hybridDBInstance;
}

module.exports = {
    HybridDBService,
    getHybridDB
};