const Database = require('better-sqlite3');
const fs = require('fs');
const path = require('path');

/**
 * Service de base de données SQLite pour le mode offline
 * Gère toutes les opérations de stockage local
 */
class OfflineDBService {
    constructor() {
        // Chemin de la base de données dans le dossier data
        const dataDir = path.join(process.cwd(), 'data');
        if (!fs.existsSync(dataDir)) {
            fs.mkdirSync(dataDir, { recursive: true });
        }
        this.dbPath = path.join(dataDir, 'rondes_offline.db');
        this.db = null;
        this.isInitialized = false;
    }

    /**
     * Initialise la base de données SQLite avec optimisations
     */
    async initialize() {
        try {
            console.log('[OFFLINE DB] Initialisation de la base SQLite...');

            // Ouvrir la base de données
            this.db = new Database(this.dbPath);

            // Optimisations pour performance
            this.db.pragma('journal_mode = WAL'); // Write-Ahead Logging
            this.db.pragma('synchronous = NORMAL'); // Équilibre vitesse/sécurité
            this.db.pragma('cache_size = -64000'); // 64MB de cache
            this.db.pragma('temp_store = MEMORY'); // Tables temporaires en RAM
            this.db.pragma('foreign_keys = ON'); // Activer les clés étrangères

            // Créer toutes les tables
            await this.createTables();

            // Créer les index pour performance
            await this.createIndexes();

            this.isInitialized = true;
            console.log('[OFFLINE DB] Base SQLite initialisée avec succès');

            return { success: true };
        } catch (error) {
            console.error('[OFFLINE DB] Erreur d\'initialisation:', error);
            return { success: false, error: error.message };
        }
    }

    /**
     * Crée toutes les tables nécessaires
     */
    async createTables() {
        const createTablesSQL = `
            -- Table des types de rondes offline (préchargés ou créés offline)
            CREATE TABLE IF NOT EXISTS ronde_types_offline (
                id INTEGER PRIMARY KEY,
                nom TEXT NOT NULL,
                description TEXT,
                excel_file BLOB,
                excel_path TEXT,
                logo_file BLOB,
                logo_path TEXT,
                config TEXT,
                created_offline BOOLEAN DEFAULT FALSE,
                sync_status TEXT DEFAULT 'synced',
                online_type_id INTEGER,
                last_sync TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
            );

            -- Table des utilisateurs mis en cache pour le mode offline
            CREATE TABLE IF NOT EXISTS users_offline (
                id INTEGER PRIMARY KEY,
                email TEXT UNIQUE NOT NULL,
                password_hash TEXT NOT NULL,
                nom TEXT,
                prenom TEXT,
                role TEXT,
                last_login_online TIMESTAMP,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
            );

            -- Table de la file d'attente des actions (Sync, Email, etc.)
            CREATE TABLE IF NOT EXISTS pending_actions (
                id TEXT PRIMARY KEY, -- UUID
                type TEXT NOT NULL, -- 'SYNC_RONDE', 'SEND_EMAIL', etc.
                payload TEXT NOT NULL, -- JSON data
                status TEXT DEFAULT 'PENDING', -- 'PENDING', 'PROCESSING', 'ERROR', 'DONE'
                attempts INTEGER DEFAULT 0,
                last_error TEXT,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
            );

            -- Table des images des types de rondes
            CREATE TABLE IF NOT EXISTS ronde_images_offline (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                type_ronde_id INTEGER NOT NULL,
                etape_numero INTEGER,
                image_type TEXT,
                image_data BLOB,
                filename TEXT,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                FOREIGN KEY (type_ronde_id) REFERENCES ronde_types_offline(id) ON DELETE CASCADE
            );

            -- Table des rondes offline
            CREATE TABLE IF NOT EXISTS rondes_offline (
                id TEXT PRIMARY KEY,
                id_lisible TEXT,
                user_offline_email TEXT NOT NULL,
                type_id INTEGER,
                date_debut TIMESTAMP,
                date_fin TIMESTAMP,
                statut TEXT DEFAULT 'en_cours',
                progression INTEGER DEFAULT 0,
                commentaire TEXT,
                site TEXT,
                data JSONB,
                sync_status TEXT DEFAULT 'pending',
                sync_timestamp TIMESTAMP,
                sync_error TEXT,
                online_ronde_id INTEGER,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                FOREIGN KEY (type_id) REFERENCES ronde_types_offline(id)
            );

            -- Table des vérifications offline
            CREATE TABLE IF NOT EXISTS verifications_offline (
                id TEXT PRIMARY KEY,
                ronde_offline_id TEXT NOT NULL,
                etape_numero INTEGER,
                verification_numero INTEGER,
                question_numero INTEGER,
                status TEXT,
                reponse TEXT,
                data JSONB,
                sync_status TEXT DEFAULT 'pending',
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                FOREIGN KEY (ronde_offline_id) REFERENCES rondes_offline(id) ON DELETE CASCADE
            );

            -- Table des mesures offline
            CREATE TABLE IF NOT EXISTS mesures_offline (
                id TEXT PRIMARY KEY,
                ronde_offline_id TEXT NOT NULL,
                etape INTEGER,
                question TEXT,
                valeur TEXT,
                unite TEXT,
                key_column TEXT,
                statut TEXT,
                date_mesure TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                sync_status TEXT DEFAULT 'pending',
                online_mesure_id INTEGER,
                FOREIGN KEY (ronde_offline_id) REFERENCES rondes_offline(id) ON DELETE CASCADE
            );

            -- Table des fichiers offline (photos, PDFs, etc.)
            CREATE TABLE IF NOT EXISTS fichiers_offline (
                id TEXT PRIMARY KEY,
                ronde_offline_id TEXT,
                type TEXT NOT NULL,
                storage_type TEXT NOT NULL,
                file_path TEXT,
                file_data BLOB,
                filename TEXT NOT NULL,
                mime_type TEXT,
                file_size INTEGER,
                sync_status TEXT DEFAULT 'pending',
                sync_timestamp TIMESTAMP,
                sync_error TEXT,
                online_file_id INTEGER,
                minio_key TEXT,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                FOREIGN KEY (ronde_offline_id) REFERENCES rondes_offline(id) ON DELETE CASCADE
            );

            -- Table des rapports PDF offline
            CREATE TABLE IF NOT EXISTS rapports_offline (
                id TEXT PRIMARY KEY,
                ronde_offline_id TEXT NOT NULL,
                storage_type TEXT NOT NULL,
                file_path TEXT,
                file_data BLOB,
                filename TEXT NOT NULL,
                file_size INTEGER,
                date_generation TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                sync_status TEXT DEFAULT 'pending',
                sync_timestamp TIMESTAMP,
                sync_error TEXT,
                online_rapport_id INTEGER,
                minio_key TEXT,
                FOREIGN KEY (ronde_offline_id) REFERENCES rondes_offline(id) ON DELETE CASCADE
            );

            -- Table de l'historique des synchronisations
            CREATE TABLE IF NOT EXISTS sync_history (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                user_email TEXT,
                timestamp TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                ronde_id TEXT,
                new_ronde_id TEXT,
                status TEXT NOT NULL,
                duration_ms INTEGER,
                photos_count INTEGER DEFAULT 0,
                error TEXT,
                retries INTEGER DEFAULT 0,
                synced_rondes INTEGER DEFAULT 0,
                synced_mesures INTEGER DEFAULT 0,
                synced_fichiers INTEGER DEFAULT 0,
                synced_rapports INTEGER DEFAULT 0,
                error_message TEXT,
                details TEXT
            );
        `;

        this.db.exec(createTablesSQL);
        console.log('[OFFLINE DB] Tables créées avec succès');

        // Migration : Mettre à jour la table sync_history si elle utilise l'ancien schéma
        this.migrateSyncHistoryTable();

        // Migration : Ajouter la colonne sync_error à rapports_offline si elle n'existe pas
        this.migrateRapportsOfflineTable();
    }

    /**
     * Migration de la table sync_history pour utiliser les nouveaux noms de colonnes
     */
    migrateSyncHistoryTable() {
        try {
            // Vérifier si la table existe
            const tableInfo = this.db.prepare(`
                SELECT name FROM sqlite_master 
                WHERE type='table' AND name='sync_history'
            `).get();

            if (!tableInfo) {
                console.log('[OFFLINE DB] Table sync_history n\'existe pas, pas de migration nécessaire');
                return;
            }

            // Vérifier si les nouvelles colonnes existent déjà
            const columns = this.db.prepare(`PRAGMA table_info(sync_history)`).all();
            const columnNames = columns.map(col => col.name);

            const hasNewColumns = columnNames.includes('synced_rondes');
            const hasOldColumns = columnNames.includes('rondes');

            if (hasNewColumns) {
                console.log('[OFFLINE DB] Table sync_history déjà migrée');
                return;
            }

            if (!hasOldColumns) {
                console.log('[OFFLINE DB] Table sync_history n\'a pas les anciennes colonnes, pas de migration nécessaire');
                return;
            }

            console.log('[OFFLINE DB] Migration de la table sync_history...');

            // Créer une table temporaire avec le nouveau schéma
            this.db.exec(`
                CREATE TABLE IF NOT EXISTS sync_history_new (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    user_email TEXT NOT NULL,
                    timestamp TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                    status TEXT NOT NULL,
                    synced_rondes INTEGER DEFAULT 0,
                    synced_mesures INTEGER DEFAULT 0,
                    synced_fichiers INTEGER DEFAULT 0,
                    synced_rapports INTEGER DEFAULT 0,
                    error_message TEXT,
                    duration_ms INTEGER,
                    details TEXT
                )
            `);

            // Copier les données de l'ancienne table vers la nouvelle
            this.db.exec(`
                INSERT INTO sync_history_new 
                (id, user_email, timestamp, status, synced_rondes, synced_mesures, synced_fichiers, synced_rapports, error_message, duration_ms, details)
                SELECT 
                    id, 
                    user_email, 
                    timestamp, 
                    status, 
                    COALESCE(rondes, 0) as synced_rondes,
                    COALESCE(mesures, 0) as synced_mesures,
                    COALESCE(fichiers, 0) as synced_fichiers,
                    COALESCE(rapports, 0) as synced_rapports,
                    error as error_message,
                    duration_ms,
                    details
                FROM sync_history
            `);

            // Supprimer l'ancienne table
            this.db.exec(`DROP TABLE sync_history`);

            // Renommer la nouvelle table
            this.db.exec(`ALTER TABLE sync_history_new RENAME TO sync_history`);

            console.log('[OFFLINE DB] ✅ Migration de sync_history terminée avec succès');

        } catch (error) {
            console.error('[OFFLINE DB] ❌ Erreur lors de la migration de sync_history:', error);
            // Ne pas bloquer l'initialisation si la migration échoue
        }
    }

    /**
     * Migration de la table rapports_offline pour ajouter sync_error et sync_timestamp
     */
    migrateRapportsOfflineTable() {
        try {
            // Vérifier si la table existe
            const tableInfo = this.db.prepare(`
                SELECT name FROM sqlite_master 
                WHERE type='table' AND name='rapports_offline'
            `).get();

            if (!tableInfo) {
                console.log('[OFFLINE DB] Table rapports_offline n\'existe pas, pas de migration nécessaire');
                return;
            }

            // Vérifier si les colonnes existent déjà
            const columns = this.db.prepare(`PRAGMA table_info(rapports_offline)`).all();
            const columnNames = columns.map(col => col.name);

            const hasSyncError = columnNames.includes('sync_error');
            const hasSyncTimestamp = columnNames.includes('sync_timestamp');

            if (hasSyncError && hasSyncTimestamp) {
                console.log('[OFFLINE DB] Table rapports_offline déjà migrée');
                return;
            }

            console.log('[OFFLINE DB] Migration de la table rapports_offline...');

            // Ajouter sync_timestamp si elle n'existe pas
            if (!hasSyncTimestamp) {
                try {
                    this.db.exec(`ALTER TABLE rapports_offline ADD COLUMN sync_timestamp TIMESTAMP`);
                    console.log('[OFFLINE DB] Colonne sync_timestamp ajoutée à rapports_offline');
                } catch (e) {
                    console.warn('[OFFLINE DB] Erreur ajout sync_timestamp (peut déjà exister):', e.message);
                }
            }

            // Ajouter sync_error si elle n'existe pas
            if (!hasSyncError) {
                try {
                    this.db.exec(`ALTER TABLE rapports_offline ADD COLUMN sync_error TEXT`);
                    console.log('[OFFLINE DB] Colonne sync_error ajoutée à rapports_offline');
                } catch (e) {
                    console.warn('[OFFLINE DB] Erreur ajout sync_error (peut déjà exister):', e.message);
                }
            }

            console.log('[OFFLINE DB] ✅ Migration de rapports_offline terminée avec succès');

        } catch (error) {
            console.error('[OFFLINE DB] ❌ Erreur lors de la migration de rapports_offline:', error);
            // Ne pas bloquer l'initialisation si la migration échoue
        }
    }

    /**
     * Crée les index pour améliorer les performances
     */
    async createIndexes() {
        const createIndexesSQL = `
            CREATE INDEX IF NOT EXISTS idx_rondes_user_email ON rondes_offline(user_offline_email);
            CREATE INDEX IF NOT EXISTS idx_rondes_sync_status ON rondes_offline(sync_status);
            CREATE INDEX IF NOT EXISTS idx_rondes_date_debut ON rondes_offline(date_debut);
            CREATE INDEX IF NOT EXISTS idx_rondes_type_id ON rondes_offline(type_id);
            
            CREATE INDEX IF NOT EXISTS idx_verifications_ronde ON verifications_offline(ronde_offline_id);
            CREATE INDEX IF NOT EXISTS idx_verifications_sync ON verifications_offline(sync_status);
            
            CREATE INDEX IF NOT EXISTS idx_mesures_ronde ON mesures_offline(ronde_offline_id);
            CREATE INDEX IF NOT EXISTS idx_mesures_sync ON mesures_offline(sync_status);
            
            CREATE INDEX IF NOT EXISTS idx_fichiers_ronde ON fichiers_offline(ronde_offline_id);
            CREATE INDEX IF NOT EXISTS idx_fichiers_sync ON fichiers_offline(sync_status);
            CREATE INDEX IF NOT EXISTS idx_fichiers_type ON fichiers_offline(type);
            
            CREATE INDEX IF NOT EXISTS idx_rapports_ronde ON rapports_offline(ronde_offline_id);
            CREATE INDEX IF NOT EXISTS idx_rapports_sync ON rapports_offline(sync_status);
            
            CREATE INDEX IF NOT EXISTS idx_images_type_ronde ON ronde_images_offline(type_ronde_id);
        `;

        this.db.exec(createIndexesSQL);
        console.log('[OFFLINE DB] Index créés avec succès');
    }

    /**
     * Exécute une requête SELECT et retourne les résultats
     */
    query(sql, params = []) {
        if (!this.isInitialized) {
            throw new Error('Base de données non initialisée');
        }

        try {
            const stmt = this.db.prepare(sql);
            return stmt.all(params);
        } catch (error) {
            console.error('[OFFLINE DB] Erreur requête:', error);
            throw error;
        }
    }

    /**
     * Exécute une requête SELECT et retourne le premier résultat
     */
    queryOne(sql, params = []) {
        if (!this.isInitialized) {
            throw new Error('Base de données non initialisée');
        }

        try {
            const stmt = this.db.prepare(sql);
            return stmt.get(params);
        } catch (error) {
            console.error('[OFFLINE DB] Erreur requête:', error);
            throw error;
        }
    }

    /**
     * Exécute une requête INSERT/UPDATE/DELETE
     */
    execute(sql, params = []) {
        if (!this.isInitialized) {
            throw new Error('Base de données non initialisée');
        }

        try {
            const stmt = this.db.prepare(sql);
            const result = stmt.run(params);
            return {
                lastInsertRowid: result.lastInsertRowid,
                changes: result.changes
            };
        } catch (error) {
            console.error('[OFFLINE DB] Erreur exécution:', error);
            throw error;
        }
    }

    /**
     * Exécute une transaction
     */
    transaction(callback) {
        if (!this.isInitialized) {
            throw new Error('Base de données non initialisée');
        }

        const transaction = this.db.transaction(callback);
        return transaction();
    }

    /**
     * Ferme la connexion à la base de données
     */
    close() {
        if (this.db) {
            this.db.close();
            this.db = null;
            this.isInitialized = false;
            console.log('[OFFLINE DB] Connexion fermée');
        }
    }

    /**
     * Obtient le statut de la base de données
     */
    getStatus() {
        if (!this.isInitialized) {
            return {
                initialized: false,
                path: this.dbPath,
                exists: fs.existsSync(this.dbPath)
            };
        }

        try {
            const stats = fs.statSync(this.dbPath);
            const rowCount = this.queryOne('SELECT COUNT(*) as count FROM rondes_offline').count;
            const pendingCount = this.queryOne('SELECT COUNT(*) as count FROM rondes_offline WHERE sync_status = ?', ['pending']).count;

            return {
                initialized: true,
                path: this.dbPath,
                size: stats.size,
                totalRondes: rowCount,
                pendingSync: pendingCount
            };
        } catch (error) {
            return {
                initialized: true,
                path: this.dbPath,
                error: error.message
            };
        }
    }
}

// Instance singleton
let offlineDBInstance = null;

function getOfflineDB() {
    if (!offlineDBInstance) {
        offlineDBInstance = new OfflineDBService();
    }
    return offlineDBInstance;
}

module.exports = {
    OfflineDBService,
    getOfflineDB
};

