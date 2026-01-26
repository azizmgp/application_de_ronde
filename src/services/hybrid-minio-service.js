const Minio = require('minio');
const fs = require('fs');
const path = require('path');
const { getHybridConfig } = require('../config/hybrid-config');

// Configuration pour ignorer les certificats auto-signés en développement
process.env["NODE_TLS_REJECT_UNAUTHORIZED"] = 0;

/**
 * Service MinIO hybride pour l'application de gestion des rondes
 * Gère le stockage des fichiers selon le mode (local/central)
 */
class HybridMinioService {
    constructor() {
        this.config = getHybridConfig();
        this.minioClient = null;
        this.currentMode = null;
        this.isConnected = false;
        this.connectionRetries = 0;
        this.maxRetries = 3;
        this.cache = new Map();
        this.cacheTimeout = 300000; // 5 minutes
    }

    /**
     * Initialise la connexion MinIO selon le mode actuel
     */
    async initialize() {
        try {
            // Vérifier d'abord si on est en mode offline (depuis electron-store)
            const Store = require('electron-store');
            const store = new Store();
            const appMode = store.get('app_mode', 'online');
            
            // Si mode offline, skip complètement la tentative de connexion MinIO
            if (appMode === 'offline') {
                console.log('[MINIO] Mode OFFLINE détecté - Skip connexion MinIO');
                this.isConnected = false;
                this.currentMode = 'offline';
                return { success: false, mode: 'offline', reason: 'offline_mode' };
            }

            const activeConfig = this.config.getActiveConfig();
            this.currentMode = activeConfig.mode;
            
            console.log(`[MINIO] Initialisation en mode: ${this.currentMode}`);
            
            // Ferme la connexion existante
            this.disconnect();
            
            // Crée un nouveau client MinIO
            this.minioClient = new Minio.Client({
                endPoint: activeConfig.minio.endpoint,
                port: activeConfig.minio.port,
                useSSL: activeConfig.minio.useSSL,
                accessKey: activeConfig.minio.accessKey,
                secretKey: activeConfig.minio.secretKey
            });
            
            // Teste la connexion avec timeout manuel court
            await Promise.race([
                this.minioClient.bucketExists(activeConfig.minio.bucket),
                new Promise((_, reject) => setTimeout(() => reject(new Error('MinIO connection timeout')), 500))
            ]);
            
            this.isConnected = true;
            this.connectionRetries = 0;
            
            console.log(`[MINIO] Connexion réussie au serveur ${this.currentMode}`);
            return { success: true, mode: this.currentMode };
            
        } catch (error) {
            console.error(`[MINIO] Erreur de connexion (mode ${this.currentMode}):`, error.message);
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
        
        console.log(`[MINIO] Tentative de basculement vers le mode: ${fallbackMode}`);
        
        try {
            this.config.setMode(fallbackMode);
            const activeConfig = this.config.getActiveConfig();
            
            this.minioClient = new Minio.Client({
                endPoint: activeConfig.minio.endpoint,
                port: activeConfig.minio.port,
                useSSL: activeConfig.minio.useSSL,
                accessKey: activeConfig.minio.accessKey,
                secretKey: activeConfig.minio.secretKey
            });
            
            // Teste la connexion
            await this.minioClient.bucketExists(activeConfig.minio.bucket);
            
            this.currentMode = fallbackMode;
            this.isConnected = true;
            this.connectionRetries = 0;
            
            console.log(`[MINIO] Basculement réussi vers le mode: ${fallbackMode}`);
            return { success: true, mode: fallbackMode, fallback: true };
            
        } catch (error) {
            console.error(`[MINIO] Échec du basculement vers ${fallbackMode}:`, error.message);
            this.isConnected = false;
            return { 
                success: false, 
                error: `Impossible de se connecter en mode ${currentMode} ou ${fallbackMode}`,
                modes: [currentMode, fallbackMode]
            };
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
            console.error(`[MINIO] Erreur lors du changement de mode vers ${mode}:`, error);
            return { success: false, error: error.message };
        }
    }

    /**
     * Vérifie si un bucket existe
     */
    async bucketExists(bucketName = null) {
        if (!this.isConnected) {
            await this.initialize();
        }
        
        const bucket = bucketName || this.config.getActiveConfig().minio.bucket;
        
        try {
            return await this.minioClient.bucketExists(bucket);
        } catch (error) {
            console.error(`[MINIO] Erreur lors de la vérification du bucket ${bucket}:`, error.message);
            return false;
        }
    }

    /**
     * Crée un bucket s'il n'existe pas
     */
    async ensureBucket(bucketName = null) {
        const bucket = bucketName || this.config.getActiveConfig().minio.bucket;
        
        try {
            const exists = await this.bucketExists(bucket);
            if (!exists) {
                await this.minioClient.makeBucket(bucket);
                console.log(`[MINIO] Bucket ${bucket} créé avec succès`);
            }
            return true;
        } catch (error) {
            console.error(`[MINIO] Erreur lors de la création du bucket ${bucket}:`, error.message);
            return false;
        }
    }

    /**
     * Upload un fichier
     */
    async uploadFile(filePath, objectName = null, bucketName = null) {
        if (!this.isConnected) {
            await this.initialize();
        }
        
        const bucket = bucketName || this.config.getActiveConfig().minio.bucket;
        const object = objectName || path.basename(filePath);
        
        try {
            // Vérifie que le bucket existe
            await this.ensureBucket(bucket);
            
            // Upload le fichier
            await this.minioClient.fPutObject(bucket, object, filePath);
            
            console.log(`[MINIO] Fichier uploadé: ${object} dans ${bucket}`);
            
            // Met à jour le cache
            this.updateCache(object, { bucket, path: filePath, uploaded: true });
            
            return {
                success: true,
                bucket,
                object,
                url: await this.getFileUrl(object, bucket)
            };
            
        } catch (error) {
            console.error(`[MINIO] Erreur lors de l'upload de ${object}:`, error.message);
            throw error;
        }
    }

    /**
     * Upload un buffer
     */
    async uploadBuffer(buffer, objectName, mimeType = 'application/octet-stream', bucketName = null) {
        if (!this.isConnected) {
            await this.initialize();
        }
        
        const bucket = bucketName || this.config.getActiveConfig().minio.bucket;
        
        try {
            // Vérifie que le bucket existe
            await this.ensureBucket(bucket);
            
            // Upload le buffer
            await this.minioClient.putObject(bucket, objectName, buffer, {
                'Content-Type': mimeType
            });
            
            console.log(`[MINIO] Buffer uploadé: ${objectName} dans ${bucket}`);
            
            return {
                success: true,
                bucket,
                object: objectName,
                url: await this.getFileUrl(objectName, bucket)
            };
            
        } catch (error) {
            console.error(`[MINIO] Erreur lors de l'upload du buffer ${objectName}:`, error.message);
            throw error;
        }
    }

    /**
     * Télécharge un fichier
     */
    async downloadFile(objectName, destinationPath, bucketName = null) {
        if (!this.isConnected) {
            await this.initialize();
        }
        
        const bucket = bucketName || this.config.getActiveConfig().minio.bucket;
        
        try {
            // Crée le dossier de destination si nécessaire
            const dir = path.dirname(destinationPath);
            if (!fs.existsSync(dir)) {
                fs.mkdirSync(dir, { recursive: true });
            }
            
            // Télécharge le fichier
            await this.minioClient.fGetObject(bucket, objectName, destinationPath);
            
            console.log(`[MINIO] Fichier téléchargé: ${objectName} vers ${destinationPath}`);
            
            return {
                success: true,
                path: destinationPath,
                size: fs.statSync(destinationPath).size
            };
            
        } catch (error) {
            console.error(`[MINIO] Erreur lors du téléchargement de ${objectName}:`, error.message);
            throw error;
        }
    }

    /**
     * Obtient un fichier sous forme de buffer
     */
    async getFileBuffer(objectName, bucketName = null) {
        if (!this.isConnected) {
            await this.initialize();
        }
        
        const bucket = bucketName || this.config.getActiveConfig().minio.bucket;
        
        try {
            const dataStream = await this.minioClient.getObject(bucket, objectName);
            
            return new Promise((resolve, reject) => {
                const chunks = [];
                dataStream.on('data', chunk => chunks.push(chunk));
                dataStream.on('end', () => resolve(Buffer.concat(chunks)));
                dataStream.on('error', reject);
            });
            
        } catch (error) {
            console.error(`[MINIO] Erreur lors de la récupération de ${objectName}:`, error.message);
            throw error;
        }
    }

    /**
     * Obtient l'URL d'un fichier
     */
    async getFileUrl(objectName, bucketName = null) {
        const bucket = bucketName || this.config.getActiveConfig().minio.bucket;
        
        try {
            return await this.minioClient.presignedGetObject(bucket, objectName, 24 * 60 * 60); // 24h
        } catch (error) {
            console.error(`[MINIO] Erreur lors de la génération de l'URL pour ${objectName}:`, error.message);
            return null;
        }
    }

    /**
     * Génère une URL présignée pour accéder à un objet
     */
    async getPresignedUrl(objectName, bucketName = null, expirySeconds = 24 * 60 * 60) {
        if (!this.isConnected) {
            await this.initialize();
        }
        
        const bucket = bucketName || this.config.getActiveConfig().minio.bucket;
        
        try {
            const url = await this.minioClient.presignedGetObject(bucket, objectName, expirySeconds);
            return url;
        } catch (error) {
            console.error(`[MINIO] Erreur lors de la génération de l'URL présignée pour ${objectName}:`, error.message);
            return null;
        }
    }

    /**
     * Supprime un fichier
     */
    async deleteFile(objectName, bucketName = null) {
        if (!this.isConnected) {
            await this.initialize();
        }
        
        const bucket = bucketName || this.config.getActiveConfig().minio.bucket;
        
        try {
            await this.minioClient.removeObject(bucket, objectName);
            
            console.log(`[MINIO] Fichier supprimé: ${objectName} de ${bucket}`);
            
            // Supprime du cache
            this.removeFromCache(objectName);
            
            return { success: true };
            
        } catch (error) {
            console.error(`[MINIO] Erreur lors de la suppression de ${objectName}:`, error.message);
            throw error;
        }
    }

    /**
     * Vérifie si un objet existe dans le bucket
     */
    async objectExists(objectName, bucketName = null) {
        if (!this.isConnected) {
            await this.initialize();
        }
        
        const bucket = bucketName || this.config.getActiveConfig().minio.bucket;
        
        try {
            // Essayer de récupérer les métadonnées de l'objet
            // Si l'objet n'existe pas, une erreur sera levée
            await this.minioClient.statObject(bucket, objectName);
            return true;
        } catch (error) {
            if (error.code === 'NotFound') {
                return false;
            }
            // Pour toute autre erreur, on la propage
            throw error;
        }
    }

    /**
     * Liste les fichiers d'un bucket
     */
    async listFiles(prefix = '', bucketName = null) {
        if (!this.isConnected) {
            await this.initialize();
        }
        
        const bucket = bucketName || this.config.getActiveConfig().minio.bucket;
        
        try {
            const objectsStream = this.minioClient.listObjects(bucket, prefix, true);
            
            return new Promise((resolve, reject) => {
                const files = [];
                objectsStream.on('data', obj => {
                    files.push({
                        name: obj.name,
                        size: obj.size,
                        lastModified: obj.lastModified,
                        etag: obj.etag
                    });
                });
                objectsStream.on('end', () => resolve(files));
                objectsStream.on('error', reject);
            });
            
        } catch (error) {
            console.error(`[MINIO] Erreur lors de la liste des fichiers:`, error.message);
            throw error;
        }
    }

    /**
     * Gestion du cache
     */
    updateCache(key, data) {
        this.cache.set(key, {
            data,
            timestamp: Date.now()
        });
    }

    getFromCache(key) {
        const cached = this.cache.get(key);
        if (cached && (Date.now() - cached.timestamp) < this.cacheTimeout) {
            return cached.data;
        }
        return null;
    }

    removeFromCache(key) {
        this.cache.delete(key);
    }

    clearCache() {
        this.cache.clear();
    }

    /**
     * Ferme la connexion
     */
    disconnect() {
        if (this.minioClient) {
            this.minioClient = null;
            this.isConnected = false;
            console.log(`[MINIO] Connexion fermée (mode ${this.currentMode})`);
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
            cacheSize: this.cache.size,
            configStatus: this.config.getStatus()
        };
    }

    /**
     * Teste la connexion
     */
    async testConnection() {
        try {
            const activeConfig = this.config.getActiveConfig();
            const bucketExists = await this.bucketExists(activeConfig.minio.bucket);
            
            return {
                success: bucketExists,
                mode: this.currentMode,
                bucket: activeConfig.minio.bucket,
                endpoint: activeConfig.minio.endpoint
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
     * Synchronise les fichiers entre les modes (si nécessaire)
     */
    async syncFiles() {
        // Cette méthode sera implémentée plus tard pour la synchronisation
        // entre le mode local et central
        console.log('[MINIO] Synchronisation des fichiers - à implémenter');
        return { success: true, message: 'Synchronisation non implémentée' };
    }
}

// Instance singleton
let hybridMinioInstance = null;

function getHybridMinio() {
    if (!hybridMinioInstance) {
        hybridMinioInstance = new HybridMinioService();
    }
    return hybridMinioInstance;
}

module.exports = {
    HybridMinioService,
    getHybridMinio
}; 