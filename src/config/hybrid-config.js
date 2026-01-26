const fs = require('fs');
const path = require('path');

/**
 * Configuration hybride pour l'application de gestion des rondes
 * Gère les modes local et central avec détection automatique
 */
class HybridConfig {
    constructor() {
        this.configPath = path.join(__dirname, 'config.json');
        this.currentMode = 'local';
        this.config = null;
        this.loadConfig();
    }

    /**
     * Charge la configuration depuis le fichier
     */
    loadConfig() {
        try {
            // Log pour déboguer
            console.log('[CONFIG] Chargement de la configuration...');
            console.log('[CONFIG] DB_HOST depuis env:', process.env.DB_HOST);
            console.log('[CONFIG] MINIO_ENDPOINT depuis env:', process.env.MINIO_ENDPOINT);
            
            if (fs.existsSync(this.configPath)) {
                const configData = fs.readFileSync(this.configPath, 'utf8');
                this.config = JSON.parse(configData);
                this.currentMode = this.config.currentMode || 'local';
                
                console.log('[CONFIG] Config.json chargé, host initial:', this.config.modes?.local?.postgres?.host);
                
                // Si on a des variables d'environnement, elles prennent priorité sur config.json
                // Cela permet de surcharger l'IP du serveur via config.env
                if (process.env.DB_HOST && this.config.modes?.local?.postgres) {
                    console.log('[CONFIG] Utilisation DB_HOST depuis env:', process.env.DB_HOST);
                    this.config.modes.local.postgres.host = process.env.DB_HOST;
                }
                if (process.env.DB_PORT && this.config.modes?.local?.postgres) {
                    this.config.modes.local.postgres.port = parseInt(process.env.DB_PORT) || 5433;
                }
                if (process.env.MINIO_ENDPOINT && this.config.modes?.local?.minio) {
                    console.log('[CONFIG] Utilisation MINIO_ENDPOINT depuis env:', process.env.MINIO_ENDPOINT);
                    this.config.modes.local.minio.endpoint = process.env.MINIO_ENDPOINT;
                }
                if (process.env.MINIO_PORT && this.config.modes?.local?.minio) {
                    this.config.modes.local.minio.port = parseInt(process.env.MINIO_PORT) || 9002;
                }
                
                console.log('[CONFIG] Configuration finale - DB Host:', this.config.modes?.local?.postgres?.host);
                console.log('[CONFIG] Configuration finale - MinIO Endpoint:', this.config.modes?.local?.minio?.endpoint);
            } else {
                console.log('[CONFIG] config.json non trouvé, création de la config par défaut');
                this.createDefaultConfig();
            }
        } catch (error) {
            console.error('[CONFIG] Erreur lors du chargement de la configuration:', error);
            this.createDefaultConfig();
        }
    }

    /**
     * Crée une configuration par défaut
     */
    createDefaultConfig() {
        this.config = {
            currentMode: 'local',
            modes: {
                local: {
                    name: 'Local',
                    description: 'Serveur local avec pack universel',
                    postgres: {
                        host: process.env.DB_HOST || this.config?.modes?.local?.postgres?.host || 'localhost',
                        port: parseInt(process.env.DB_PORT) || this.config?.modes?.local?.postgres?.port || 5432,
                        database: process.env.DB_NAME || this.config?.modes?.local?.postgres?.database || 'rondes_db',
                        user: process.env.DB_USER || this.config?.modes?.local?.postgres?.user || 'rondes_user',
                        password: process.env.DB_PASSWORD || this.config?.modes?.local?.postgres?.password || 'rondes_password',
                        ssl: false
                    },
                    minio: {
                        endpoint: process.env.MINIO_ENDPOINT || this.config?.modes?.local?.minio?.endpoint || 'localhost',
                        port: parseInt(process.env.MINIO_PORT) || this.config?.modes?.local?.minio?.port || 9000,
                        useSSL: process.env.MINIO_USE_SSL === 'true',
                        accessKey: process.env.MINIO_ACCESS_KEY || this.config?.modes?.local?.minio?.accessKey || 'minioadminn',
                        secretKey: process.env.MINIO_SECRET_KEY || this.config?.modes?.local?.minio?.secretKey || 'minioadminn',
                        bucket: process.env.MINIO_BUCKET || this.config?.modes?.local?.minio?.bucket || 'rondes-files'
                    },
                    api: {
                        host: 'localhost',
                        port: 3000,
                        baseUrl: 'http://localhost:3000'
                    }
                },
                central: {
                    name: 'Central',
                    description: 'Serveur central cloud',
                    postgres: {
                        host: process.env.CENTRAL_DB_HOST || 'central-server.com',
                        port: parseInt(process.env.CENTRAL_DB_PORT) || 5432,
                        database: process.env.CENTRAL_DB_NAME || 'rondes_central',
                        user: process.env.CENTRAL_DB_USER || 'rondes_central_user',
                        password: process.env.CENTRAL_DB_PASSWORD || 'central_password',
                        ssl: true
                    },
                    minio: {
                        endpoint: process.env.CENTRAL_MINIO_ENDPOINT || 'central-server.com',
                        port: parseInt(process.env.CENTRAL_MINIO_PORT) || 9000,
                        useSSL: process.env.CENTRAL_MINIO_USE_SSL !== 'false',
                        accessKey: process.env.CENTRAL_MINIO_ACCESS_KEY || 'central_access_key',
                        secretKey: process.env.CENTRAL_MINIO_SECRET_KEY || 'central_secret_key',
                        bucket: process.env.CENTRAL_MINIO_BUCKET || 'rondes-central-files'
                    },
                    api: {
                        host: 'central-server.com',
                        port: 443,
                        baseUrl: 'https://central-server.com'
                    }
                }
            },
            autoDetection: {
                enabled: true,
                localTimeout: 5000,
                centralTimeout: 10000
            },
            sync: {
                enabled: true,
                interval: 300000, // 5 minutes
                retryAttempts: 3,
                retryDelay: 10000
            }
        };
        this.saveConfig();
    }

    /**
     * Sauvegarde la configuration
     */
    saveConfig() {
        try {
            fs.writeFileSync(this.configPath, JSON.stringify(this.config, null, 2));
            console.log('[CONFIG] Configuration sauvegardée');
        } catch (error) {
            console.error('[CONFIG] Erreur lors de la sauvegarde:', error);
        }
    }

    /**
     * Obtient la configuration active selon le mode actuel
     */
    getActiveConfig() {
        return {
            mode: this.currentMode,
            ...this.config.modes[this.currentMode],
            autoDetection: this.config.autoDetection,
            sync: this.config.sync
        };
    }

    /**
     * Change le mode de fonctionnement
     */
    setMode(mode) {
        if (!this.config.modes[mode]) {
            throw new Error(`Mode invalide: ${mode}`);
        }
        
        this.currentMode = mode;
        this.config.currentMode = mode;
        this.saveConfig();
        
        console.log(`[CONFIG] Mode changé vers: ${mode}`);
        return this.getActiveConfig();
    }

    /**
     * Détecte automatiquement le meilleur mode
     */
    async detectBestMode() {
        if (!this.config.autoDetection.enabled) {
            return this.currentMode;
        }

        console.log('[CONFIG] Détection automatique du mode...');

        // Test du mode local
        const localAvailable = await this.testMode('local');
        if (localAvailable) {
            console.log('[CONFIG] Mode local disponible');
            return 'local';
        }

        // Test du mode central
        const centralAvailable = await this.testMode('central');
        if (centralAvailable) {
            console.log('[CONFIG] Mode central disponible');
            return 'central';
        }

        console.log('[CONFIG] Aucun mode disponible, utilisation du mode local par défaut');
        return 'local';
    }

    /**
     * Teste la disponibilité d'un mode
     */
    async testMode(mode) {
        const modeConfig = this.config.modes[mode];
        const timeout = this.config.autoDetection[`${mode}Timeout`];

        try {
            // Test de connexion PostgreSQL
            const { Client } = require('pg');
            const pgClient = new Client(modeConfig.postgres);
            
            const pgPromise = pgClient.connect();
            const pgTimeout = new Promise((_, reject) => 
                setTimeout(() => reject(new Error('Timeout')), timeout)
            );
            
            await Promise.race([pgPromise, pgTimeout]);
            await pgClient.end();
            
            console.log(`[CONFIG] Mode ${mode} - PostgreSQL OK`);
            return true;
            
        } catch (error) {
            console.log(`[CONFIG] Mode ${mode} - PostgreSQL KO:`, error.message);
            return false;
        }
    }

    /**
     * Obtient le statut de la configuration
     */
    getStatus() {
        return {
            currentMode: this.currentMode,
            availableModes: Object.keys(this.config.modes),
            autoDetection: this.config.autoDetection.enabled,
            sync: this.config.sync.enabled,
            configPath: this.configPath
        };
    }

    /**
     * Valide la configuration
     */
    validateConfig() {
        const errors = [];

        // Vérification des modes
        for (const [modeName, modeConfig] of Object.entries(this.config.modes)) {
            // Vérification PostgreSQL
            if (!modeConfig.postgres.host || !modeConfig.postgres.database) {
                errors.push(`Configuration PostgreSQL invalide pour le mode ${modeName}`);
            }

            // Vérification MinIO
            if (!modeConfig.minio.endpoint || !modeConfig.minio.accessKey) {
                errors.push(`Configuration MinIO invalide pour le mode ${modeName}`);
            }

            // Vérification API
            if (!modeConfig.api.host || !modeConfig.api.port) {
                errors.push(`Configuration API invalide pour le mode ${modeName}`);
            }
        }

        return {
            valid: errors.length === 0,
            errors
        };
    }

    /**
     * Met à jour une configuration spécifique
     */
    updateModeConfig(mode, updates) {
        if (!this.config.modes[mode]) {
            throw new Error(`Mode invalide: ${mode}`);
        }

        this.config.modes[mode] = { ...this.config.modes[mode], ...updates };
        this.saveConfig();
        
        console.log(`[CONFIG] Configuration du mode ${mode} mise à jour`);
        return this.config.modes[mode];
    }

    /**
     * Réinitialise la configuration
     */
    resetConfig() {
        this.createDefaultConfig();
        console.log('[CONFIG] Configuration réinitialisée');
    }
}

// Instance singleton
let hybridConfigInstance = null;

function getHybridConfig() {
    if (!hybridConfigInstance) {
        hybridConfigInstance = new HybridConfig();
    }
    return hybridConfigInstance;
}

module.exports = {
    HybridConfig,
    getHybridConfig
}; 